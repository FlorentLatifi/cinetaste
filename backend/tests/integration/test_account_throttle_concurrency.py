"""The per-account budget when the attempts arrive all at once.

A guesser does not wait for one answer before sending the next, and sends from
enough addresses to stay under the per-IP limit. Every request here comes from
its own address, so only the per-account counter can refuse it. Runs against
whichever counter store REDIS_URL selects.
"""

from __future__ import annotations

import asyncio
from collections import Counter

import pytest
from httpx import ASGITransport, AsyncClient, Response

from app.core.config import get_settings
from app.infrastructure.cache import get_rate_limit_store
from app.main import app

pytestmark = pytest.mark.integration

PASSWORD = "a-long-enough-password-1"
EMAIL = "victim@example.com"
BUDGET = get_settings().rate_limit_account_failures
ATTEMPTS = BUDGET * 3


async def _from_many_addresses(
    method: str, path: str, *, attempts: int = ATTEMPTS, **request
) -> Counter[int]:
    async def send(number: int) -> Response:
        transport = ASGITransport(app=app, client=(f"10.1.0.{number + 1}", 50_000))
        async with AsyncClient(transport=transport, base_url="http://test") as visitor:
            return await visitor.request(method, path, **request)

    responses = await asyncio.gather(*(send(number) for number in range(attempts)))
    return Counter(response.status_code for response in responses)


async def _sign_up(client: AsyncClient, api: str) -> str:
    response = await client.post(
        f"{api}/auth/register", json={"email": EMAIL, "password": PASSWORD}
    )
    assert response.status_code == 201, response.text
    return response.json()["access_token"]


async def test_parallel_wrong_logins_stop_at_the_budget(
    client: AsyncClient, api_prefix: str
) -> None:
    await _sign_up(client, api_prefix)

    statuses = await _from_many_addresses(
        "POST",
        f"{api_prefix}/auth/login",
        json={"email": EMAIL, "password": "not-the-password-99"},
    )

    assert statuses == {401: BUDGET, 429: ATTEMPTS - BUDGET}


async def test_parallel_wrong_passwords_on_delete_stop_at_the_budget(
    client: AsyncClient, api_prefix: str
) -> None:
    access = await _sign_up(client, api_prefix)

    statuses = await _from_many_addresses(
        "DELETE",
        f"{api_prefix}/me",
        json={"password": "not-the-password-99", "confirm": "DELETE"},
        headers={"Authorization": f"Bearer {access}"},
    )

    assert statuses == {403: BUDGET, 429: ATTEMPTS - BUDGET}


async def test_parallel_wrong_confirmations_stop_at_the_budget(
    client: AsyncClient, api_prefix: str
) -> None:
    from app.api.deps import get_settings_dep

    settings = get_settings().model_copy(update={"require_email_verification": True})
    app.dependency_overrides[get_settings_dep] = lambda: settings
    try:
        pending = await client.post(
            f"{api_prefix}/auth/register", json={"email": EMAIL, "password": PASSWORD}
        )
        statuses = await _from_many_addresses(
            "POST",
            f"{api_prefix}/auth/confirm-registration",
            json={
                "token": pending.json()["dev_confirmation_token"],
                "password": "not-the-password-99",
            },
        )
    finally:
        app.dependency_overrides.pop(get_settings_dep, None)

    assert statuses == {401: BUDGET, 429: ATTEMPTS - BUDGET}


async def test_parallel_reset_requests_stop_at_the_budget(
    client: AsyncClient, api_prefix: str
) -> None:
    statuses = await _from_many_addresses(
        "POST", f"{api_prefix}/auth/forgot-password", json={"email": EMAIL}
    )

    assert statuses == {200: BUDGET, 429: ATTEMPTS - BUDGET}


async def test_parallel_sign_ups_with_one_address_stop_at_the_budget(
    client: AsyncClient, api_prefix: str
) -> None:
    from app.api.deps import get_settings_dep

    settings = get_settings().model_copy(update={"require_email_verification": True})
    app.dependency_overrides[get_settings_dep] = lambda: settings
    try:
        statuses = await _from_many_addresses(
            "POST",
            f"{api_prefix}/auth/register",
            json={"email": EMAIL, "password": PASSWORD},
        )
    finally:
        app.dependency_overrides.pop(get_settings_dep, None)

    assert statuses == {202: BUDGET, 429: ATTEMPTS - BUDGET}


async def test_parallel_verification_resends_stop_at_the_budget(
    client: AsyncClient, api_prefix: str
) -> None:
    access = await _sign_up(client, api_prefix)

    statuses = await _from_many_addresses(
        "POST",
        f"{api_prefix}/auth/resend-verification",
        headers={"Authorization": f"Bearer {access}"},
    )

    assert statuses == {200: BUDGET, 429: ATTEMPTS - BUDGET}


async def test_correct_sign_ins_never_use_up_the_budget(
    client: AsyncClient, api_prefix: str
) -> None:
    await _sign_up(client, api_prefix)
    login = f"{api_prefix}/auth/login"
    correct = {"email": EMAIL, "password": PASSWORD}

    for _ in range(3):
        statuses = await _from_many_addresses("POST", login, attempts=BUDGET, json=correct)
        assert statuses == {200: BUDGET}

    # One failure short of the limit, the owner still gets in, again and again.
    for _ in range(BUDGET - 1):
        await client.post(login, json={"email": EMAIL, "password": "not-the-password-99"})
    for _ in range(3):
        assert (await client.post(login, json=correct)).status_code == 200


async def test_releasing_a_counter_that_is_gone_does_not_create_one(
    integration_ready: None,
) -> None:
    store = get_rate_limit_store()

    await store.release("rl:acct:login:expired")

    assert await store.get("rl:acct:login:expired") is None


async def test_releasing_a_hit_keeps_the_others_and_their_expiry(
    integration_ready: None,
) -> None:
    store = get_rate_limit_store()
    await store.hit("rl:acct:login:two", window_seconds=100)
    await store.hit("rl:acct:login:two", window_seconds=100)

    await store.release("rl:acct:login:two")

    hits, seconds_left = await store.hit("rl:acct:login:two", window_seconds=900)
    assert hits == 2
    assert seconds_left <= 100
