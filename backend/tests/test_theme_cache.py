"""How many titles have each keyword: counted once an hour for the live service."""

from __future__ import annotations

from app.application.theme_cache import ThemeCountCache


class _Session:
    def __init__(self, rows: list[tuple[str, int]]) -> None:
        self.rows = rows
        self.loads = 0

    async def execute(self, _stmt):  # noqa: ANN001, ANN202
        self.loads += 1
        return list(self.rows)


async def test_the_counts_are_kept_for_the_ttl() -> None:
    now = [1000.0]
    session = _Session([("dystopia", 73), ("wormhole", 3)])
    cache = ThemeCountCache(ttl_seconds=60, clock=lambda: now[0])
    assert await cache.get(session) == {"dystopia": 73, "wormhole": 3}
    now[0] += 59
    await cache.get(session)
    assert session.loads == 1
    now[0] += 2
    await cache.get(session)
    assert session.loads == 2


async def test_an_empty_catalog_is_asked_again() -> None:
    session = _Session([])
    cache = ThemeCountCache()
    assert await cache.get(session) == {}
    session.rows = [("dystopia", 73)]
    assert await cache.get(session) == {"dystopia": 73}
