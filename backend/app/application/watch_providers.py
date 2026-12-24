"""Where-to-watch availability via TMDb (JustWatch data).

Providers change frequently — we fetch live and cache briefly (Redis or in-process).
Missing TMDb key / network errors degrade to an empty payload (never 500 the SPA).
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from collections.abc import Sequence
from dataclasses import asdict, dataclass, field
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.domain.exceptions import NotFoundError
from app.infrastructure.cache import get_store
from app.infrastructure.db.models.catalog import Title
from app.infrastructure.tmdb.client import TmdbClient

logger = logging.getLogger(__name__)

_ATTRIBUTION = "Streaming data by JustWatch via TMDB"
_REGION_RE = re.compile(r"^[A-Z]{2}$")
_PROVIDER_KINDS = ("flatrate", "free", "ads", "rent", "buy")
_MEDIA_TYPES = ("movie", "tv")
_LOGO_BASE = "https://image.tmdb.org/t/p/w92"
# Uncached titles of one slate are asked for this many at a time: a slate is
# ready in about a second without spending TMDb's whole rate limit on it.
_BATCH_CONCURRENCY = 6


@dataclass(frozen=True)
class ProviderOffer:
    provider_id: int
    name: str
    logo_url: str | None
    display_priority: int


@dataclass
class WhereToWatchResult:
    region: str
    link: str | None = None
    flatrate: list[ProviderOffer] = field(default_factory=list)
    free: list[ProviderOffer] = field(default_factory=list)
    ads: list[ProviderOffer] = field(default_factory=list)
    rent: list[ProviderOffer] = field(default_factory=list)
    buy: list[ProviderOffer] = field(default_factory=list)
    available: bool = False
    attribution: str = _ATTRIBUTION
    # "tmdb", or "none" when nobody could be asked: then ``available`` being
    # false means "unknown", and the app must not claim the title is nowhere.
    source: str = "tmdb"

    def to_dict(self) -> dict[str, Any]:
        return {
            "region": self.region,
            "link": self.link,
            "flatrate": [asdict(p) for p in self.flatrate],
            "free": [asdict(p) for p in self.free],
            "ads": [asdict(p) for p in self.ads],
            "rent": [asdict(p) for p in self.rent],
            "buy": [asdict(p) for p in self.buy],
            "available": self.available,
            "attribution": self.attribution,
            "source": self.source,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any], *, region: str) -> WhereToWatchResult:
        """Read back what ``to_dict`` stored in the cache."""
        offers = {k: [ProviderOffer(**p) for p in data.get(k) or []] for k in _PROVIDER_KINDS}
        return cls(
            region=data.get("region", region),
            link=data.get("link"),
            **offers,
            available=bool(data.get("available")),
            attribution=_ATTRIBUTION,
            source=data.get("source", "cache"),
        )

    def streaming(self) -> list[ProviderOffer]:
        """Included in a subscription, or free: what "can I press play" means."""
        return _distinct([*self.flatrate, *self.free, *self.ads])

    def paid(self) -> list[ProviderOffer]:
        """Rent or buy this one title."""
        return _distinct([*self.rent, *self.buy])


def _distinct(offers: Sequence[ProviderOffer]) -> list[ProviderOffer]:
    """Each service once, where it first appears (Netflix can be subscription *and* ads)."""
    first: dict[int, ProviderOffer] = {}
    for offer in offers:
        first.setdefault(offer.provider_id, offer)
    return list(first.values())


def normalize_region(region: str | None, default: str = "US") -> str:
    raw = (region or default or "US").strip().upper()
    if not _REGION_RE.match(raw):
        return default.upper() if _REGION_RE.match(default.upper()) else "US"
    return raw


def parse_watch_providers_payload(
    payload: dict[str, Any],
    *,
    region: str,
) -> WhereToWatchResult:
    """Parse TMDb ``/watch/providers`` JSON for one ISO-3166-1 region."""
    region = normalize_region(region)
    results = payload.get("results") or {}
    country = results.get(region) if isinstance(results, dict) else None
    if not isinstance(country, dict):
        return WhereToWatchResult(region=region, available=False)

    def offers(kind: str) -> list[ProviderOffer]:
        rows = country.get(kind) or []
        if not isinstance(rows, list):
            return []
        out: list[ProviderOffer] = []
        seen: set[int] = set()
        for row in rows:
            if not isinstance(row, dict):
                continue
            pid = row.get("provider_id")
            name = row.get("provider_name")
            if pid is None or not name:
                continue
            try:
                provider_id = int(pid)
            except (TypeError, ValueError):
                continue
            if provider_id in seen:
                continue
            seen.add(provider_id)
            logo_path = row.get("logo_path")
            logo_url = None
            if isinstance(logo_path, str) and logo_path:
                logo_url = (
                    logo_path
                    if logo_path.startswith("http")
                    else f"{_LOGO_BASE}{logo_path}"
                )
            raw_priority = row.get("display_priority")
            try:
                priority = int(raw_priority) if raw_priority is not None else 999
            except (TypeError, ValueError):
                priority = 999
            out.append(
                ProviderOffer(
                    provider_id=provider_id,
                    name=str(name),
                    logo_url=logo_url,
                    display_priority=priority,
                )
            )
        out.sort(key=lambda p: (p.display_priority, p.name.lower()))
        return out

    buckets = {k: offers(k) for k in _PROVIDER_KINDS}
    link = country.get("link")
    if link is not None and not isinstance(link, str):
        link = None
    available = any(buckets[k] for k in _PROVIDER_KINDS)
    return WhereToWatchResult(
        region=region,
        link=link,
        flatrate=buckets["flatrate"],
        free=buckets["free"],
        ads=buckets["ads"],
        rent=buckets["rent"],
        buy=buckets["buy"],
        available=available,
    )


class WatchProvidersService:
    def __init__(self, session: AsyncSession, settings: Settings) -> None:
        self._session = session
        self._settings = settings

    async def _cache_get(self, key: str) -> str | None:
        return await get_store().get(key)

    async def _cache_set(self, key: str, value: str, ex: int) -> None:
        await get_store().set(key, value, ttl_seconds=ex)

    async def for_title(
        self,
        title_id: UUID,
        *,
        region: str | None = None,
    ) -> WhereToWatchResult:
        title = await self._session.get(Title, title_id)
        if title is None:
            raise NotFoundError("Title not found")

        reg = normalize_region(region, self._settings.watch_provider_region)
        found = await self._cached(title.media_type, title.external_tmdb_id, reg)
        if found is None and title.media_type in _MEDIA_TYPES and self._settings.tmdb_api_key:
            tmdb = TmdbClient(self._settings)
            try:
                found = await self._fetch(tmdb, title.media_type, title.external_tmdb_id, reg)
            finally:
                await tmdb.aclose()
        return found or WhereToWatchResult(region=reg, source="none")

    async def for_titles(
        self,
        title_ids: Sequence[UUID],
        *,
        region: str | None = None,
    ) -> tuple[str, dict[UUID, WhereToWatchResult]]:
        """Availability for a whole slate in one request: ``(region, by title id)``.

        A title TMDb could not answer for is left out, so the app can tell "not
        available there" from "we don't know". Unknown ids are left out too.
        """
        reg = normalize_region(region, self._settings.watch_provider_region)
        rows = (
            await self._session.execute(
                select(Title.id, Title.media_type, Title.external_tmdb_id).where(
                    Title.id.in_(title_ids), Title.media_type.in_(_MEDIA_TYPES)
                )
            )
        ).all()
        # Nothing below touches the database. End the transaction now so a slate
        # waiting on TMDb does not sit on one of the pool's few connections.
        await self._session.commit()

        results: dict[UUID, WhereToWatchResult] = {}
        missing = []
        for title_id, media_type, tmdb_id in rows:
            cached = await self._cached(media_type, tmdb_id, reg)
            if cached is not None:
                results[title_id] = cached
            else:
                missing.append((title_id, media_type, tmdb_id))
        if not missing or not self._settings.tmdb_api_key:
            return reg, results

        slots = asyncio.Semaphore(_BATCH_CONCURRENCY)
        tmdb = TmdbClient(self._settings)

        async def ask(title_id: UUID, media_type: str, tmdb_id: int) -> None:
            async with slots:
                found = await self._fetch(tmdb, media_type, tmdb_id, reg)
            if found is not None:
                results[title_id] = found

        try:
            await asyncio.gather(*(ask(*row) for row in missing))
        finally:
            await tmdb.aclose()
        return reg, results

    @staticmethod
    def _cache_key(media_type: str, tmdb_id: int, region: str) -> str:
        return f"watch_providers:{media_type}:{tmdb_id}:{region}"

    async def _cached(
        self, media_type: str, tmdb_id: int, region: str
    ) -> WhereToWatchResult | None:
        key = self._cache_key(media_type, tmdb_id, region)
        cached = await self._cache_get(key)
        if not cached:
            return None
        try:
            return WhereToWatchResult.from_dict(json.loads(cached), region=region)
        except Exception:  # noqa: BLE001 - a bad cache entry is a miss
            logger.warning("watch_providers_cache_invalid key=%s", key, exc_info=True)
            return None

    async def _fetch(
        self, tmdb: TmdbClient, media_type: str, tmdb_id: int, region: str
    ) -> WhereToWatchResult | None:
        """Ask TMDb and cache the answer; None when it could not be reached."""
        try:
            payload = await tmdb.get_watch_providers(media_type, tmdb_id)
        except Exception:  # noqa: BLE001 - availability is never worth a 500
            logger.warning(
                "watch_providers_tmdb_failed media_type=%s tmdb_id=%s",
                media_type,
                tmdb_id,
                exc_info=True,
            )
            return None
        result = parse_watch_providers_payload(payload, region=region)
        await self._cache_set(
            self._cache_key(media_type, tmdb_id, region),
            json.dumps(result.to_dict()),
            ex=self._settings.watch_provider_cache_ttl_seconds,
        )
        return result
