"""Franchise order through the real API and database: part two waits for part one."""

from __future__ import annotations

from datetime import date
from uuid import uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.infrastructure.db.models.catalog import Title
from tests.integration.conftest import seed_catalog

pytestmark = pytest.mark.integration

SAGA = {"id": 77, "name": "Integration Saga"}


async def _catalog_with_a_saga(session: AsyncSession) -> tuple[list[Title], Title, Title]:
    """The seed catalog with two thrillers turned into parts one and two of a story."""
    titles = await seed_catalog(session)
    one, two = titles[12], titles[18]
    for part, year in ((one, 2001), (two, 2004)):
        part.extra = {**(part.extra or {}), "collection": SAGA}
        part.release_date = date(year, 5, 1)
    two.vote_average = 8.9  # the sequel is the better-rated film
    await session.commit()
    return titles, one, two


async def test_a_guest_is_offered_the_sequel_only_after_part_one(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str
) -> None:
    titles, one, two = await _catalog_with_a_saga(db_session)
    liked = [
        {"title_id": str(titles[0].id), "action": "rate_4"},
        {"title_id": str(titles[6].id), "action": "rate_4"},
        {"title_id": str(titles[1].id), "action": "rate_1"},
    ]

    async def offered(part_one: str | None) -> set[str]:
        extra = [{"title_id": str(one.id), "action": part_one}] if part_one else []
        res = await client.post(
            f"{api_prefix}/guest/recommendations", json={"reactions": [*liked, *extra], "limit": 8}
        )
        assert res.status_code == 200, res.text
        return {item["title"]["id"] for item in res.json()["items"]}

    slate = await offered(None)
    assert str(one.id) in slate and str(two.id) not in slate
    assert str(two.id) in await offered("rate_4")
    # Passing on part one is not having seen it.
    assert str(two.id) not in await offered("haven't_seen")


async def test_for_you_moves_to_the_sequel_once_part_one_is_rated(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str
) -> None:
    titles, one, two = await _catalog_with_a_saga(db_session)
    reg = await client.post(
        f"{api_prefix}/auth/register",
        json={"email": f"u_{uuid4().hex[:10]}@example.com", "password": "secure-pass-123"},
    )
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

    async def act(title: Title, event: str) -> None:
        res = await client.post(
            f"{api_prefix}/titles/{title.id}/interactions",
            headers=headers,
            json={"event_type": event},
        )
        assert res.status_code == 204, res.text

    async def offered() -> set[str]:
        res = await client.get(f"{api_prefix}/recommendations/for-you?limit=8", headers=headers)
        assert res.status_code == 200, res.text
        return {item["title"]["id"] for item in res.json()["items"]}

    await act(titles[0], "rate_4")
    await act(titles[6], "rate_4")
    assert str(one.id) in await offered()

    # Saved for later is out of the feed but not seen, so the sequel still waits.
    await act(one, "watchlist")
    assert {str(one.id), str(two.id)}.isdisjoint(await offered())

    await act(one, "rate_4")
    assert str(two.id) in await offered()
