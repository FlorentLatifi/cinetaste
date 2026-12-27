from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.recommendation_service import RecommendationService
from app.application.taste_service import TasteService
from app.domain.exceptions import AppError
from app.domain.taste_signals import (
    POSITIVE_RATING_EVENT_TYPES,
    RATING_EVENT_TYPES,
    is_supported_event,
    resolve_title_state,
)
from app.infrastructure.db.models.catalog import Title
from app.infrastructure.db.models.interaction import InteractionEvent
from app.infrastructure.db.models.user import User

# Minimum explicit 1–4 ratings before we trust the profile enough for For You.
MIN_ONBOARDING_RATINGS = 6
# At least some positive affinity so the slate is not pure "avoid these".
MIN_ONBOARDING_POSITIVE = 2

# Actions accepted on /onboarding/complete (see docs/TASTE_SIGNALS.md).
ONBOARDING_ACTIONS = frozenset(
    {
        "haven't_seen",  # zero taste signal
        "not_interested",  # mild negative
        "mid",  # "It was ok" — counts as a rating, not a positive one
        "rate_1",  # Bad
        "rate_2",  # It's ok
        "rate_3",  # Good
        "rate_4",  # Favorite
        # Legacy aliases (older clients) → mapped below
        "like",
        "dislike",
    }
)

# Map legacy like/dislike → rating steps if still sent.
_LEGACY_ACTION_MAP = {
    "like": "rate_3",
    "dislike": "rate_1",
}


def normalize_reactions(reactions: list[dict[str, str]]) -> list[tuple[UUID, str]]:
    """Card decisions as (title_id, event_type), one per title, in answer order.

    The last answer for a title wins, so repeating a title cannot inflate the
    rating count. Unknown actions are dropped; legacy like/dislike are mapped.
    """
    by_title: dict[UUID, str] = {}
    for reaction in reactions:
        action = reaction["action"]
        if action not in ONBOARDING_ACTIONS:
            continue
        event_type = _LEGACY_ACTION_MAP.get(action, action)
        if not is_supported_event(event_type):
            continue
        title_id = UUID(reaction["title_id"])
        by_title.pop(title_id, None)
        by_title[title_id] = event_type
    return list(by_title.items())


def count_ratings(normalized: list[tuple[UUID, str]]) -> tuple[int, int]:
    """(ratings of seen titles, of which positive) — what the gates count."""
    rated = sum(1 for _t, e in normalized if e in RATING_EVENT_TYPES)
    positive = sum(1 for _t, e in normalized if e in POSITIVE_RATING_EVENT_TYPES)
    return rated, positive


def onboarding_gates_met(rated: int, positive: int) -> bool:
    return rated >= MIN_ONBOARDING_RATINGS and positive >= MIN_ONBOARDING_POSITIVE


async def ratings_meet_gates(session: AsyncSession, user_id: UUID) -> bool:
    """Do the current ratings, however they were given, pass the deck's gates?

    Applied to each title's current rating: an undone one does not count.
    """
    rows = await session.execute(
        select(InteractionEvent.title_id, InteractionEvent.event_type)
        .where(InteractionEvent.user_id == user_id)
        .order_by(InteractionEvent.created_at)
    )
    events_by_title: dict[UUID, list[str]] = {}
    for title_id, event_type in rows:
        events_by_title.setdefault(title_id, []).append(event_type)
    current = [
        (title_id, rating)
        for title_id, events in events_by_title.items()
        if (rating := resolve_title_state(events).rating) is not None
    ]
    return onboarding_gates_met(*count_ratings(current))


async def complete_if_earned(
    session: AsyncSession, user: User, *, at: datetime | None = None
) -> bool:
    """Finish onboarding for someone who rated enough titles another way.

    The For You feed waits for onboarding. Ratings given from search, a title
    page or an import never completed it, so a person who skipped the deck and
    rated ten films they love still saw "Train your taste" instead of
    recommendations.

    Only reads the log while onboarding is unfinished, so it costs one small
    query for new accounts and nothing afterwards. ``at`` is the time to
    record; an import gives its own, so that undoing it can tell.
    """
    if user.onboarding_completed_at is not None:
        return False
    if not await ratings_meet_gates(session, user.id):
        return False
    user.onboarding_completed_at = at or datetime.now(UTC)
    await session.flush()
    return True


class OnboardingService:
    def __init__(
        self,
        session: AsyncSession,
        taste: TasteService,
        recommendations: RecommendationService,
    ) -> None:
        self._session = session
        self._taste = taste
        self._recommendations = recommendations

    async def cards(
        self,
        limit: int = 15,
        *,
        exclude_ids: list[UUID] | None = None,
    ):
        """Return cold-start cards (curated seed deck; see onboarding_seed_deck.json)."""
        cards = await self._recommendations.onboarding_cards(
            limit=limit,
            exclude_ids=set(exclude_ids or []),
        )
        if len(cards) < 8 and not exclude_ids:
            raise AppError(
                "Catalog is empty or missing seed titles. Run catalog ingest first "
                "(python -m app.scripts.ingest_catalog) so the onboarding seed deck "
                "is available.",
                status_code=503,
                code="catalog_empty",
            )
        return cards

    async def complete(
        self,
        user: User,
        reactions: list[dict[str, str]],
    ) -> User:
        """Persist onboarding reactions and gate on enough real ratings.

        - ``haven't_seen`` → weight 0 (no taste signal), state for analytics only
        - ``not_interested`` → mild negative signal
        - ``rate_1``…``rate_4`` → Bad … Favorite scale
        """
        # Validate first so we never leave partial interactions when gates fail.
        normalized = normalize_reactions(reactions)
        rated, positive = count_ratings(normalized)

        if not normalized:
            raise AppError(
                "No valid reactions provided.",
                status_code=400,
                code="onboarding_empty",
            )

        if rated < MIN_ONBOARDING_RATINGS:
            raise AppError(
                f"Rate at least {MIN_ONBOARDING_RATINGS} titles you've seen "
                f"(Bad → Favorite). You've rated {rated}. "
                "Use “Haven't seen it” for unfamiliar titles — those don't count.",
                status_code=400,
                code="onboarding_insufficient_ratings",
            )

        if positive < MIN_ONBOARDING_POSITIVE:
            raise AppError(
                f"Mark at least {MIN_ONBOARDING_POSITIVE} titles you've seen as "
                "“Really liked it” or “Loved it” so we can recommend things you might like. "
                "“It was ok” counts as a rating, not as a positive one.",
                status_code=400,
                code="onboarding_insufficient_positive",
            )

        missing = {tid for tid, _e in normalized} - await self._known_title_ids(
            [tid for tid, _e in normalized]
        )
        if missing:
            raise AppError(
                f"{len(missing)} reaction(s) refer to titles that do not exist.",
                status_code=400,
                code="unknown_titles",
            )

        # Persist all signals, then recompute the profile once (not per card).
        for title_id, event_type in normalized:
            await self._taste.record_interaction(
                user_id=user.id,
                title_id=title_id,
                event_type=event_type,
                recompute=False,
            )
        await self._taste.recompute_profile(user.id)

        user.onboarding_completed_at = datetime.now(UTC)
        await self._session.flush()
        await self._recommendations.invalidate_user(user.id)
        return user

    async def complete_if_earned(self, user: User) -> bool:
        return await complete_if_earned(self._session, user)

    async def _known_title_ids(self, title_ids: list[UUID]) -> set[UUID]:
        if not title_ids:
            return set()
        rows = await self._session.scalars(select(Title.id).where(Title.id.in_(title_ids)))
        return set(rows.all())
