"""Letterboxd ratings against real Postgres: add, keep, undo."""

from __future__ import annotations

from uuid import uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_settings_dep
from app.application import ratings_import, recommendation_service
from app.application.ratings_import import REQUESTS_PER_HOUR
from app.application.recommendation_service import RecommendationService
from app.core.concurrency import get_ratings_import_gate
from app.core.config import get_settings
from app.infrastructure.db.models.catalog import Title
from app.infrastructure.db.models.interaction import InteractionEvent, UserTitleState
from app.infrastructure.db.models.taste import TasteProfile
from app.main import app
from app.recommendation.explanations import EXPLAIN_MEMORY_KEY
from tests.integration.conftest import seed_catalog

pytestmark = pytest.mark.integration


async def _signed_in(client: AsyncClient, api: str) -> dict[str, str]:
    res = await client.post(
        f"{api}/auth/register",
        json={"email": f"lb-{uuid4().hex[:8]}@example.com", "password": "a-long-password-1"},
    )
    assert res.status_code == 201, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def _row(title: Title, rating: float, *, name: str | None = None) -> dict[str, object]:
    assert title.release_date is not None
    return {"name": name or title.name, "year": title.release_date.year, "rating": rating}


async def _import(client: AsyncClient, api: str, headers, rows) -> dict:
    res = await client.post(
        f"{api}/me/ratings/import",
        headers=headers,
        json={"source": "letterboxd", "ratings": rows},
    )
    assert res.status_code == 200, res.text
    return res.json()


async def _undo(client: AsyncClient, api: str, headers) -> int:
    res = await client.delete(f"{api}/me/ratings/import", headers=headers)
    assert res.status_code == 200, res.text
    return res.json()["removed"]


async def _act(client: AsyncClient, api: str, headers, title: Title, event: str) -> None:
    res = await client.post(
        f"{api}/titles/{title.id}/interactions", json={"event_type": event}, headers=headers
    )
    assert res.status_code == 204, res.text


async def _history(client: AsyncClient, api: str, headers) -> list[tuple[str, str, str | None]]:
    res = await client.get(f"{api}/me/history", params={"limit": 100}, headers=headers)
    assert res.status_code == 200, res.text
    return [(i["title"]["name"], i["state"], i["rating"]) for i in res.json()["items"]]


async def _user_id(client: AsyncClient, api: str, headers):
    return (await client.get(f"{api}/me", headers=headers)).json()["id"]


async def _profile(session: AsyncSession, user_id) -> TasteProfile:
    profile = await session.get(TasteProfile, user_id, populate_existing=True)
    assert profile is not None
    return profile


async def test_import_rates_the_films_it_finds_and_names_the_rest(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str
) -> None:
    titles = await seed_catalog(db_session, count=8)
    titles[1].name = "Amélie"
    await db_session.commit()
    headers = await _signed_in(client, api_prefix)

    body = await _import(
        client,
        api_prefix,
        headers,
        [
            _row(titles[0], 1.0),
            _row(titles[1], 5, name="AMELIE"),
            {"name": titles[2].name, "year": None, "rating": 3.0},
            {"name": "Not In The Catalog", "year": 2001, "rating": 4.0},
        ],
    )

    assert body == {
        "added": 3,
        "already_rated": 0,
        "not_found": [{"name": "Not In The Catalog", "year": 2001}],
    }
    # Newest first, in the order of the file.
    assert await _history(client, api_prefix, headers) == [
        (titles[2].name, "rated", "mid"),
        ("Amélie", "like", "rate_4"),
        (titles[0].name, "dislike", "rate_1"),
    ]
    taste = (await client.get(f"{api_prefix}/me/taste", headers=headers)).json()
    assert taste["ready"] and taste["anchor_count"] == 1
    status = (await client.get(f"{api_prefix}/me/ratings/import", headers=headers)).json()
    assert status["count"] == 3 and status["imported_at"]
    stored = (
        await db_session.execute(select(InteractionEvent.source, InteractionEvent.weight))
    ).all()
    assert {source for source, _weight in stored} == {"letterboxd"}


