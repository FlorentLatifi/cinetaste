"""One film for whoever was sent a link to it, with no account.

The answer is kept by the CDN and handed to everyone, so besides opening for a
stranger it must never say anything about the person who asked first.
"""

from __future__ import annotations

from uuid import uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from tests.integration.conftest import seed_catalog

pytestmark = pytest.mark.integration


async def _signed_in(client: AsyncClient, api: str) -> dict[str, str]:
    res = await client.post(
        f"{api}/auth/register",
        json={"email": f"link-{uuid4().hex[:8]}@example.com", "password": "a-long-password-1"},
    )
    assert res.status_code == 201, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


async def test_a_shared_film_opens_without_an_account(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str
) -> None:
    title = (await seed_catalog(db_session, count=6))[0]

    res = await client.get(f"{api_prefix}/guest/titles/{title.id}")

    assert res.status_code == 200, res.text
    body = res.json()
    assert (body["id"], body["name"]) == (str(title.id), title.name)
    assert {"overview", "backdrop_path", "genres", "credits", "keywords"} <= body.keys()


async def test_it_is_the_signed_in_page_without_the_viewer(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str
) -> None:
    title = (await seed_catalog(db_session, count=6))[0]
    headers = await _signed_in(client, api_prefix)
    rated = await client.post(
        f"{api_prefix}/titles/{title.id}/interactions",
        json={"event_type": "rate_4"},
        headers=headers,
    )
    assert rated.status_code == 204, rated.text
    own = (await client.get(f"{api_prefix}/titles/{title.id}", headers=headers)).json()
    assert (own.pop("my_state"), own.pop("my_rating")) == ("like", "rate_4")

    # Even asked with a session, because the next person gets the same copy.
    shared = await client.get(f"{api_prefix}/guest/titles/{title.id}", headers=headers)

    assert shared.json() == own


async def test_the_cdn_may_keep_a_film_and_a_browser_may_not(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str
) -> None:
    title = (await seed_catalog(db_session, count=6))[0]

    res = await client.get(f"{api_prefix}/guest/titles/{title.id}")

    directives = {part.strip() for part in res.headers["cache-control"].split(",")}
    assert {"public", "max-age=0", "s-maxage=3600"} <= directives
    # A response that sets a cookie is not kept, and would hand out a session if it were.
    assert "set-cookie" not in res.headers


async def test_an_unknown_film_is_a_404_kept_only_briefly(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str
) -> None:
    await seed_catalog(db_session, count=6)

    res = await client.get(f"{api_prefix}/guest/titles/{uuid4()}")

    assert res.status_code == 404
    assert res.json()["code"] == "not_found"
    assert res.headers["cache-control"] == "public, max-age=0, s-maxage=60"


@pytest.mark.parametrize("bad_id", ["1", "not-an-id", "%3Cscript%3E"])
async def test_an_id_that_is_not_one_is_refused_and_not_kept(
    client: AsyncClient, api_prefix: str, bad_id: str
) -> None:
    res = await client.get(f"{api_prefix}/guest/titles/{bad_id}")

    assert res.status_code == 422
    assert "cache-control" not in res.headers


async def test_the_signed_in_page_still_needs_an_account_and_is_never_kept(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str
) -> None:
    title = (await seed_catalog(db_session, count=6))[0]
    path = f"{api_prefix}/titles/{title.id}"
    assert (await client.get(path)).status_code == 401

    own = await client.get(path, headers=await _signed_in(client, api_prefix))

    assert own.status_code == 200
    assert "s-maxage" not in own.headers.get("cache-control", "")
