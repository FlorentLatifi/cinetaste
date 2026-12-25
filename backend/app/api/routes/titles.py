from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import DbSession, VerifiedUser, get_settings_dep
from app.api.schemas.titles import (
    ExternalTitleOut,
    InteractionRequest,
    ProviderOfferOut,
    RecommendationItemOut,
    RecommendationSlateOut,
    TitleDetailOut,
    TitleImportOut,
    TitleImportRequest,
    TitleSummaryOut,
    WhereToWatchOut,
)
from app.application.onboarding_service import OnboardingService
from app.application.recommendation_service import RecommendationService
from app.application.taste_recompute import recompute_profile_after_response
from app.application.taste_service import TasteService
from app.application.title_import import TitleImportService
from app.application.watch_providers import WatchProvidersService
from app.core.config import Settings
from app.domain.exceptions import NotFoundError
from app.infrastructure.tmdb.client import TmdbClient

router = APIRouter()


def _rec_service(session: AsyncSession, settings: Settings) -> RecommendationService:
    return RecommendationService(session, settings)


@router.get("/recommendations/for-you", response_model=RecommendationSlateOut)
async def for_you(
    user: VerifiedUser,
    session: DbSession,
    settings: Annotated[Settings, Depends(get_settings_dep)],
    limit: int = Query(default=20, ge=1, le=50),
) -> RecommendationSlateOut:
    service = _rec_service(session, settings)
    slate = await service.for_you(user.id, limit=limit)
    # Log what was shown once per computed slate, not on every cache hit.
    if slate.fresh:
        await service.log_impressions(user.id, slate.items, slate_id=slate.slate_id)
    films = await service.cited_films(slate.items)
    items = [RecommendationItemOut.from_ranked(title, item, films) for title, item in slate.items]
    return RecommendationSlateOut(items=items, slate_id=slate.slate_id)


@router.get("/titles/search", response_model=list[TitleSummaryOut])
async def search_titles(
    user: VerifiedUser,
    session: DbSession,
    settings: Annotated[Settings, Depends(get_settings_dep)],
    q: str = Query(min_length=1, max_length=120),
    limit: int = Query(default=20, ge=1, le=50),
) -> list[TitleSummaryOut]:
    service = _rec_service(session, settings)
    titles = await service.search(q, limit=limit)
    return [TitleSummaryOut.from_title(t) for t in titles]


# Declared before /titles/{title_id}: that route would otherwise take
# "external-search" as an id and answer 422.
@router.get("/titles/external-search", response_model=list[ExternalTitleOut])
async def external_search(
    user: VerifiedUser,
    session: DbSession,
    settings: Annotated[Settings, Depends(get_settings_dep)],
    q: str = Query(min_length=2, max_length=120),
) -> list[ExternalTitleOut]:
    """Movies and TV on TMDb matching ``q``, for titles the catalog lacks.

    503 ``tmdb_not_configured`` when there is no TMDb key; the app then just
    doesn't offer it.
    """
    tmdb = TmdbClient(settings)
    try:
        rows = await TitleImportService(session, tmdb).search(q.strip())
    finally:
        await tmdb.aclose()
    return [
        ExternalTitleOut(
            tmdb_id=r.tmdb_id,
            media_type=r.media_type,
            name=r.name,
            year=r.year,
            overview=r.overview,
            poster_url=f"https://image.tmdb.org/t/p/w342{r.poster_path}" if r.poster_path else None,
            title_id=r.title_id,
        )
        for r in rows
    ]


