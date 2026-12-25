"""Where to watch, for a slate and without an account."""

from __future__ import annotations

from uuid import uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.application import watch_providers
from app.core.config import get_settings
from tests.integration.conftest import seed_catalog

pytestmark = pytest.mark.integration


def _service(provider_id: int, name: str) -> dict:
    return {
        "provider_id": provider_id,
        "provider_name": name,
        "logo_path": f"/{provider_id}.jpg",
        "display_priority": provider_id,
    }


@pytest.fixture
def tmdb(monkeypatch):  # noqa: ANN001, ANN201
    """TMDb that knows one country and counts what it was asked."""
    asked: list[int] = []

    class FakeTmdb:
        def __init__(self, _settings) -> None:  # noqa: ANN001
            pass

        async def get_watch_providers(self, _media_type: str, tmdb_id: int) -> dict:
            asked.append(tmdb_id)
            return {
                "results": {
                    "XK": {
                        "link": "https://www.themoviedb.org/movie/1/watch?locale=XK",
                        "flatrate": [_service(n, f"Service {n}") for n in range(1, 8)],
                        "buy": [_service(20, "Store")],
                    }
                }
            }

        async def aclose(self) -> None:
            pass

    monkeypatch.setattr(watch_providers, "TmdbClient", FakeTmdb)
    monkeypatch.setattr(get_settings(), "tmdb_api_key", "test-key")
    return asked


async def test_a_guest_sees_where_a_slate_can_be_watched(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str, tmdb: list[int]
) -> None:
    titles = (await seed_catalog(db_session))[:3]
    params = [("region", "xk"), *(("ids", str(t.id)) for t in titles), ("ids", str(uuid4()))]

    res = await client.get(f"{api_prefix}/where-to-watch", params=params)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["region"] == "XK"
    assert "JustWatch" in body["attribution"], "their data has to be credited"
    assert set(body["items"]) == {str(t.id) for t in titles}, "an unknown id is simply not there"
    first = body["items"][str(titles[0].id)]
    assert [s["name"] for s in first["stream"]] == [
        "Service 1",
        "Service 2",
        "Service 3",
        "Service 4",
    ]
    assert first["stream"][0]["logo_url"].endswith("/1.jpg")
    assert [s["name"] for s in first["paid"]] == ["Store"]
    assert first["link"].startswith("https://")
    assert len(tmdb) == 3

    # The second person to ask costs TMDb nothing.
    again = await client.get(f"{api_prefix}/where-to-watch", params=params)
    assert again.json() == body
    assert len(tmdb) == 3


async def test_not_available_there_is_an_answer(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str, tmdb: list[int]
) -> None:
    title = (await seed_catalog(db_session))[0]
    res = await client.get(
        f"{api_prefix}/where-to-watch", params={"region": "SM", "ids": str(title.id)}
    )
    assert res.json()["items"] == {str(title.id): {"stream": [], "paid": [], "link": None}}


@pytest.mark.parametrize(
    "params",
    [
        {"region": "XK"},
        {"ids": str(uuid4())},
        {"region": "Kosovo", "ids": str(uuid4())},
        {"region": "XK", "ids": "not-an-id"},
        [("region", "XK"), *(("ids", str(uuid4())) for _ in range(21))],
    ],
)
async def test_the_request_is_bounded(client: AsyncClient, api_prefix: str, params) -> None:  # noqa: ANN001
    res = await client.get(f"{api_prefix}/where-to-watch", params=params)
    assert res.status_code == 422, res.text
