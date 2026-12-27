"""Ratings brought from another service (Letterboxd)."""

from __future__ import annotations

from fastapi import APIRouter

from app.api.deps import AppSettings, CurrentUser, DbSession, VerifiedUser
from app.api.schemas.ratings import (
    RatingsImportRequest,
    RatingsImportResultOut,
    RatingsImportStatusOut,
    RatingsImportUndoOut,
    UnmatchedRatingOut,
)
from app.application.ratings_import import RatingsImportService
from app.domain.letterboxd import RatingRow

router = APIRouter()


@router.post("/me/ratings/import", response_model=RatingsImportResultOut)
async def import_ratings(
    body: RatingsImportRequest,
    user: VerifiedUser,
    session: DbSession,
    settings: AppSettings,
) -> RatingsImportResultOut:
    """Rate the films named that have not been judged here yet."""
    rows = [RatingRow(name=r.name, year=r.year, stars=r.rating) for r in body.ratings]
    outcome = await RatingsImportService(session, settings).add(user, rows)
    return RatingsImportResultOut(
        added=outcome.added,
        already_rated=outcome.already_rated,
        not_found=[UnmatchedRatingOut(name=r.name, year=r.year) for r in outcome.not_found],
    )


@router.get("/me/ratings/import", response_model=RatingsImportStatusOut)
async def ratings_import_status(
    user: CurrentUser,
    session: DbSession,
    settings: AppSettings,
) -> RatingsImportStatusOut:
    status = await RatingsImportService(session, settings).status(user.id)
    return RatingsImportStatusOut(count=status.count, imported_at=status.imported_at)


@router.delete("/me/ratings/import", response_model=RatingsImportUndoOut)
async def undo_ratings_import(
    user: CurrentUser,
    session: DbSession,
    settings: AppSettings,
) -> RatingsImportUndoOut:
    """Delete every imported rating; what was done here stays."""
    removed = await RatingsImportService(session, settings).undo(user)
    return RatingsImportUndoOut(removed=removed)
