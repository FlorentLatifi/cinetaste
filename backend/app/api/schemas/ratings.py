from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

from app.api.schemas.common import StrictModel
from app.application.ratings_import import MAX_ROWS


class ImportedRatingIn(StrictModel):
    name: str = Field(min_length=1, max_length=512)
    year: int | None = Field(default=None, ge=1870, le=2100)
    # Letterboxd's half stars, 0.5 to 5.
    rating: float = Field(ge=0.5, le=5, multiple_of=0.5)


class RatingsImportRequest(StrictModel):
    source: Literal["letterboxd"]
    # Oldest first: the order they are recorded in.
    ratings: list[ImportedRatingIn] = Field(min_length=1, max_length=MAX_ROWS)


class UnmatchedRatingOut(BaseModel):
    name: str
    year: int | None


class RatingsImportResultOut(BaseModel):
    """The three add up to the rows sent."""

    added: int
    already_rated: int
    not_found: list[UnmatchedRatingOut]


class RatingsImportStatusOut(BaseModel):
    # Imported ratings that an undo would delete.
    count: int
    imported_at: datetime | None


class RatingsImportUndoOut(BaseModel):
    removed: int
