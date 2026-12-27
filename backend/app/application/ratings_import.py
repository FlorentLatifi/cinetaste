"""Ratings brought from Letterboxd: add them, count them, take them back.

``TasteService.record_interaction`` runs several queries for one rating; an
import carries up to two thousand, so it writes each table with one statement
and rebuilds the taste once. Every imported event is marked with its source,
which is what undo deletes and the engagement report leaves out.

Not to be confused with the taste snapshot import (``/me/taste/import``), which
merges a CineTaste export into the profile and records no ratings.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import delete, func, insert, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.onboarding_service import complete_if_earned, ratings_meet_gates
from app.application.recommendation_service import RecommendationService
from app.application.taste_service import TasteService
from app.core.concurrency import get_ratings_import_gate
from app.core.config import Settings
from app.domain.exceptions import ConflictError, RateLimitedError
from app.domain.letterboxd import (
    SOURCE,
    CatalogEntry,
    CatalogIndex,
    RatingRow,
    event_for_stars,
    match_ratings,
)
from app.domain.taste_signals import (
    OPINION_STATES,
    STATE_FROM_EVENT,
    resolve_title_state,
    weight_for,
)
from app.infrastructure.cache import get_rate_limit_store
from app.infrastructure.db.models.catalog import Title
from app.infrastructure.db.models.interaction import InteractionEvent, UserTitleState
from app.infrastructure.db.models.user import User

logger = logging.getLogger(__name__)

MAX_ROWS = 2000
# Counted apart for imports and for undos, so that importing never uses up the
# way back. A large file arrives in several requests.
REQUESTS_PER_HOUR = 20
# One at a time: the work is CPU on a tenth of a core, and every request waiting
# for its turn holds a database connection.
GATE_LIMIT = 1
GATE_WAIT_SECONDS = 15.0
_WINDOW_SECONDS = 3600
# Advisory lock space for "one import or undo per user at a time". The two-key
# form cannot collide with the one-key locks of the profile rebuild.
_LOCK_NAMESPACE = 0x1B0D


@dataclass(frozen=True, slots=True)
class _Event:
    event_type: str
    source: str | None
    created_at: datetime


@dataclass(frozen=True, slots=True)
class ImportOutcome:
    added: int
    already_rated: int
    not_found: list[RatingRow]


@dataclass(frozen=True, slots=True)
class ImportStatus:
    count: int
    imported_at: datetime | None


class RatingsImportService:
    def __init__(self, session: AsyncSession, settings: Settings) -> None:
        self._session = session
        self._settings = settings
        self._taste = TasteService(session, half_life_days=settings.taste_half_life_days)

    async def add(self, user: User, rows: Sequence[RatingRow]) -> ImportOutcome:
        """Record the rows (oldest first) that rate a film not yet judged here."""
        await self._spend_budget("import", user.id)
        await self._claim(user.id)
        async with get_ratings_import_gate(GATE_LIMIT, GATE_WAIT_SECONDS).slot():
            outcome = await self._add(user, rows)
            # Now, not after the response: the next part of a large file must
            # find this one finished, and so must the count the page asks for.
            await self._session.commit()
        return outcome

    async def _add(self, user: User, rows: Sequence[RatingRow]) -> ImportOutcome:
        catalog = await self._catalog()
        # Off the event loop: thousands of names are compared, letter by letter.
        found = await asyncio.to_thread(lambda: match_ratings(rows, CatalogIndex(catalog)))
        events_by_title = await self._lock_titles(user.id, list(found.matched))

        order = {id(row): position for position, row in enumerate(rows)}
        new: list[tuple[UUID, RatingRow]] = []
        for title_id, row in sorted(found.matched.items(), key=lambda m: order[id(m[1])]):
            events = events_by_title.get(title_id, [])
            judged = resolve_title_state(e.event_type for e in events).state in OPINION_STATES
            # An imported rating cleared since stays cleared: importing the
            # same file again must not bring it back.
            if not judged and all(e.source != SOURCE for e in events):
                new.append((title_id, row))

        already_rated = len(found.matched) - len(new) + found.repeated
        if new:
            await self._write(user.id, new, events_by_title)
            await self._taste.recompute_profile(user.id)
            await complete_if_earned(self._session, user, at=await self._last_stamp(user.id))
            await RecommendationService(self._session, self._settings).invalidate_user(user.id)

        logger.info(
            "ratings_imported user_id=%s added=%d already_rated=%d not_found=%d",
            user.id,
            len(new),
            already_rated,
            len(found.not_found),
        )
        return ImportOutcome(added=len(new), already_rated=already_rated, not_found=found.not_found)

    async def status(self, user_id: UUID) -> ImportStatus:
        count, imported_at = (
            await self._session.execute(
                select(func.count(), func.max(InteractionEvent.created_at)).where(
                    *_imported(user_id)
                )
            )
        ).one()
        return ImportStatus(count=int(count), imported_at=imported_at)

    async def undo(self, user: User) -> int:
        """Delete every imported rating and derive the rest again. Safe to repeat."""
        await self._spend_budget("undo", user.id)
        await self._claim(user.id)
        async with get_ratings_import_gate(GATE_LIMIT, GATE_WAIT_SECONDS).slot():
            removed = await self._undo(user)
            await self._session.commit()
        return removed

    async def _undo(self, user: User) -> int:
        title_ids = list(
            await self._session.scalars(
                select(InteractionEvent.title_id).where(*_imported(user.id))
            )
        )
        if not title_ids:
            return 0

        # Lock the rows before reading what stays, so a rating made meanwhile is seen.
        state_ids: dict[UUID, UUID] = {
            title_id: state_id
            for title_id, state_id in await self._session.execute(
                select(UserTitleState.title_id, UserTitleState.id)
                .where(
                    UserTitleState.user_id == user.id,
                    UserTitleState.title_id.in_(title_ids),
                )
                .order_by(UserTitleState.title_id)
                .with_for_update()
            )
        }
        removed_stamps = set(
            await self._session.scalars(
                delete(InteractionEvent)
                .where(*_imported(user.id))
                .returning(InteractionEvent.created_at)
            )
        )
        remaining = await self._events(user.id, title_ids)

        gone: list[UUID] = []
        kept: list[dict[str, object]] = []
        for title_id, state_id in state_ids.items():
            events = remaining.get(title_id)
            if not events:
                gone.append(state_id)
                continue
            state = resolve_title_state(e.event_type for e in events).state
            # History and the watchlist sort on updated_at: give back the time
            # of the event that decides the state, not the time of this undo.
            decided = [e.created_at for e in events if STATE_FROM_EVENT.get(e.event_type) == state]
            kept.append(
                {
                    "id": uuid4(),
                    "user_id": user.id,
                    "title_id": title_id,
                    "state": state,
                    "updated_at": max(decided, default=events[-1].created_at),
                }
            )
        if gone:
            await self._session.execute(delete(UserTitleState).where(UserTitleState.id.in_(gone)))
        if kept:
            await self._upsert_states(kept)

        await self._taste.recompute_profile(user.id)
        # Onboarding the import completed is taken back with it, unless the
        # ratings made here are enough by now.
        if user.onboarding_completed_at in removed_stamps and not await ratings_meet_gates(
            self._session, user.id
        ):
            user.onboarding_completed_at = None
        await self._session.flush()
        await RecommendationService(self._session, self._settings).invalidate_user(user.id)
        logger.info("ratings_import_undone user_id=%s removed=%d", user.id, len(title_ids))
        return len(title_ids)

    # ------------------------------------------------------------------ helpers

    async def _spend_budget(self, kind: str, user_id: UUID) -> None:
        """Count one request against this user; refuse past the hourly cap.

        Fails open, like the title import: the IP rate limit still applies.
        """
        try:
            count, retry_after = await get_rate_limit_store().hit(
                f"rl:ratings-{kind}:{user_id}", window_seconds=_WINDOW_SECONDS
            )
        except Exception:  # noqa: BLE001
            logger.warning("ratings_import_budget_unavailable", exc_info=True)
            return
        if count > REQUESTS_PER_HOUR:
            raise RateLimitedError(
                "You've done that many times in the last hour. Try again later.",
                retry_after=retry_after,
            )

    async def _claim(self, user_id: UUID) -> None:
        """One import or undo per account at a time, held until the commit.

        A second one is refused, not queued: a queue of them would take every
        database connection and leave none for anyone else.
        """
        free = await self._session.scalar(
            select(func.pg_try_advisory_xact_lock(_LOCK_NAMESPACE, func.hashtext(str(user_id))))
        )
        if not free:
            raise ConflictError(
                "Your last import or undo is still running. Try again in a moment.",
                code="import_running",
            )

    async def _catalog(self) -> list[CatalogEntry]:
        rows = await self._session.execute(
            select(
                Title.id,
                Title.name,
                Title.original_name,
                Title.release_date,
                Title.media_type,
                Title.vote_count,
            )
        )
        return [
            CatalogEntry(
                id=row.id,
                name=row.name,
                original_name=row.original_name,
                year=row.release_date.year if row.release_date else None,
                media_type=row.media_type,
                vote_count=row.vote_count,
            )
            for row in rows
        ]

    async def _lock_titles(self, user_id: UUID, title_ids: list[UUID]) -> dict[UUID, list[_Event]]:
        """Lock this user's state rows for these titles, then read their events.

        The rows are created if missing, as ``record_interaction`` does, so a
        rating from another tab waits for the import instead of racing it. The
        no-op update is what locks a row that already exists; sorted, so two
        writers take them in one order.
        """
        if not title_ids:
            return {}
        states = UserTitleState.__table__
        await self._session.execute(
            pg_insert(states).on_conflict_do_update(
                index_elements=["user_id", "title_id"],
                set_={"state": states.c.state},
            ),
            [
                {"id": uuid4(), "user_id": user_id, "title_id": title_id, "state": "none"}
                for title_id in sorted(title_ids)
            ],
        )
        return await self._events(user_id, title_ids)

    async def _events(self, user_id: UUID, title_ids: list[UUID]) -> dict[UUID, list[_Event]]:
        """This user's events for these titles, oldest first."""
        rows = await self._session.execute(
            select(
                InteractionEvent.title_id,
                InteractionEvent.event_type,
                InteractionEvent.source,
                InteractionEvent.created_at,
            )
            .where(
                InteractionEvent.user_id == user_id,
                InteractionEvent.title_id.in_(title_ids),
            )
            .order_by(InteractionEvent.created_at)
        )
        events: dict[UUID, list[_Event]] = {}
        for row in rows:
            events.setdefault(row.title_id, []).append(
                _Event(row.event_type, row.source, row.created_at)
            )
        return events

    async def _write(
        self,
        user_id: UUID,
        new: list[tuple[UUID, RatingRow]],
        events_by_title: dict[UUID, list[_Event]],
    ) -> None:
        """Events and states for the new ratings, oldest first.

        They are stamped with the time of the import, a microsecond apart, in
        the order they were given. Real Letterboxd dates would halve a rating's
        weight for each year of its age and leave the import worth little.
        """
        # The database's clock: a stamp at or before an earlier "clear" made by
        # it would be ignored.
        now: datetime = (await self._session.execute(select(func.now()))).scalar_one()
        events: list[dict[str, object]] = []
        states: list[dict[str, object]] = []
        for position, (title_id, row) in enumerate(new, start=1):
            stamp = now - timedelta(microseconds=len(new) - position)
            event_type = event_for_stars(row.stars)
            events.append(
                {
                    "id": uuid4(),
                    "user_id": user_id,
                    "title_id": title_id,
                    "event_type": event_type,
                    "weight": weight_for(event_type),
                    "source": SOURCE,
                    "created_at": stamp,
                }
            )
            prior = [e.event_type for e in events_by_title.get(title_id, [])]
            states.append(
                {
                    "id": uuid4(),
                    "user_id": user_id,
                    "title_id": title_id,
                    "state": resolve_title_state([*prior, event_type]).state,
                    "updated_at": stamp,
                }
            )
        await self._session.execute(insert(InteractionEvent.__table__), events)
        await self._upsert_states(states)

    async def _upsert_states(self, states: list[dict[str, object]]) -> None:
        stmt = pg_insert(UserTitleState.__table__)
        await self._session.execute(
            stmt.on_conflict_do_update(
                index_elements=["user_id", "title_id"],
                set_={"state": stmt.excluded.state, "updated_at": stmt.excluded.updated_at},
            ),
            states,
        )

    async def _last_stamp(self, user_id: UUID) -> datetime | None:
        return (await self.status(user_id)).imported_at


def _imported(user_id: UUID):
    return (InteractionEvent.user_id == user_id, InteractionEvent.source == SOURCE)
