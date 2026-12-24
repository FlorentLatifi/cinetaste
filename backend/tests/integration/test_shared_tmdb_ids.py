"""A film and a series with one TMDb number, outside ingest: onboarding and the migration."""

from __future__ import annotations

import subprocess
import sys
from uuid import UUID, uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.data.onboarding_seed import load_onboarding_seed_deck
from app.infrastructure.db.models.catalog import Title
from app.infrastructure.db.session import engine
from tests.integration.conftest import BACKEND_DIR, seed_catalog

pytestmark = pytest.mark.integration

BEFORE = "20261007_0010"
OLD_INDEX, NEW_INDEX = "ix_titles_external_tmdb_id", "uq_titles_tmdb_id_media_type"


async def test_a_series_never_takes_the_place_of_a_starter_film(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str
) -> None:
    film, *others = await seed_catalog(db_session)
    film.external_tmdb_id = load_onboarding_seed_deck().primary[0].tmdb_id
    shared = {
        "external_tmdb_id": film.external_tmdb_id,
        "poster_path": "/series.jpg",
        "embedding": film.embedding,
        "vote_count": 90_000,
    }
    series = Title(id=uuid4(), media_type="tv", name="Same Number", **shared)
    db_session.add(series)
    await db_session.commit()

    res = await client.get(f"{api_prefix}/guest/cards", params={"limit": 15})
    assert res.status_code == 200, res.text
    ids = [UUID(item["id"]) for item in res.json()["items"]]
    assert ids[0] == film.id
    assert series.id not in ids


def _alembic(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=BACKEND_DIR,
        capture_output=True,
        text=True,
        timeout=180,
    )


async def _tmdb_indexes() -> set[str]:
    async with engine.connect() as conn:
        rows = await conn.scalars(
            text(
                "SELECT indexname FROM pg_indexes WHERE tablename = 'titles'"
                " AND indexdef LIKE '%UNIQUE%external_tmdb_id%'"
            )
        )
        return set(rows)


async def _store(*media_types: str) -> None:
    async with engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO titles (id, media_type, name, popularity, vote_average, vote_count,"
                " external_tmdb_id) VALUES (gen_random_uuid(), :media, 'Shared', 0, 0, 0, 106)"
            ),
            [{"media": media_type} for media_type in media_types],
        )


async def _title_count() -> int:
    async with engine.connect() as conn:
        return await conn.scalar(text("SELECT count(*) FROM titles")) or 0


async def test_the_migration_goes_down_and_up_again(integration_ready: None) -> None:
    await _store("movie")
    assert await _tmdb_indexes() == {NEW_INDEX}
    try:
        down = _alembic("downgrade", BEFORE)
        assert down.returncode == 0, down.stderr
        assert await _tmdb_indexes() == {OLD_INDEX}
    finally:
        up = _alembic("upgrade", "head")
    assert up.returncode == 0, up.stderr
    assert await _tmdb_indexes() == {NEW_INDEX}
    assert await _title_count() == 1


async def test_the_migration_refuses_to_go_down_over_a_shared_number(
    integration_ready: None,
) -> None:
    """The old index cannot hold both rows, and deleting one is not its decision."""
    await _store("movie", "tv")
    try:
        down = _alembic("downgrade", BEFORE)
        assert down.returncode != 0
        assert "both a film and a series" in down.stderr
        assert await _tmdb_indexes() == {NEW_INDEX}
        assert await _title_count() == 2
    finally:
        _alembic("upgrade", "head")
