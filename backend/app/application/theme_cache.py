"""How many titles have each keyword, kept in memory.

A reason names the rarest theme two films share, and only the whole catalog can say
which one is rare. The numbers change when ingest runs, and they choose words, not
films, so one small copy is shared for an hour, like ``story_cache``.
"""

from __future__ import annotations

import time
from collections.abc import Callable, Mapping

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.infrastructure.db.models.catalog import Keyword, TitleKeyword

THEME_TTL_SECONDS = 3600.0


class ThemeCountCache:
    def __init__(
        self,
        *,
        ttl_seconds: float = THEME_TTL_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._ttl = ttl_seconds
        self._clock = clock
        self.clear()

    def clear(self) -> None:
        self._counts: Mapping[str, int] = {}
        self._expires_at = 0.0

    async def get(self, session: AsyncSession) -> Mapping[str, int]:
        now = self._clock()
        # An empty answer is not kept: it means ingest has not run yet.
        if self._counts and now < self._expires_at:
            return self._counts
        titles = func.count()
        rows = await session.execute(
            select(func.lower(Keyword.name), titles)
            .join(TitleKeyword, TitleKeyword.keyword_id == Keyword.id)
            .group_by(func.lower(Keyword.name))
            # One title: the same as unknown (``themes.rarest_first``), and most of the list.
            .having(titles > 1)
        )
        self._counts = {name: count for name, count in rows}
        self._expires_at = now + self._ttl
        return self._counts


_cache = ThemeCountCache()


async def get_theme_counts(session: AsyncSession) -> Mapping[str, int]:
    """Titles per keyword (lowercase), from the process-wide copy."""
    return await _cache.get(session)


def reset_theme_cache() -> None:
    """Drop the shared copy (test isolation only)."""
    _cache.clear()
