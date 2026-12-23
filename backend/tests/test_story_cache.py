"""Franchise order for the live service: read once an hour, from plain ids."""

from __future__ import annotations

from datetime import date
from uuid import uuid4

from app.application.story_cache import StoryCache


class _Session:
    def __init__(self, rows: list[tuple]) -> None:
        self.rows = rows
        self.loads = 0

    async def execute(self, _stmt):  # noqa: ANN001, ANN202
        self.loads += 1
        return list(self.rows)


async def test_films_come_back_in_release_order_and_are_kept_for_the_ttl() -> None:
    now = [1000.0]
    first, second = uuid4(), uuid4()
    session = _Session([("7", date(2003, 1, 1), second), ("7", date(1999, 1, 1), first)])
    cache = StoryCache(ttl_seconds=60, clock=lambda: now[0])
    assert await cache.get(session) == {7: (first, second)}
    now[0] += 59
    await cache.get(session)
    assert session.loads == 1
    now[0] += 2
    await cache.get(session)
    assert session.loads == 2


async def test_an_empty_catalog_is_asked_again() -> None:
    session = _Session([])
    cache = StoryCache()
    assert await cache.get(session) == {}
    a, b = uuid4(), uuid4()
    session.rows = [("7", date(1999, 1, 1), a), ("7", date(2003, 1, 1), b)]
    assert await cache.get(session) == {7: (a, b)}


async def test_a_malformed_collection_id_is_skipped() -> None:
    session = _Session([("x", date(1999, 1, 1), uuid4()), ("x", date(2003, 1, 1), uuid4())])
    assert await StoryCache().get(session) == {}