@router.post("/titles/import", response_model=TitleImportOut)
async def import_title(
    body: TitleImportRequest,
    user: VerifiedUser,
    session: DbSession,
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> TitleImportOut:
    """Add a TMDb title to the catalog (if needed) so it can be rated.

    Idempotent: a title already in the catalog returns its id without a TMDb
    call or counting against the hourly import cap.
    """
    tmdb = TmdbClient(settings)
    try:
        title_id = await TitleImportService(session, tmdb).import_title(
            user_id=user.id, media_type=body.media_type, tmdb_id=body.tmdb_id
        )
    finally:
        await tmdb.aclose()
    return TitleImportOut(id=title_id)


@router.get("/titles/{title_id}/similar", response_model=list[TitleSummaryOut])
async def similar_titles(
    title_id: UUID,
    user: VerifiedUser,
    session: DbSession,
    settings: Annotated[Settings, Depends(get_settings_dep)],
    limit: int = Query(default=12, ge=1, le=30),
) -> list[TitleSummaryOut]:
    service = _rec_service(session, settings)
    if not await service.title_exists(title_id):
        raise NotFoundError("Title not found")
    titles = await service.similar_titles(title_id, limit=limit)
    return [TitleSummaryOut.from_title(t) for t in titles]


@router.get("/titles/{title_id}", response_model=TitleDetailOut)
async def get_title(
    title_id: UUID,
    user: VerifiedUser,
    session: DbSession,
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> TitleDetailOut:
    service = _rec_service(session, settings)
    title = await service.get_title(title_id)
    if title is None:
        raise NotFoundError("Title not found")
    out = TitleDetailOut.from_title_detail(title)
    out.my_state, out.my_rating = await service.user_title_status(user.id, title_id)
    return out


@router.get("/titles/{title_id}/where-to-watch", response_model=WhereToWatchOut)
async def where_to_watch(
    title_id: UUID,
    user: VerifiedUser,
    session: DbSession,
    settings: Annotated[Settings, Depends(get_settings_dep)],
    region: str | None = Query(
        default=None,
        min_length=2,
        max_length=2,
        description="ISO-3166-1 alpha-2 country code (e.g. US, GB, DE)",
    ),
) -> WhereToWatchOut:
    """Streaming / rent / buy options for a title in one region.

    Data from TMDb (JustWatch). When TMDb is unconfigured or unreachable the
    answer is still 200, with ``source="none"``: the page works, and says the
    list didn't load instead of claiming the title is nowhere.
    """
    service = WatchProvidersService(session, settings)
    result = await service.for_title(title_id, region=region)

    def map_offers(rows: list) -> list[ProviderOfferOut]:
        return [
            ProviderOfferOut(
                provider_id=p.provider_id,
                name=p.name,
                logo_url=p.logo_url,
                display_priority=p.display_priority,
            )
            for p in rows
        ]

    return WhereToWatchOut(
        region=result.region,
        link=result.link,
        flatrate=map_offers(result.flatrate),
        free=map_offers(result.free),
        ads=map_offers(result.ads),
        rent=map_offers(result.rent),
        buy=map_offers(result.buy),
        available=result.available,
        attribution=result.attribution,
        source=result.source,
    )


@router.post("/titles/{title_id}/interactions", status_code=204)
async def interact(
    title_id: UUID,
    body: InteractionRequest,
    user: VerifiedUser,
    session: DbSession,
    background: BackgroundTasks,
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> None:
    """Record one rating, save or undo.

    The write and the cache invalidation happen here; rebuilding the taste
    profile happens after the response unless configured otherwise, because it
    re-reads the whole history and grew to 324 ms at two thousand ratings. What
    the user sees straight away — the title leaving the feed, undo, history —
    comes from the event log and user_title_state, not the profile.
    """
    service = _rec_service(session, settings)
    if not await service.title_exists(title_id):
        raise NotFoundError("Title not found")

    deferred = settings.taste_recompute_deferred
    taste = TasteService(session, half_life_days=settings.taste_half_life_days)
    await taste.record_interaction(
        user_id=user.id,
        title_id=title_id,
        event_type=body.event_type,
        recompute=not deferred,
    )
    if deferred:
        # Bump now so the next For You is rebuilt; rebuild the profile behind it.
        await taste.bump_profile_version(user.id)
    await service.invalidate_user(user.id)
    # Rating titles from search counts toward onboarding as much as the deck.
    await OnboardingService(session, taste, service).complete_if_earned(user)

    if deferred:
        background.add_task(recompute_profile_after_response, user.id, settings)


@router.get("/watchlist", response_model=list[TitleSummaryOut])
async def watchlist(
    user: VerifiedUser,
    session: DbSession,
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> list[TitleSummaryOut]:
    service = _rec_service(session, settings)
    titles = await service.watchlist(user.id)
    return [TitleSummaryOut.from_title(t) for t in titles]