async def test_the_same_file_twice_adds_nothing_and_a_cleared_rating_stays_cleared(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str
) -> None:
    titles = await seed_catalog(db_session, count=8)
    headers = await _signed_in(client, api_prefix)
    rows = [_row(t, 4.5) for t in titles[:3]]

    assert (await _import(client, api_prefix, headers, rows))["added"] == 3
    again = await _import(client, api_prefix, headers, rows)
    assert (again["added"], again["already_rated"]) == (0, 3)

    await _act(client, api_prefix, headers, titles[0], "clear")
    third = await _import(client, api_prefix, headers, rows)
    assert (third["added"], third["already_rated"]) == (0, 3)
    assert titles[0].name not in [
        name for name, _s, _r in await _history(client, api_prefix, headers)
    ]


async def test_what_was_judged_here_is_kept_and_undo_restores_the_taste(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str
) -> None:
    titles = await seed_catalog(db_session, count=12)
    headers = await _signed_in(client, api_prefix)
    loved, refused, saved, skipped = titles[0], titles[1], titles[2], titles[3]
    await _act(client, api_prefix, headers, loved, "rate_4")
    await _act(client, api_prefix, headers, refused, "not_interested")
    await _act(client, api_prefix, headers, saved, "watchlist")
    await _act(client, api_prefix, headers, skipped, "haven't_seen")
    user_id = await _user_id(client, api_prefix, headers)
    before = await _profile(db_session, user_id)
    features, vector = dict(before.features), list(before.vector)
    history = await _history(client, api_prefix, headers)

    body = await _import(client, api_prefix, headers, [_row(t, 1.0) for t in titles[:6]])

    assert (body["added"], body["already_rated"]) == (4, 2)
    states = {
        name: (state, rating) for name, state, rating in await _history(client, api_prefix, headers)
    }
    assert states[loved.name] == ("like", "rate_4")
    assert states[refused.name] == ("not_interested", None)
    assert states[saved.name] == ("dislike", "rate_1")

    assert await _undo(client, api_prefix, headers) == 4

    assert await _history(client, api_prefix, headers) == history
    watchlist = (await client.get(f"{api_prefix}/watchlist", headers=headers)).json()
    assert [t["id"] for t in watchlist] == [str(saved.id)]
    after = await _profile(db_session, user_id)
    assert list(after.vector) == pytest.approx(vector, abs=1e-4)
    assert after.features.keys() == features.keys()
    for key, value in features.items():
        if isinstance(value, float):
            assert after.features[key] == pytest.approx(value, abs=1e-3), key
    anchors = after.features[EXPLAIN_MEMORY_KEY]["anchors"]
    assert [a["title_id"] for a in anchors] == [str(loved.id)]
    rows = (await db_session.execute(select(UserTitleState.title_id))).scalars().all()
    assert set(rows) == {loved.id, refused.id, saved.id, skipped.id}
    # Twice is safe.
    assert await _undo(client, api_prefix, headers) == 0


async def test_undo_keeps_a_rating_made_after_the_import(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str
) -> None:
    titles = await seed_catalog(db_session, count=8)
    headers = await _signed_in(client, api_prefix)
    await _import(client, api_prefix, headers, [_row(titles[0], 5), _row(titles[1], 5)])
    await _act(client, api_prefix, headers, titles[0], "rate_1")

    assert await _undo(client, api_prefix, headers) == 2

    assert await _history(client, api_prefix, headers) == [(titles[0].name, "dislike", "rate_1")]


async def test_onboarding_an_import_completed_is_taken_back_with_it(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str
) -> None:
    titles = await seed_catalog(db_session, count=12)
    headers = await _signed_in(client, api_prefix)

    async def onboarded() -> bool:
        me = (await client.get(f"{api_prefix}/me", headers=headers)).json()
        return me["onboarding_completed_at"] is not None

    await _import(client, api_prefix, headers, [_row(t, 4.0) for t in titles[:6]])
    assert await onboarded()
    await _undo(client, api_prefix, headers)
    assert not await onboarded()

    # Earned with ratings made here: an import and its undo change nothing.
    for title in titles[:6]:
        await _act(client, api_prefix, headers, title, "rate_3")
    assert await onboarded()
    await _import(client, api_prefix, headers, [_row(t, 4.0) for t in titles[6:]])
    await _undo(client, api_prefix, headers)
    assert await onboarded()


