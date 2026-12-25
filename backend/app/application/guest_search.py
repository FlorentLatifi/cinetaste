"""Title search for someone without an account.

What a guest types is kept nowhere: it is not logged, and the cache is keyed by a
keyed hash of it and holds only the ids of what was found.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
from uuid import UUID

from app.application.recommendation_service import RecommendationService
from app.infrastructure.cache import KeyValueStore
from app.infrastructure.db.models.catalog import Title

logger = logging.getLogger(__name__)

# Long enough for a popular film typed by many visitors, short enough that a new
# ingest shows up within minutes.
_TTL_SECONDS = 300
# Bumped when search ranks or filters differently: Redis outlives deploys.
_VERSION = "v1"


def guest_search_cache_key(query: str, limit: int, secret: str) -> str:
    # An HMAC: film titles are few enough that a plain hash of one is soon guessed.
    # Search ignores case, so "Dune" and "dune" are one entry.
    message = f"guest-search|{limit}|{query.lower()}".encode()
    digest = hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()
    return f"guest:search:{_VERSION}:{digest}"


async def search_for_guest(
    service: RecommendationService,
    store: KeyValueStore,
    query: str,
    *,
    limit: int,
    secret: str,
) -> list[Title]:
    key = guest_search_cache_key(query, limit, secret)
    cached = await _read(store, key)
    if cached is not None:
        return await service.titles_by_ids(cached)
    titles = await service.search(query, limit=limit)
    await _write(store, key, [title.id for title in titles])
    return titles


async def _read(store: KeyValueStore, key: str) -> list[UUID] | None:
    """The stored ids, or None. A broken cache is a miss, never an error."""
    try:
        raw = await store.get(key)
        return None if raw is None else [UUID(value) for value in json.loads(raw)]
    except Exception:  # noqa: BLE001
        logger.warning("guest_search_cache_read_failed", exc_info=True)
        return None


async def _write(store: KeyValueStore, key: str, ids: list[UUID]) -> None:
    try:
        await store.set(key, json.dumps([str(i) for i in ids]), ttl_seconds=_TTL_SECONDS)
    except Exception:  # noqa: BLE001
        logger.warning("guest_search_cache_write_failed", exc_info=True)
