"""Per-account throttling for credential endpoints.

Why this exists at all: the IP-keyed middleware limit is only as trustworthy as
the proxy chain, and the API origin stays publicly reachable, so a caller can
forge X-Forwarded-For and pick its own bucket. These tests pin the second
limit, which is keyed by the account under attack instead.
"""

from __future__ import annotations

import pytest

from app.core.config import Settings
from app.core.throttle import _key, check_password, count_attempt
from app.domain.exceptions import AppError, RateLimitedError
from app.infrastructure.cache import MemoryStore


def _settings(**overrides) -> Settings:
    data = {
        "jwt_secret": "unit-test-secret-key-at-least-32-chars!",
        "database_url": "postgresql+asyncpg://u:p@localhost/x",
        "rate_limit_account_failures": 3,
        "rate_limit_account_window_seconds": 900,
    }
    data.update(overrides)
    return Settings(**data)


@pytest.fixture
def store(monkeypatch) -> MemoryStore:
    fresh = MemoryStore()
    monkeypatch.setattr("app.core.throttle.get_rate_limit_store", lambda: fresh)
    return fresh


class _BrokenStore:
    async def hit(self, key: str, *, window_seconds: int):
        raise ConnectionError("counter store is down")


class _CannotHandBack(MemoryStore):
    async def release(self, key: str) -> None:
        raise ConnectionError("counter store is down")


async def _wrong() -> bool:
    return False


async def _right() -> bool:
    return True


async def _fail(email: str, settings: Settings, *, times: int = 3) -> None:
    for _ in range(times):
        await check_password(email, scope="login", settings=settings, check=_wrong)


@pytest.mark.asyncio
async def test_identity_is_allowed_until_the_budget_is_spent(store) -> None:
    settings = _settings()
    await _fail("user@example.com", settings)

    with pytest.raises(RateLimitedError) as exc:
        await check_password("user@example.com", scope="login", settings=settings, check=_right)
    assert exc.value.status_code == 429


@pytest.mark.asyncio
async def test_budget_is_per_identity_and_per_scope(store) -> None:
    settings = _settings()
    await _fail("victim@example.com", settings)

    # A different account is untouched...
    await count_attempt("someone-else@example.com", scope="login", settings=settings)
    # ...and so is password reset for the same account: one abused endpoint must
    # not lock the user out of the other.
    await count_attempt("victim@example.com", scope="reset", settings=settings)

    with pytest.raises(RateLimitedError):
        await count_attempt("victim@example.com", scope="login", settings=settings)


@pytest.mark.asyncio
async def test_identity_is_normalised(store) -> None:
    """Casing and padding must not buy a fresh budget."""
    settings = _settings()
    await _fail("  User@Example.COM ", settings)

    with pytest.raises(RateLimitedError):
        await count_attempt("user@example.com", scope="login", settings=settings)


@pytest.mark.asyncio
async def test_correct_passwords_leave_no_counter_behind(store) -> None:
    settings = _settings()
    for _ in range(10):
        assert await check_password(
            "user@example.com", scope="login", settings=settings, check=_right
        )
    assert await store.get(_key("login", "user@example.com")) is None


@pytest.mark.asyncio
async def test_a_refused_attempt_is_not_counted(store) -> None:
    settings = _settings()
    await _fail("user@example.com", settings)
    with pytest.raises(RateLimitedError):
        await count_attempt("user@example.com", scope="login", settings=settings)
    assert await store.get(_key("login", "user@example.com")) == "3"


@pytest.mark.asyncio
async def test_a_check_that_crashes_is_not_counted(store) -> None:
    """A database error judged no password, so it is nobody's failure."""

    async def crash() -> bool:
        raise RuntimeError("database is down")

    with pytest.raises(RuntimeError):
        await check_password("user@example.com", scope="login", settings=_settings(), check=crash)
    assert await store.get(_key("login", "user@example.com")) is None


def test_key_does_not_contain_the_email() -> None:
    """Counter keys reach Redis and log lines; addresses must not."""
    key = _key("login", "someone@example.com")
    assert "someone" not in key
    assert "example.com" not in key
    assert key.startswith("rl:acct:login:")


@pytest.mark.asyncio
async def test_counting_fails_closed_when_the_store_is_down(monkeypatch) -> None:
    """Unable to count = unable to tell an attacker from a user. Refuse."""
    monkeypatch.setattr("app.core.throttle.get_rate_limit_store", _BrokenStore)
    with pytest.raises(AppError) as exc:
        await count_attempt("user@example.com", scope="login", settings=_settings())
    assert exc.value.status_code == 503
    assert not isinstance(exc.value, RateLimitedError)


@pytest.mark.asyncio
async def test_handing_back_fails_open_when_the_store_is_down(monkeypatch) -> None:
    """The password was right; a counter that cannot be lowered is not a 500."""
    broken = _CannotHandBack()
    monkeypatch.setattr("app.core.throttle.get_rate_limit_store", lambda: broken)
    assert await check_password(
        "user@example.com", scope="login", settings=_settings(), check=_right
    )


@pytest.mark.asyncio
async def test_disabled_rate_limiting_short_circuits(store) -> None:
    settings = _settings(rate_limit_enabled=False)
    await _fail("user@example.com", settings, times=10)
    await count_attempt("user@example.com", scope="login", settings=settings)
    assert await store.get(_key("login", "user@example.com")) is None


@pytest.mark.asyncio
async def test_a_corrupt_counter_does_not_break_login(store) -> None:
    """Only the store writes these keys, but a surprise value must not be a 500."""
    settings = _settings()
    await store.set(_key("login", "user@example.com"), "not-a-number", ttl_seconds=60)
    await count_attempt("user@example.com", scope="login", settings=settings)


@pytest.mark.asyncio
async def test_rate_limited_errors_reach_the_client_with_retry_after() -> None:
    """The 429 is useless to a well-behaved client without Retry-After.

    Covers the wiring in main.py, not just the exception: AppError carries
    headers and the handler has to pass them through.
    """
    from fastapi.testclient import TestClient

    from app.domain.exceptions import AppError
    from app.main import create_app

    app = create_app()

    @app.get("/boom-429")
    async def _boom() -> None:
        raise RateLimitedError(retry_after=900)

    @app.get("/boom-plain")
    async def _plain() -> None:
        raise AppError("nope", status_code=400, code="nope")

    # Deliberately not `with TestClient(app)`: entering the context runs the
    # real lifespan, whose shutdown closes the *global* cache store that the
    # rest of the suite shares. Requests work fine without it.
    client = TestClient(app)

    limited = client.get("/boom-429")
    assert limited.status_code == 429
    assert limited.headers["Retry-After"] == "900"
    assert limited.json()["code"] == "rate_limited"

    plain = client.get("/boom-plain")
    assert plain.status_code == 400
    assert "Retry-After" not in plain.headers
