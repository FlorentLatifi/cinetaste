"""Sentry switched on for real, with a transport that keeps events in memory.

The other observability tests run with no DSN, so they never touch the SDK:
an SDK upgrade that broke ``init`` or ``capture_exception`` would pass them
all. These tests catch that, and they pin what an event may carry: no request
body (a login body holds the password), no cookies, no user, no client IP.
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest
import sentry_sdk
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
from sentry_sdk.envelope import Envelope
from sentry_sdk.transport import Transport

from app.core import observability
from app.core.config import Settings
from app.core.observability import capture_exception, init_observability, sentry_enabled

FAKE_DSN = "https://public@sentry.example.com/1"

# Kept up here, far from the failing route: Sentry attaches a few lines of
# source around each frame, and a literal next to the ``raise`` would show up
# in the event through that, not through the request.
EMAIL = "person@example.com"
PASSWORD = "hunter2-secret"
BEARER = "abc.def.ghi"
REFRESH_COOKIE = "refresh-token-value"
CLIENT_IP = "203.0.113.7"


class MemoryTransport(Transport):
    def __init__(self, options: dict[str, Any] | None = None) -> None:
        super().__init__(options)
        self.events: list[dict[str, Any]] = []
        # Traces and everything else too, as (type, payload).
        self.items: list[tuple[str | None, Any]] = []

    def capture_envelope(self, envelope: Envelope) -> None:
        for item in envelope.items:
            payload = item.payload.json
            self.items.append((item.type, item.payload.bytes if payload is None else payload))
            if item.type == "event":
                self.events.append(payload)


def _settings() -> Settings:
    return Settings(
        jwt_secret="unit-test-secret-key-at-least-32-chars!",
        database_url="postgresql+asyncpg://u:p@localhost/db",
        redis_url="redis://localhost:6379/0",
        sentry_dsn=FAKE_DSN,
        sentry_traces_sample_rate=0.0,
    )


@pytest.fixture
def transport(monkeypatch: pytest.MonkeyPatch) -> Iterator[MemoryTransport]:
    memory = MemoryTransport()
    real_init = sentry_sdk.init

    def init_with_memory_transport(*args: Any, **kwargs: Any) -> Any:
        return real_init(*args, transport=memory, **kwargs)

    monkeypatch.setattr(sentry_sdk, "init", init_with_memory_transport)
    init_observability(_settings())
    yield memory
    sentry_sdk.get_client().close()
    sentry_sdk.init()  # an inactive client again, for the tests that follow
    monkeypatch.setattr(observability, "_sentry_enabled", False)


def _flush() -> None:
    sentry_sdk.get_client().flush(timeout=2)


def test_init_with_a_dsn_turns_sentry_on(transport: MemoryTransport) -> None:
    assert sentry_enabled() is True
    assert sentry_sdk.get_client().is_active()


def test_capture_exception_sends_the_error_with_its_context(transport: MemoryTransport) -> None:
    try:
        raise RuntimeError("boom")
    except RuntimeError as exc:
        capture_exception(exc, request_id="req-1")
    _flush()

    assert len(transport.events) == 1
    event = transport.events[0]
    assert event["exception"]["values"][0]["value"] == "boom"
    assert event["extra"]["request_id"] == "req-1"


def test_a_failing_request_reaches_sentry_without_personal_data(
    transport: MemoryTransport,
) -> None:
    app = FastAPI()

    @app.post("/login")
    async def login(request: Request) -> None:
        await request.json()
        raise RuntimeError("login exploded")

    with TestClient(app, raise_server_exceptions=False) as client:
        client.post(
            "/login",
            json={"email": EMAIL, "password": PASSWORD},
            headers={
                "Authorization": f"Bearer {BEARER}",
                "Cookie": f"ct_refresh={REFRESH_COOKIE}",
                "X-Forwarded-For": CLIENT_IP,
                "User-Agent": "pytest-agent",
            },
        )
    _flush()

    assert len(transport.events) == 1
    event = transport.events[0]
    flat = repr(event)
    for secret in (PASSWORD, EMAIL, BEARER, REFRESH_COOKIE, CLIENT_IP):
        assert secret not in flat, f"{secret!r} leaked into the Sentry event"
    request = event.get("request", {})
    assert "data" not in request
    assert not request.get("cookies")
    assert "user" not in event or not event["user"].get("ip_address")
    # The header kept on purpose, so the filter is not simply dropping everything.
    assert request["headers"].get("user-agent") == "pytest-agent"
