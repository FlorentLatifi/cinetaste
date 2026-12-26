"""The list behind /sitemap.xml: which films a search engine is told about."""

from __future__ import annotations

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from tests.integration.conftest import seed_catalog

pytestmark = pytest.mark.integration


async def test_lists_every_film_with_a_story_without_an_account(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str
) -> None:
    titles = await seed_catalog(db_session, count=6)

    res = await client.get(f"{api_prefix}/guest/titles")

    assert res.status_code == 200, res.text
    # Ids and nothing else: the function behind /sitemap.xml relies on this shape.
    assert res.json() == {"ids": sorted(str(title.id) for title in titles)}


@pytest.mark.parametrize("overview", [None, "", "  "])
async def test_leaves_out_a_film_without_a_story(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str, overview: str | None
) -> None:
    silent, *others = await seed_catalog(db_session, count=6)
    silent.overview = overview
    await db_session.commit()

    ids = (await client.get(f"{api_prefix}/guest/titles")).json()["ids"]

    assert ids == sorted(str(title.id) for title in others)


async def test_an_empty_catalog_is_an_empty_list(client: AsyncClient, api_prefix: str) -> None:
    res = await client.get(f"{api_prefix}/guest/titles")

    assert (res.status_code, res.json()) == (200, {"ids": []})


async def test_the_cdn_may_keep_the_list_for_a_day(client: AsyncClient, api_prefix: str) -> None:
    res = await client.get(f"{api_prefix}/guest/titles")

    directives = {part.strip() for part in res.headers["cache-control"].split(",")}
    assert {"public", "max-age=0", "s-maxage=86400"} <= directives
    assert "set-cookie" not in res.headers
