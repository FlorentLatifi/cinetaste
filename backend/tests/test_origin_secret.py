"""Requests that reached the API without going through Vercel."""

import logging

import pytest
from fastapi.testclient import TestClient

import app.main as main
from app.core.config import Settings, get_settings

SECRET = "s" * 32
NEXT_SECRET = "n" * 32


def _client(monkeypatch: pytest.MonkeyPatch, origin_secret: str) -> TestClient:
    """The real app, so the order of its middleware is part of the test."""
    settings = Settings(**{**get_settings().model_dump(), "origin_secret": origin_secret})
    monkeypatch.setattr(main, "get_settings", lambda: settings)
    # It replaces every handler on the root logger, pytest's included, and then
    # "nothing was logged" would pass no matter what.
    monkeypatch.setattr(main, "configure_logging", lambda **_: None)
    return TestClient(main.create_app())


def _origin_lines(caplog: pytest.LogCaptureFixture) -> list[str]:
    messages = [r.getMessage() for r in caplog.records if r.name == "cinetaste.request"]
    return [m for m in messages if m.startswith("origin_secret=")]


@pytest.mark.parametrize(
    ("headers", "expected"),
    [
        ({}, "missing"),
        ({"X-Origin-Secret": ""}, "wrong"),
        ({"X-Origin-Secret": SECRET[:-1]}, "wrong"),
        # What Vercel sends when the variable is not set there.
        ({"X-Origin-Secret": "$ORIGIN_SECRET"}, "wrong"),
        ({"X-Origin-Secret": "sekret-i-gabuar-ë".encode()}, "wrong"),
    ],
)
def test_a_direct_request_is_refused_and_logged(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    headers: dict[str, str | bytes],
    expected: str,
) -> None:
    client = _client(monkeypatch, SECRET)
    with caplog.at_level(logging.WARNING, logger="cinetaste.request"):
        response = client.get("/api/v1/me", headers={"User-Agent": "curl/8", **headers})

    assert response.status_code == 403
    assert response.json()["code"] == "direct_access_refused"
    assert _origin_lines(caplog) == [
        f"origin_secret={expected} method=GET path=/api/v1/me user_agent='curl/8'"
    ]


def test_a_request_with_the_secret_is_not_logged(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    client = _client(monkeypatch, SECRET)
    with caplog.at_level(logging.WARNING, logger="cinetaste.request"):
        assert client.get("/api/v1/me", headers={"X-Origin-Secret": SECRET}).status_code == 401
    assert _origin_lines(caplog) == []


def test_the_old_and_the_new_value_both_count_during_a_change(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    client = _client(monkeypatch, f"{NEXT_SECRET}, {SECRET}")
    with caplog.at_level(logging.WARNING, logger="cinetaste.request"):
        for value in (SECRET, NEXT_SECRET):
            response = client.get("/api/v1/me", headers={"X-Origin-Secret": value})
            assert response.status_code == 401, "answered by the route itself"
    assert _origin_lines(caplog) == []


def test_the_health_check_needs_no_secret(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    client = _client(monkeypatch, SECRET)
    with caplog.at_level(logging.WARNING, logger="cinetaste.request"):
        assert client.get("/api/v1/health").status_code == 200
    assert _origin_lines(caplog) == []


@pytest.mark.parametrize(
    "path",
    [
        "/",
        "/api/v1/ready",
        "/api/v1/health/",
        "/api/v1/health/../me",
        "/x/api/v1/health",
        "/api/v1/nope",
    ],
)
def test_only_the_exact_health_path_is_open(monkeypatch: pytest.MonkeyPatch, path: str) -> None:
    client = _client(monkeypatch, SECRET)
    assert client.get(path, follow_redirects=False).status_code == 403


def test_a_refused_request_uses_up_no_rate_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    async def fail(*_: object, **__: object) -> None:
        raise AssertionError("the rate limiter was reached")

    client = _client(monkeypatch, SECRET)
    monkeypatch.setattr("app.core.middleware.RateLimitMiddleware.dispatch", fail)
    assert client.post("/api/v1/auth/login", json={}).status_code == 403


def test_nothing_is_checked_when_no_secret_is_set(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    client = _client(monkeypatch, "")
    with caplog.at_level(logging.WARNING, logger="cinetaste.request"):
        assert client.get("/api/v1/me").status_code == 401
    assert _origin_lines(caplog) == []


def test_the_access_log_says_how_long_the_proxy_chain_is_but_not_who_is_in_it(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    client = _client(monkeypatch, "")
    with caplog.at_level(logging.INFO, logger="cinetaste.request"):
        client.get(
            "/api/v1/health",
            headers={
                "X-Forwarded-For": "203.0.113.7, 198.51.100.1, 10.0.0.1",
                "X-Vercel-Forwarded-For": "203.0.113.7",
            },
        )
        client.get("/api/v1/health")
    behind, direct = [
        r.getMessage() for r in caplog.records if "path=/api/v1/health" in r.getMessage()
    ]
    assert behind.endswith(" forwarded=3 vercel_ip=yes")
    assert direct.endswith(" forwarded=0 vercel_ip=no")
    assert "203.0.113.7" not in behind
