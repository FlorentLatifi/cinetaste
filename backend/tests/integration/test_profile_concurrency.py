"""Two ratings in quick succession must both reach the taste profile.

Ratings rebuild the profile after the response, so a fast swiper starts
overlapping rebuilds. Before the fix, the rebuild that read the event log
first could commit last and overwrite the newer profile: the most recent
rating vanished from recommendations until the user rated something else.
These run against real Postgres because the bug lives in transaction
interleaving, which a mocked session cannot reproduce.
"""

from __future__ import annotations

import asyncio
from uuid import uuid4

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

import app.application.taste_service as taste_service_module
from app.application.taste_service import TasteService
from app.application.taste_summary import IMPORT_OVERLAY_KEY
from app.infrastructure.db.models.interaction import InteractionEvent
from app.infrastructure.db.models.taste import TasteProfile
from app.infrastructure.db.models.user import User
from app.infrastructure.db.session import async_session_factory
from tests.integration.conftest import seed_catalog

pytestmark = pytest.mark.integration


async def _user(session: AsyncSession) -> User:
    user = User(email=f"race-{uuid4().hex[:8]}@example.com", password_hash="x")
    session.add(user)
    await session.commit()
    return user


async def _rate(user_id, title_id, event_type: str = "rate_4", weight: float = 1.55) -> None:
    async with async_session_factory() as session:
        session.add(
            InteractionEvent(
                user_id=user_id, title_id=title_id, event_type=event_type, weight=weight
            )
        )
        await session.commit()


def _director_of(title) -> str:
    return next(k for k in title.extra["feature_snapshot"] if k.startswith("person:director:"))


async def _wait_until_blocked_by(
    holder_pid: int, waiter: asyncio.Task, timeout: float = 10
) -> None:
    """Return once some backend is waiting on a lock that ``holder_pid`` holds.

    Pins the interleaving instead of sleeping and hoping: the caller then
    knows the other transaction is parked on its uncommitted write.
    """
    deadline = asyncio.get_running_loop().time() + timeout
    async with async_session_factory() as probe:
        while asyncio.get_running_loop().time() < deadline:
            if waiter.done():
                await waiter  # surface its error, if it failed before blocking
                pytest.fail("the other transaction finished without waiting on the holder")
            blocked = await probe.scalar(
                text(
                    "SELECT count(*) FROM pg_stat_activity "
                    "WHERE :holder = ANY(pg_blocking_pids(pid))"
                ),
                {"holder": holder_pid},
            )
            await probe.rollback()  # pg_stat_activity is a per-transaction snapshot
            if blocked:
                return
            await asyncio.sleep(0.01)
    pytest.fail(f"nothing waited on backend {holder_pid} within {timeout}s")


async def test_first_bump_creates_the_profile_at_version_one(db_session: AsyncSession) -> None:
    user = await _user(db_session)
    async with async_session_factory() as session:
        assert await TasteService(session).bump_profile_version(user.id) == 1
        assert await TasteService(session).bump_profile_version(user.id) == 2
        await session.commit()


async def test_bump_leaves_features_and_vector_alone(db_session: AsyncSession) -> None:
    user = await _user(db_session)
    db_session.add(
        TasteProfile(user_id=user.id, version=7, features={"genre:drama": 1.2}, vector=[0.1] * 384)
    )
    await db_session.commit()

    async with async_session_factory() as session:
        assert await TasteService(session).bump_profile_version(user.id) == 8
        await session.commit()
    async with async_session_factory() as session:
        profile = await session.get(TasteProfile, user.id)
        assert profile.features == {"genre:drama": 1.2}
        assert profile.vector is not None


@pytest.mark.parametrize("existing_version", [None, 1], ids=["first-rating", "existing-profile"])
async def test_concurrent_bumps_both_count(
    db_session: AsyncSession, existing_version: int | None
) -> None:
    """Two ratings at once must get two distinct versions.

    With a profile row, the old read-modify-write let both read the same
    version and write the same next one, so the second rating's slate was
    served from the first one's cache entry. Without one, both inserted and
    the loser failed on the primary key — taking its rating down with it.
    """
    user = await _user(db_session)
    if existing_version is not None:
        db_session.add(
            TasteProfile(user_id=user.id, version=existing_version, features={}, vector=None)
        )
        await db_session.commit()

    async def bump() -> int:
        async with async_session_factory() as session:
            version = await TasteService(session).bump_profile_version(user.id)
            await asyncio.sleep(0.05)  # hold the transaction open across the other bump
            await session.commit()
            return version

    versions = await asyncio.gather(bump(), bump())
    base = existing_version or 0
    assert sorted(versions) == [base + 1, base + 2]


