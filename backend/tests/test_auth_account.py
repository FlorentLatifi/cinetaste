"""Unit tests for password reset + account delete (mocked session)."""

from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest

from app.api.deps import _issued_before_password_change
from app.application.auth_service import AuthService
from app.core.config import Settings
from app.core.security import hash_password, hash_token, verify_password
from app.domain.exceptions import AppError, ForbiddenError, RateLimitedError
from app.infrastructure.db.models.user import PasswordResetToken, User


def _settings(**kwargs) -> Settings:
    base = dict(
        jwt_secret="unit-test-secret-key-at-least-32-chars!",
        origin_secret="o" * 64,
        database_url="postgresql+asyncpg://u:p@localhost/db",
        redis_url="redis://localhost:6379/0",
        app_env="local",
        app_debug=False,
        public_app_url="http://localhost:5173",
        password_reset_ttl_minutes=60,
    )
    base.update(kwargs)
    return Settings(**base)


def _user(password: str = "old-password-99") -> User:
    return User(
        id=uuid4(),
        email="a@example.com",
        password_hash=hash_password(password),
        display_name="A",
    )


@pytest.mark.asyncio
async def test_request_password_reset_unknown_email() -> None:
    session = AsyncMock()
    session.scalar = AsyncMock(return_value=None)
    session.execute = AsyncMock()
    session.flush = AsyncMock()
    auth = AuthService(session, _settings())
    token = await auth.request_password_reset(email="nobody@example.com")
    assert token is None
    session.add.assert_not_called()


@pytest.mark.asyncio
async def test_request_password_reset_known_email_dev_returns_token() -> None:
    session = AsyncMock()
    user = _user()
    session.scalar = AsyncMock(return_value=user)
    session.execute = AsyncMock()
    session.flush = AsyncMock()
    session.add = MagicMock()
    auth = AuthService(session, _settings(app_env="local"))
    raw = await auth.request_password_reset(email=user.email)
    assert raw is not None
    assert len(raw) >= 20
    session.add.assert_called()
    row = session.add.call_args[0][0]
    assert isinstance(row, PasswordResetToken)
    assert row.token_hash == hash_token(raw)


@pytest.mark.asyncio
async def test_request_password_reset_production_emails_and_hides_token() -> None:
    session = AsyncMock()
    user = _user()
    session.scalar = AsyncMock(return_value=user)
    session.execute = AsyncMock()
    session.flush = AsyncMock()
    session.add = MagicMock()
    email = AsyncMock()
    auth = AuthService(
        session,
        _settings(
            app_env="production",
            jwt_secret="x" * 48,
            cors_origins="https://cinetaste.vercel.app",
            smtp_host="smtp.example.com",
            public_app_url="https://cinetaste.app",
        ),
        email=email,
    )
    raw = await auth.request_password_reset(email=user.email)
    assert raw is None
    email.send.assert_awaited_once()
    assert "https://cinetaste.app/reset-password?token=" in email.send.call_args.kwargs["text_body"]


@pytest.mark.asyncio
@pytest.mark.parametrize("env", ["staging", "production"])
async def test_request_password_reset_without_email_never_leaks_token(env: str) -> None:
    """Staging used to return the reset token in the response to anyone."""
    session = AsyncMock()
    session.scalar = AsyncMock(return_value=_user())
    auth = AuthService(
        session,
        _settings(app_env=env, jwt_secret="x" * 48, cors_origins="https://cinetaste.vercel.app"),
    )
    with pytest.raises(AppError) as exc:
        await auth.request_password_reset(email="a@example.com")
    assert exc.value.status_code == 503
    assert exc.value.code == "email_unavailable"
    # Decided before the lookup: the response can't reveal whether the email exists.
    session.scalar.assert_not_awaited()


@pytest.mark.asyncio
async def test_reset_password_success() -> None:
    session = AsyncMock()
    user = _user("old-password-99")
    raw = "reset-token-value-123456"
    stored = PasswordResetToken(
        id=uuid4(),
        user_id=user.id,
        token_hash=hash_token(raw),
        expires_at=datetime.now(UTC) + timedelta(hours=1),
        used_at=None,
    )

    async def scalar_side_effect(stmt):
        # first call: load token; second could be user get
        return stored

    session.scalar = AsyncMock(side_effect=[stored])
    session.get = AsyncMock(return_value=user)
    session.execute = AsyncMock()
    session.flush = AsyncMock()
    auth = AuthService(session, _settings())
    await auth.reset_password(token=raw, new_password="new-password-99")
    assert verify_password("new-password-99", user.password_hash)
    assert stored.used_at is not None


