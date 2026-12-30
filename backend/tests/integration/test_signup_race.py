"""Sign-ups with one new address that arrive at the same moment (a double submit).

Each request looks the address up before any of them has written it. The losers
used to fail on the unique index: a 500, and Postgres's own
``DETAIL: Key (email)=(…) already exists.`` line in the log and in Sentry.
"""

from __future__ import annotations

import asyncio
import logging
import traceback
from collections.abc import Iterator

import pytest
import sentry_sdk
from httpx import AsyncClient, Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_settings_dep
from app.application import auth_service
from app.core.config import get_settings
from app.infrastructure.db.models.user import PendingRegistration, User
from app.infrastructure.db.session import engine
from app.main import app
from tests import test_sentry_enabled
from tests.test_sentry_enabled import MemoryTransport

pytestmark = pytest.mark.integration

# Sentry switched on for one test, keeping its events in memory.
sentry_transport = test_sentry_enabled.transport

EMAIL = "double.submit@example.com"
PASSWORD = "a-long-enough-password-1"
SIMULTANEOUS = 6


@pytest.fixture
def all_look_before_any_writes(monkeypatch: pytest.MonkeyPatch) -> None:
    """Hold each sign-up after its lookup until the others have done theirs too."""
    real_hash = auth_service.hash_password_async
    everyone_arrived = asyncio.Event()
    arrived = 0

    async def hash_together(password: str) -> str:
        nonlocal arrived
        arrived += 1
        if arrived == SIMULTANEOUS:
            everyone_arrived.set()
        async with asyncio.timeout(10):
            await everyone_arrived.wait()
        return await real_hash(password)

    monkeypatch.setattr(auth_service, "hash_password_async", hash_together)


@pytest.fixture
def verification_required() -> Iterator[None]:
    settings = get_settings().model_copy(update={"require_email_verification": True})
    app.dependency_overrides[get_settings_dep] = lambda: settings
    try:
        yield
    finally:
        app.dependency_overrides.pop(get_settings_dep, None)


async def _register(client: AsyncClient, api: str) -> Response:
    return await client.post(f"{api}/auth/register", json={"email": EMAIL, "password": PASSWORD})


async def _register_at_once(client: AsyncClient, api: str) -> list[Response | BaseException]:
    return await asyncio.gather(
        *(_register(client, api) for _ in range(SIMULTANEOUS)), return_exceptions=True
    )


def _assert_address_not_recorded(
    results: list[Response | BaseException], log: str, sentry: MemoryTransport
) -> None:
    # An error that escapes the app is what the server writes to its log.
    escaped = "".join(
        "".join(traceback.format_exception(r)) for r in results if isinstance(r, BaseException)
    )
    sentry_sdk.get_client().flush(timeout=2)
    assert EMAIL not in log + escaped
    assert EMAIL not in repr(sentry.events)
    assert escaped == ""


async def _count(session: AsyncSession, model: type[User] | type[PendingRegistration]) -> int:
    return int(await session.scalar(select(func.count()).select_from(model)) or 0)


def _answer(response: Response) -> tuple[int, dict]:
    body = response.json()
    body.pop("request_id", None)
    return response.status_code, body


async def test_simultaneous_sign_ups_make_one_account_and_the_rest_hear_it_is_taken(
    client: AsyncClient,
    db_session: AsyncSession,
    api_prefix: str,
    all_look_before_any_writes: None,
    sentry_transport: MemoryTransport,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.INFO)

    results = await _register_at_once(client, api_prefix)

    _assert_address_not_recorded(results, caplog.text, sentry_transport)
    assert sorted(r.status_code for r in results) == [201] + [409] * (SIMULTANEOUS - 1)
    later = _answer(await _register(client, api_prefix))
    assert later[1]["code"] == "email_taken"
    assert [_answer(r) for r in results if r.status_code != 201] == [later] * (SIMULTANEOUS - 1)
    assert await _count(db_session, User) == 1


async def test_simultaneous_verify_first_sign_ups_all_get_the_same_answer(
    client: AsyncClient,
    db_session: AsyncSession,
    api_prefix: str,
    verification_required: None,
    all_look_before_any_writes: None,
    sentry_transport: MemoryTransport,
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.INFO)

    results = await _register_at_once(client, api_prefix)

    _assert_address_not_recorded(results, caplog.text, sentry_transport)
    assert [r.status_code for r in results] == [202] * SIMULTANEOUS
    assert {(r.json()["status"], r.json()["email"]) for r in results} == {
        ("confirmation_sent", EMAIL)
    }
    assert await _count(db_session, User) == 0
    assert await _count(db_session, PendingRegistration) == 1

    # As after any repeated sign-up, only the latest link works.
    confirmations = [
        await client.post(
            f"{api_prefix}/auth/confirm-registration",
            json={"token": r.json()["dev_confirmation_token"], "password": PASSWORD},
        )
        for r in results
    ]
    assert sorted(c.status_code for c in confirmations) == [201] + [400] * (SIMULTANEOUS - 1)


async def _confirm(client: AsyncClient, api: str, token: str) -> Response:
    return await client.post(
        f"{api}/auth/confirm-registration", json={"token": token, "password": PASSWORD}
    )


async def test_simultaneous_correct_confirmations_make_one_account(
    client: AsyncClient,
    db_session: AsyncSession,
    api_prefix: str,
    verification_required: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    token = (await _register(client, api_prefix)).json()["dev_confirmation_token"]
    real_verify = auth_service.verify_password_async
    everyone_checking = asyncio.Event()
    connections_held: list[int] = []

    async def verify_together(password: str, password_hash: str) -> bool:
        connections_held.append(engine.pool.checkedout())
        if len(connections_held) == SIMULTANEOUS:
            everyone_checking.set()
        # Never reached by all of them if one holds the row while it checks.
        async with asyncio.timeout(10):
            await everyone_checking.wait()
        return await real_verify(password, password_hash)

    monkeypatch.setattr(auth_service, "verify_password_async", verify_together)

    results = await asyncio.gather(
        *(_confirm(client, api_prefix, token) for _ in range(SIMULTANEOUS))
    )

    assert sorted(r.status_code for r in results) == [201] + [400] * (SIMULTANEOUS - 1)
    assert {r.json()["code"] for r in results if r.status_code == 400} == {
        "invalid_confirmation_token"
    }
    assert await _count(db_session, User) == 1
    assert await _count(db_session, PendingRegistration) == 0
    # By the last check, every request had given its connection back.
    assert connections_held[-1] == 0


async def test_a_link_replaced_during_the_password_check_creates_nothing(
    client: AsyncClient,
    db_session: AsyncSession,
    api_prefix: str,
    verification_required: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    old = (await _register(client, api_prefix)).json()["dev_confirmation_token"]
    real_verify = auth_service.verify_password_async
    newer: list[str] = []

    async def sign_up_again_meanwhile(password: str, password_hash: str) -> bool:
        if not newer:
            # Would wait forever if the row were locked during the check.
            async with asyncio.timeout(10):
                again = await _register(client, api_prefix)
            newer.append(again.json()["dev_confirmation_token"])
        return await real_verify(password, password_hash)

    monkeypatch.setattr(auth_service, "verify_password_async", sign_up_again_meanwhile)

    late = await _confirm(client, api_prefix, old)

    assert late.status_code == 400
    assert late.json()["code"] == "invalid_confirmation_token"
    assert await _count(db_session, User) == 0
    assert (await _confirm(client, api_prefix, newer[0])).status_code == 201