async def test_picks_after_an_import_name_several_of_its_films(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str
) -> None:
    titles = await seed_catalog(db_session, count=60)
    headers = await _signed_in(client, api_prefix)
    loved = titles[:12]

    await _import(client, api_prefix, headers, [_row(t, 5) for t in loved])
    slate = (
        await client.get(f"{api_prefix}/recommendations/for-you?limit=20", headers=headers)
    ).json()

    messages = " ".join(r["message"] for item in slate["items"] for r in item["reasons"])
    assert len([t for t in loved if t.name in messages]) >= 3
    assert {item["title"]["id"] for item in slate["items"]}.isdisjoint(str(t.id) for t in loved)


async def test_an_import_of_one_account_touches_no_other(
    client: AsyncClient, db_session: AsyncSession, api_prefix: str
) -> None:
    titles = await seed_catalog(db_session, count=8)
    alice = await _signed_in(client, api_prefix)
    bob = await _signed_in(client, api_prefix)
    await _import(client, api_prefix, alice, [_row(titles[0], 5)])

    assert await _history(client, api_prefix, bob) == []
    status = (await client.get(f"{api_prefix}/me/ratings/import", headers=bob)).json()
    assert status == {"count": 0, "imported_at": None}
    assert await _undo(client, api_prefix, bob) == 0
    assert len(await _history(client, api_prefix, alice)) == 1


@pytest.mark.parametrize(
    "body",
    [
        {"source": "letterboxd", "ratings": []},
        {"source": "letterboxd", "ratings": [{"name": "A", "year": 2000, "rating": 5}] * 2001},
        {"source": "letterboxd", "ratings": [{"name": "A", "year": 2000, "rating": 5.5}]},
        {"source": "letterboxd", "ratings": [{"name": "A", "year": 2000, "rating": 0}]},
        {"source": "letterboxd", "ratings": [{"name": "A", "year": 2000, "rating": 4.2}]},
        {"source": "letterboxd", "ratings": [{"name": "", "year": 2000, "rating": 4}]},
        {"source": "imdb", "ratings": [{"name": "A", "year": 2000, "rating": 4}]},
        {"source": "letterboxd", "ratings": [{"name": "A", "rating": 4, "date": "2020-01-01"}]},
    ],
    ids=["empty", "too-many", "over", "zero", "quarter", "no-name", "source", "extra-field"],
)
async def test_bad_files_are_refused(
    client: AsyncClient, integration_ready: None, api_prefix: str, body: dict
) -> None:
    headers = await _signed_in(client, api_prefix)

    res = await client.post(f"{api_prefix}/me/ratings/import", headers=headers, json=body)

    assert res.status_code == 422, res.text


async def test_the_largest_file_fits_the_body_limit(
    client: AsyncClient, integration_ready: None, api_prefix: str
) -> None:
    headers = await _signed_in(client, api_prefix)
    rows = [
        {"name": f"A Fairly Long Film Title Number {i:05d}", "year": 2000, "rating": 4.5}
        for i in range(2000)
    ]

    body = await _import(client, api_prefix, headers, rows)

    assert body["added"] == 0 and len(body["not_found"]) == 2000


async def test_an_account_is_required(
    client: AsyncClient, integration_ready: None, api_prefix: str
) -> None:
    url = f"{api_prefix}/me/ratings/import"
    body = {"source": "letterboxd", "ratings": [{"name": "A", "year": 2000, "rating": 4}]}

    assert (await client.get(url)).status_code == 401
    assert (await client.delete(url)).status_code == 401
    assert (await client.post(url, json=body)).status_code == 401


async def test_an_unconfirmed_account_cannot_import_but_can_undo(
    client: AsyncClient, integration_ready: None, api_prefix: str
) -> None:
    headers = await _signed_in(client, api_prefix)
    settings = get_settings().model_copy(update={"require_email_verification": True})
    app.dependency_overrides[get_settings_dep] = lambda: settings
    try:
        res = await client.post(
            f"{api_prefix}/me/ratings/import",
            headers=headers,
            json={"source": "letterboxd", "ratings": [{"name": "A", "year": 2000, "rating": 4}]},
        )
        assert res.status_code == 403 and res.json()["code"] == "email_not_verified"
        assert await _undo(client, api_prefix, headers) == 0
    finally:
        app.dependency_overrides.pop(get_settings_dep, None)


