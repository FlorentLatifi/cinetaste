"""Which film of a franchise comes next (pure — no database).

Ranking scores every film on its own, so a newcomer could be offered *Part III*
of a story they never started. ``story_order`` puts each franchise in release
order; ``waiting_sequels`` says which films have to wait for an earlier one.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping
from datetime import date
from operator import itemgetter
from typing import Any
from uuid import UUID

# Ingest stores ``extra["collection"] = {"id": <TMDb id>, "name": ...}``.
COLLECTION_KEY = "collection"

# More films than this is a loose series (James Bond, Godzilla), not a story:
# any entry is a fine place to start, and the first one is rarely the best.
STORY_MAX_FILMS = 12

# TMDb collection id -> its films in release order.
Stories = Mapping[int, tuple[UUID, ...]]


def collection_of(title: Any) -> int | None:
    """TMDb collection (franchise) id from ``extra``; None for standalone titles."""
    raw = (getattr(title, "extra", None) or {}).get(COLLECTION_KEY)
    if not isinstance(raw, dict):
        return None
    try:
        return int(raw["id"])
    except (KeyError, TypeError, ValueError):
        return None


def story_order(films: Iterable[tuple[int, date, UUID]]) -> dict[int, tuple[UUID, ...]]:
    """``(collection, release date, title id)`` rows → films per story, first to last.

    Films released on the same day keep the order they came in.
    """
    by_collection: dict[int, list[tuple[date, UUID]]] = {}
    for collection, released, title_id in films:
        by_collection.setdefault(collection, []).append((released, title_id))
    return {
        collection: tuple(title_id for _released, title_id in sorted(parts, key=itemgetter(0)))
        for collection, parts in by_collection.items()
        if 2 <= len(parts) <= STORY_MAX_FILMS
    }


def waiting_sequels(
    titles: Iterable[Any], stories: Stories, seen: Collection[UUID]
) -> frozenset[UUID]:
    """Which of ``titles`` have an earlier film of their story still to watch."""
    waiting: set[UUID] = set()
    for title in titles:
        story = stories.get(collection_of(title) or 0, ())
        upcoming = next((film for film in story if film not in seen), None)
        if upcoming is not None and upcoming != title.id and title.id in story:
            waiting.add(title.id)
    return frozenset(waiting)