async def test_overlapping_rebuilds_keep_the_latest_rating(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The older rebuild must not overwrite the one that saw the newer rating.

    Rebuild A reads the log (one rating) and is held just before it writes.
    Rating B lands, rebuild B starts. Without serialisation B finishes first and
    A then overwrites it with a profile that never saw B.
    """
    titles = await seed_catalog(db_session, count=12)
    first, second = titles[0], titles[1]
    assert _director_of(first) != _director_of(second)
    user = await _user(db_session)
    await _rate(user.id, first.id)

    a_has_read = asyncio.Event()
    release_a = asyncio.Event()
    real_load = taste_service_module.load_profile_titles
    calls = 0

    async def gated_load(session, title_ids):
        nonlocal calls
        calls += 1
        rows = await real_load(session, title_ids)
        if calls == 1:  # rebuild A only
            a_has_read.set()
            await release_a.wait()
        return rows

    monkeypatch.setattr(taste_service_module, "load_profile_titles", gated_load)

    async def rebuild() -> None:
        async with async_session_factory() as session:
            await TasteService(session, half_life_days=0).recompute_profile(user.id)
            await session.commit()

    rebuild_a = asyncio.create_task(rebuild())
    await asyncio.wait_for(a_has_read.wait(), timeout=10)

    await _rate(user.id, second.id)
    rebuild_b = asyncio.create_task(rebuild())
    await asyncio.sleep(0.3)
    # B must be waiting for A rather than racing ahead of it.
    assert not rebuild_b.done()

    release_a.set()
    await asyncio.wait_for(asyncio.gather(rebuild_a, rebuild_b), timeout=20)

    async with async_session_factory() as session:
        profile = await session.get(TasteProfile, user.id)
        assert _director_of(second) in profile.features, "the newest rating was lost"
        assert _director_of(first) in profile.features
        assert profile.version == 2


_LIKES = [{"key": "genre:drama", "weight": 1.0}]


@pytest.mark.parametrize(
    ("operation", "expected_version", "has_overlay"),
    [
        # The overlay is upserted at the bump's version, then the rebuild bumps it.
        (lambda taste, uid: taste.merge_taste_snapshot(uid, likes=_LIKES, dislikes=[]), 2, True),
        (lambda taste, uid: taste.merge_taste_snapshot(uid, likes=[], dislikes=[]), 1, False),
        (lambda taste, uid: taste.clear_import_overlay(uid), 1, False),
    ],
    ids=["import", "empty-import", "clear"],
)
async def test_import_racing_a_first_rating_both_commit(
    db_session: AsyncSession, operation, expected_version: int, has_overlay: bool
) -> None:
    """An import or clear must not fail when the user's first rating creates the row.

    The rating request's bump takes no advisory lock, by design. So for a user
    with no profile yet, import reads "no row", the bump inserts one, and
    import's own INSERT waits on it. A plain INSERT then fails on the primary
    key once the rating commits, and the import returns a 500.
    """
    user = await _user(db_session)

    async def import_or_clear() -> int:
        async with async_session_factory() as session:
            profile = await operation(TasteService(session), user.id)
            await session.commit()
            return profile.version

    async with async_session_factory() as rating:
        assert await TasteService(rating).bump_profile_version(user.id) == 1
        rating_pid = await rating.scalar(select(func.pg_backend_pid()))

        other = asyncio.create_task(import_or_clear())
        try:
            await _wait_until_blocked_by(rating_pid, other)
        except BaseException:
            other.cancel()
            raise
        await rating.commit()

    assert await asyncio.wait_for(other, timeout=10) == expected_version

    async with async_session_factory() as session:
        profile = await session.get(TasteProfile, user.id)
        assert profile.version == expected_version
        assert (IMPORT_OVERLAY_KEY in profile.features) is has_overlay


async def test_two_first_actions_on_one_title_both_commit(db_session: AsyncSession) -> None:
    """Two tabs act on a title neither has touched before, at the same moment.

    Both used to find no user_title_state row to lock, both inserted one, and
    the second failed on uq_user_title_state (a 500). Now the second waits for
    the first, then derives the state from both events.
    """
    from app.infrastructure.db.models.interaction import UserTitleState

    user = await _user(db_session)
    title = (await seed_catalog(db_session, count=6))[0]
    await db_session.commit()

    async with async_session_factory() as first:
        await TasteService(first).record_interaction(
            user_id=user.id, title_id=title.id, event_type="watchlist", recompute=False
        )
        holder = await first.scalar(text("SELECT pg_backend_pid()"))

        async def second_tab() -> None:
            async with async_session_factory() as second:
                await TasteService(second).record_interaction(
                    user_id=user.id, title_id=title.id, event_type="rate_4", recompute=False
                )
                await second.commit()

        waiter = asyncio.create_task(second_tab())
        await _wait_until_blocked_by(holder, waiter)
        await first.commit()
        await waiter  # raised IntegrityError before the fix

    async with async_session_factory() as check:
        rows = (
            await check.scalars(
                select(UserTitleState).where(
                    UserTitleState.user_id == user.id, UserTitleState.title_id == title.id
                )
            )
        ).all()
        events = await check.scalar(
            select(func.count())
            .select_from(InteractionEvent)
            .where(InteractionEvent.user_id == user.id, InteractionEvent.title_id == title.id)
        )
    assert len(rows) == 1
    assert rows[0].state == "like"  # the rating outranks the earlier watchlist
    assert events == 2