async def test_one_account_can_only_import_so_often(
    client: AsyncClient, integration_ready: None, api_prefix: str
) -> None:
    headers = await _signed_in(client, api_prefix)
    for _ in range(REQUESTS_PER_HOUR):
        await _undo(client, api_prefix, headers)

    res = await client.delete(f"{api_prefix}/me/ratings/import", headers=headers)

    assert res.status_code == 429 and int(res.headers["Retry-After"]) > 0


_ONE_FILM = {"source": "letterboxd", "ratings": [{"name": "A", "year": 2000, "rating": 4}]}


async def test_importing_never_uses_up_the_way_back(
    client: AsyncClient, integration_ready: None, api_prefix: str
) -> None:
    headers = await _signed_in(client, api_prefix)
    for _ in range(REQUESTS_PER_HOUR):
        await _import(client, api_prefix, headers, _ONE_FILM["ratings"])

    res = await client.post(f"{api_prefix}/me/ratings/import", headers=headers, json=_ONE_FILM)

    assert res.status_code == 429
    assert await _undo(client, api_prefix, headers) == 0


async def test_a_second_request_while_one_is_running_is_refused_at_once(
    client: AsyncClient, integration_ready: None, api_prefix: str, db_session: AsyncSession
) -> None:
    headers = await _signed_in(client, api_prefix)
    user_id = await _user_id(client, api_prefix, headers)
    url = f"{api_prefix}/me/ratings/import"
    # Hold the account's lock as a running import would.
    await db_session.execute(
        select(func.pg_advisory_xact_lock(ratings_import._LOCK_NAMESPACE, func.hashtext(user_id)))
    )

    refused = [
        await client.post(url, headers=headers, json=_ONE_FILM),
        await client.delete(url, headers=headers),
    ]
    await db_session.rollback()

    assert [(r.status_code, r.json()["code"]) for r in refused] == [(409, "import_running")] * 2
    assert (await client.post(url, headers=headers, json=_ONE_FILM)).status_code == 200


async def test_an_import_waits_its_turn_and_gives_up_if_it_does_not_come(
    client: AsyncClient,
    integration_ready: None,
    api_prefix: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    headers = await _signed_in(client, api_prefix)
    url = f"{api_prefix}/me/ratings/import"
    monkeypatch.setattr(ratings_import, "GATE_WAIT_SECONDS", 0.0)

    async with get_ratings_import_gate(ratings_import.GATE_LIMIT, 0.0).slot():
        busy = await client.post(url, headers=headers, json=_ONE_FILM)

    assert busy.status_code == 503 and busy.json()["code"] == "import_busy"
    assert (await client.post(url, headers=headers, json=_ONE_FILM)).status_code == 200


async def test_a_body_of_bad_rows_is_answered_briefly(
    client: AsyncClient, integration_ready: None, api_prefix: str
) -> None:
    headers = await _signed_in(client, api_prefix)
    row = {"name": "A", "year": 2000, "rating": 4} | {f"extra{i}": 1 for i in range(200)}

    res = await client.post(
        f"{api_prefix}/me/ratings/import",
        headers=headers,
        json={"source": "letterboxd", "ratings": [row]},
    )

    assert res.status_code == 422 and len(res.json()["errors"]) == 20


@pytest.mark.parametrize("with_vector", [True, False], ids=["taste-nearest", "popular"])
async def test_picks_survive_a_library_that_covers_the_usual_candidates(
    db_session: AsyncSession, monkeypatch: pytest.MonkeyPatch, with_vector: bool
) -> None:
    titles = await seed_catalog(db_session, count=40)
    monkeypatch.setattr(recommendation_service, "_ANN_OVERFETCH_MAX", 0)
    settings = get_settings().model_copy(
        update={"rec_ann_candidates": 10, "rec_popular_candidates": 20, "rec_slate_size": 2}
    )
    service = RecommendationService(db_session, settings)
    vector = list(titles[0].embedding) if with_vector else None
    # Everything popular and everything like it has been rated.
    seen = {t.id for t in titles[:30]}

    pool = await service._load_candidates(user_vector=vector, exclude_ids=seen)

    assert len({t.id for t in pool} - seen) == 10
