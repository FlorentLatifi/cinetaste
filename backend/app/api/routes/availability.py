"""Where a slate of picks can be watched, in one country.

Public, because the first question about a good pick is "can I press play on
it", and someone without an account asks it too. It reveals nothing personal:
the answer is the same for everyone in that country. One request covers a whole
slate; the per-title route behind sign-in stays for the detail page.
"""

from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query

from app.api.deps import AppSettings, DbSession
from app.api.schemas.titles import AvailabilityItemOut, AvailabilityOut, WatchOptionOut
from app.application.watch_providers import ProviderOffer, WatchProvidersService

router = APIRouter()

# One slate. Each uncached title is a TMDb request, so this bounds what one call costs.
MAX_TITLES = 20
# A card has room for a few names; the TMDb link has the rest.
MAX_OPTIONS = 4


def _options(offers: list[ProviderOffer]) -> list[WatchOptionOut]:
    return [WatchOptionOut(name=o.name, logo_url=o.logo_url) for o in offers[:MAX_OPTIONS]]


@router.get("/where-to-watch", response_model=AvailabilityOut)
async def where_to_watch(
    session: DbSession,
    settings: AppSettings,
    ids: Annotated[list[UUID], Query(min_length=1, max_length=MAX_TITLES)],
    region: Annotated[str, Query(pattern="^[A-Za-z]{2}$", description="ISO 3166-1 country code")],
) -> AvailabilityOut:
    found_region, found = await WatchProvidersService(session, settings).for_titles(
        ids, region=region
    )
    return AvailabilityOut(
        region=found_region,
        items={
            title_id: AvailabilityItemOut(
                stream=_options(result.streaming()),
                paid=_options(result.paid()),
                link=result.link,
            )
            for title_id, result in found.items()
        },
    )