@pytest.mark.asyncio
async def test_reset_password_expired() -> None:
    session = AsyncMock()
    raw = "expired-token-abcdefgh"
    stored = PasswordResetToken(
        id=uuid4(),
        user_id=uuid4(),
        token_hash=hash_token(raw),
        expires_at=datetime.now(UTC) - timedelta(minutes=1),
        used_at=None,
    )
    session.scalar = AsyncMock(return_value=stored)
    auth = AuthService(session, _settings())
    with pytest.raises(AppError) as exc:
        await auth.reset_password(token=raw, new_password="new-password-99")
    assert exc.value.code == "invalid_reset_token"


@pytest.mark.asyncio
async def test_delete_account_wrong_password() -> None:
    session = AsyncMock()
    user = _user("correct-horse")
    auth = AuthService(session, _settings())
    # 403, not 401: the SPA treats 401 as an expired token and refreshes.
    with pytest.raises(ForbiddenError) as exc:
        await auth.delete_account(user=user, password="wrong")
    assert exc.value.status_code == 403
    assert exc.value.code == "invalid_credentials"


@pytest.mark.asyncio
async def test_delete_account_password_guesses_are_capped(monkeypatch) -> None:
    """A stolen access token must not turn delete into a password oracle."""
    from app.infrastructure.cache import MemoryStore

    fresh = MemoryStore()
    monkeypatch.setattr("app.core.throttle.get_rate_limit_store", lambda: fresh)
    session = AsyncMock()
    user = _user("correct-horse")
    auth = AuthService(session, _settings(rate_limit_account_failures=3))

    for _ in range(3):
        with pytest.raises(ForbiddenError):
            await auth.delete_account(user=user, password="wrong")
    # Out of budget: even the right password waits, so guessing stops paying.
    with pytest.raises(RateLimitedError):
        await auth.delete_account(user=user, password="correct-horse")
    session.delete.assert_not_called()


@pytest.mark.asyncio
async def test_delete_account_success() -> None:
    session = AsyncMock()
    session.execute = AsyncMock()
    session.delete = AsyncMock()
    session.flush = AsyncMock()
    user = _user("correct-horse")
    auth = AuthService(session, _settings())
    await auth.delete_account(user=user, password="correct-horse")
    assert session.delete.await_count == 1 or session.delete.call_count == 1


# ------------------------------------- access tokens expire with the password


def test_token_issued_before_a_password_change_is_rejected() -> None:
    """Refresh tokens are revoked on reset; access tokens are stateless.

    Without this check a stolen access token kept working for the rest of its
    TTL after the victim had already reset the password.
    """
    changed = datetime(2026, 9, 22, 12, 0, 30, tzinfo=UTC)
    before = datetime(2026, 9, 22, 12, 0, 29, tzinfo=UTC)
    after = datetime(2026, 9, 22, 12, 0, 31, tzinfo=UTC)

    assert _issued_before_password_change(before, changed) is True
    assert _issued_before_password_change(after, changed) is False


def test_token_is_kept_when_the_password_never_changed() -> None:
    assert _issued_before_password_change(datetime(2020, 1, 1, tzinfo=UTC), None) is False


def test_naive_change_timestamps_are_treated_as_utc() -> None:
    """Postgres can hand back a naive datetime; comparing it would raise."""
    naive = datetime(2026, 9, 22, 12, 0, 30)
    assert _issued_before_password_change(datetime(2026, 9, 22, 11, 0, tzinfo=UTC), naive) is True


def test_same_second_tokens_survive() -> None:
    """``iat`` is whole seconds.

    A token issued 0.4s *after* the change still carries the truncated second,
    so comparing against sub-second precision would expire a valid session. One
    second late is the cheaper error.
    """
    changed = datetime(2026, 9, 22, 12, 0, 30, 400000, tzinfo=UTC)
    issued = datetime(2026, 9, 22, 12, 0, 30, tzinfo=UTC)
    assert _issued_before_password_change(issued, changed) is False
