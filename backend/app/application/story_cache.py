"""Franchise order for the whole catalog, kept in memory.

Ranking holds a sequel back until its earlier films are seen, and for that it needs
every film of a franchise, not only the ones among a person's candidates. Reading them
means unpacking ``extra`` for each title, too slow to repeat per request, and the
answer only changes when ingest runs, so one small copy is shared for an hour.

Unlike ``PopularPool`` this holds plain ids, not ORM rows, so it can load in the
request's own session: nothing in it can expire or detach.
"""

from __future__ import annotations

import time
from collections.abc import Callable

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.infrastructure.db.models.catalog import Title
from app.recommendation.franchises import COLLECTION_KEY, Stories, story_order

STORY_TTL_SECONDS = 3600.0


class StoryCache:
    def __init__(
        self,
        *,
        ttl_seconds: float = STORY_TTL_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._ttl = ttl_seconds
        self._clock = clock
        self.clear()

    def clear(self) -> None:
        self._stories: Stories = {}
        self._expires_at = 0.0

    async def get(self, session: AsyncSession) -> Stories:
        now = self._clock()
        # An empty answer is not kept: it means ingest has not run yet.
        if self._stories and now < self._expires_at:
            return self._stories
        collection = Title.extra[COLLECTION_KEY]["id"].astext
        rows = await session.execute(
            select(collection, Title.release_date, Title.id)
            .where(
                collection.is_not(None),
                Title.release_date.is_not(None),
                Title.embedding.is_not(None),
            )
            .order_by(Title.external_tmdb_id)
        )
        self._stories = story_order(
            (int(collection_id), released, title_id)
            for collection_id, released, title_id in rows
            if str(collection_id).isdigit()
        )
        self._expires_at = now + self._ttl
        return self._stories


_cache = StoryCache()


async def get_stories(session: AsyncSession) -> Stories:
    """Franchises in release order, from the process-wide copy."""
    return await _cache.get(session)


def reset_story_cache() -> None:
    """Drop the shared copy (test isolation only)."""
    _cache.clear()
