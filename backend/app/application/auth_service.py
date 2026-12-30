from __future__ import annotations

import logging
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.core.security import (
    burn_password_check,
    create_access_token,
    generate_refresh_token,
    hash_password_async,
    hash_token,
    verify_password_async,
)
from app.core.throttle import check_password, count_attempt
from app.domain.exceptions import AppError, ConflictError, ForbiddenError, UnauthorizedError
from app.infrastructure.db.models.user import (
    EmailVerificationToken,
    PasswordResetToken,
    PendingRegistration,
    RefreshToken,
    User,
)
from app.infrastructure.email import EmailSender, get_email_sender

logger = logging.getLogger(__name__)


def _email_taken() -> ConflictError:
    return ConflictError("An account with this email already exists", code="email_taken")


class AuthService:
    def __init__(
        self,
        session: AsyncSession,
        settings: Settings,
        email: EmailSender | None = None,
    ) -> None:
        self._session = session
        self._settings = settings
        self._email = email or get_email_sender(settings)

    async def register(
        self, *, email: str, password: str, display_name: str | None = None
    ) -> tuple[User, str, str]:
        normalized = email.strip().lower()
        existing = await self._session.scalar(select(User).where(User.email == normalized))
        if existing:
            raise _email_taken()

        password_hash = await hash_password_async(password)
        # The lookup above cannot see a sign-up for this address that has not
        # committed yet (a double submit). ON CONFLICT settles that without a
        # database error, whose DETAIL line would put the address in the logs.
        user = await self._session.scalar(
            insert(User)
            .values(
                email=normalized,
                password_hash=password_hash,
                display_name=display_name.strip() if display_name else None,
            )
            .on_conflict_do_nothing(index_elements=[User.email])
            .returning(User)
        )
        if user is None:
            raise _email_taken()

        # Best effort: a mail failure must not lose the account the user just
        # created. They can retry from the account page.
        if self._settings.email_configured:
            try:
                await self.request_email_verification(user)
            except Exception:  # noqa: BLE001
                logger.warning("verification_email_failed user_id=%s", user.id, exc_info=True)

        access, refresh, _row_id = await self._issue_tokens(user)
        return user, access, refresh

    # ------------------------------------------------- verify-first sign-up

    async def start_registration(
        self, *, email: str, password: str, display_name: str | None = None
    ) -> str | None:
        """Sign up without creating an account yet; mail a confirmation link.

        Used when REQUIRE_EMAIL_VERIFICATION is on. The account only comes into
        existence in ``confirm_registration``, so an address nobody has proven
        is never taken.

        The answer is the same whether or not the address already has an
        account; its owner gets a "you already have an account" mail instead.
        Returning ``email_taken`` here would let anyone test which addresses
        are registered.

        Returns the raw token only in local/test without SMTP, like the reset
        and verification flows; otherwise None.
        """
        dev_mode = self._settings.is_dev_like and not self._settings.email_configured
        if not self._settings.email_configured and not dev_mode:
            raise AppError(
                "Sign-up needs email, which is not available on this server.",
                status_code=503,
                code="email_unavailable",
            )

        normalized = email.strip().lower()
        # Every request counts: the abuse is mailing an address over and over,
        # which looks like success from here.
        await count_attempt(normalized, scope="signup", settings=self._settings)

        now = datetime.now(UTC)
        # Housekeeping on the write path keeps the table small without a job.
        await self._session.execute(
            delete(PendingRegistration).where(PendingRegistration.expires_at < now)
        )

        existing = await self._session.scalar(select(User).where(User.email == normalized))
        if existing is not None:
            if not dev_mode:
                await self._send_best_effort(
                    to=normalized,
                    subject="You already have a CineTaste account",
                    body=(
                        "Hi,\n\n"
                        "Someone tried to create a CineTaste account with this address, "
                        "but you already have one.\n\n"
                        f"Sign in: {self._settings.public_app_url.rstrip('/')}/login\n"
                        "Forgot your password? Reset it here: "
                        f"{self._settings.public_app_url.rstrip('/')}/forgot-password\n\n"
                        "If this wasn't you, you can ignore this email.\n"
                    ),
                )
            # Same cost as the real path, so timing doesn't reveal the account.
            await hash_password_async(password)
            return None

        raw = secrets.token_urlsafe(32)
        attempt = {
            "password_hash": await hash_password_async(password),
            "display_name": display_name.strip() if display_name else None,
            "token_hash": hash_token(raw),
            "expires_at": now + timedelta(hours=self._settings.email_verification_ttl_hours),
        }
        # Signing up again replaces the earlier attempt, and its link stops
        # working. One statement, so two sign-ups at once cannot both insert
        # and leave the database to report the address in an error.
        await self._session.execute(
            insert(PendingRegistration)
            .values(email=normalized, **attempt)
            .on_conflict_do_update(index_elements=[PendingRegistration.email], set_=attempt)
        )
        logger.info("registration_pending")

        if dev_mode:
            return raw

        link = f"{self._settings.public_app_url.rstrip('/')}/confirm-registration?token={raw}"
        body = (
            "Hi,\n\n"
            "Confirm this address to finish creating your CineTaste account.\n"
            f"Open this link within {self._settings.email_verification_ttl_hours} hours "
            "and enter the password you chose:\n\n"
            f"{link}\n\n"
            "If you did not sign up, ignore this email — no account will be created.\n"
        )
        try:
            await self._email.send(
                to=normalized, subject="Confirm your email to finish signing up", text_body=body
            )
        except Exception as exc:
            logger.exception("registration_email_failed")
            raise AppError(
                "Could not send the confirmation email. Try again later.",
                status_code=503,
                code="email_unavailable",
            ) from exc
        return None

    async def confirm_registration(self, *, token: str, password: str) -> tuple[User, str, str]:
        """Create the account from a pending sign-up: link opened + password known."""
        still_open = (
            PendingRegistration.token_hash == hash_token(token.strip()),
            PendingRegistration.expires_at >= func.now(),
        )
        invalid = AppError(
            "This link is invalid or has expired. Sign up again to get a new one.",
            status_code=400,
            code="invalid_confirmation_token",
        )
        attempt = (
            await self._session.execute(
                select(PendingRegistration.email, PendingRegistration.password_hash).where(
                    *still_open
                )
            )
        ).one_or_none()
        if attempt is None:
            raise invalid
        # The password check is slow and needs no database. End the transaction now:
        # guesses sent all at once would otherwise hold every pooled connection.
        await self._session.commit()

        # The token alone is not enough: someone signing up as another person
        # gets the link sent to that person, who must not be able to finish an
        # account whose password the impostor chose.
        if not await check_password(
            attempt.email,
            scope="confirm",
            settings=self._settings,
            check=lambda: verify_password_async(password, attempt.password_hash),
        ):
            raise UnauthorizedError(
                "That isn't the password you chose when signing up.",
                code="invalid_credentials",
            )

        # Row lock, and the same conditions again: during the check the link may have
        # been used, replaced by a newer sign-up, or expired. Only one request gets it.
        stored = await self._session.scalar(
            select(PendingRegistration).where(*still_open).with_for_update()
        )
        if stored is None:
            raise invalid

        if await self._session.scalar(select(User.id).where(User.email == stored.email)):
            await self._session.delete(stored)
            raise _email_taken()

        user = User(
            email=stored.email,
            password_hash=stored.password_hash,
            display_name=stored.display_name,
            email_verified_at=datetime.now(UTC),
        )
        self._session.add(user)
        await self._session.delete(stored)
        await self._session.flush()
        logger.info("registration_confirmed user_id=%s", user.id)

        access, refresh, _row_id = await self._issue_tokens(user)
        return user, access, refresh

    async def _send_best_effort(self, *, to: str, subject: str, body: str) -> None:
        try:
            await self._email.send(to=to, subject=subject, text_body=body)
        except Exception:  # noqa: BLE001 — the response must not depend on it
            logger.warning("notice_email_failed", exc_info=True)

    async def login(self, *, email: str, password: str) -> tuple[User, str, str]:
        normalized = email.strip().lower()

        async def matching_user() -> User | None:
            user = await self._session.scalar(select(User).where(User.email == normalized))
            if user is None:
                # Same cost as a real check, so response time doesn't reveal accounts.
                await burn_password_check(password)
                return None
            return user if await verify_password_async(password, user.password_hash) else None

        # Throttle per account as well as per IP: the IP key is only as honest
        # as the proxy chain, and this one also covers attempts spread over
        # many addresses. Counted before the lookup so an exhausted budget
        # answers identically whether or not the account exists.
        user = await check_password(
            normalized, scope="login", settings=self._settings, check=matching_user
        )
        if user is None:
            raise UnauthorizedError("Invalid email or password", code="invalid_credentials")

        # Only failures are counted, so an active user is never locked out.
        access, refresh, _row_id = await self._issue_tokens(user)
        return user, access, refresh

    async def refresh(self, *, refresh_token: str) -> tuple[User, str, str]:
        token_hash = hash_token(refresh_token)
        # Row lock: concurrent refreshes of the same token are serialised, so the
        # second one sees the first one's rotation instead of racing it.
        stored = await self._session.scalar(
            select(RefreshToken).where(RefreshToken.token_hash == token_hash).with_for_update()
        )
        if stored is None:
            raise UnauthorizedError("Invalid refresh token", code="invalid_refresh")

        now = datetime.now(UTC)

        if stored.revoked_at is not None:
            revoked_at = stored.revoked_at
            if revoked_at.tzinfo is None:
                revoked_at = revoked_at.replace(tzinfo=UTC)
            just_rotated = stored.replaced_by_id is not None and (
                now - revoked_at <= timedelta(seconds=self._settings.refresh_reuse_grace_seconds)
            )
            if just_rotated:
                # Two tabs or a double-fired effect refreshed with the same
                # cookie: issue a sibling in the same family rather than
                # treating the user's own browser as an attacker.
                user = await self._session.get(User, stored.user_id)
                if user is None:
                    raise UnauthorizedError("User not found", code="invalid_refresh")
                access, new_refresh, _row_id = await self._issue_tokens(
                    user, family_id=stored.family_id
                )
                return user, access, new_refresh

            # Reuse of a revoked token -> compromise signal: kill the whole family.
            await self._revoke_family(stored.family_id, stored.user_id, now=now)
            logger.warning(
                "refresh_token_reuse family_id=%s user_id=%s",
                stored.family_id,
                stored.user_id,
            )
            raise UnauthorizedError(
                "Session revoked due to refresh token reuse",
                code="refresh_reuse",
            )

        expires = stored.expires_at
        if expires.tzinfo is None:
            expires = expires.replace(tzinfo=UTC)
        if expires < now:
            raise UnauthorizedError("Refresh token expired", code="refresh_expired")

        user = await self._session.get(User, stored.user_id)
        if user is None:
            raise UnauthorizedError("User not found", code="invalid_refresh")

        # Rotate within the same family
        access, new_refresh, new_id = await self._issue_tokens(user, family_id=stored.family_id)
        stored.revoked_at = now
        stored.replaced_by_id = new_id
        return user, access, new_refresh

    async def logout(self, *, refresh_token: str) -> None:
        token_hash = hash_token(refresh_token)
        stored = await self._session.scalar(
            select(RefreshToken).where(RefreshToken.token_hash == token_hash)
        )
        if stored and stored.revoked_at is None:
            stored.revoked_at = datetime.now(UTC)

    async def request_password_reset(self, *, email: str) -> str | None:
        """Create a one-time reset token if the account exists.

        * Email configured -> the link is emailed; nothing is returned.
        * No email, local/test -> the raw token is returned so developers can
          reset without a mail server (the SPA shows a dev link).
        * No email anywhere else -> 503. Pretending the email was sent would
          leave real users stuck, and returning or logging the token would let
          anyone reset any account.

        The configuration check runs before the user lookup, so the response
        never depends on whether the email is registered.
        """
        dev_mode = self._settings.is_dev_like and not self._settings.email_configured
        if not self._settings.email_configured and not dev_mode:
            raise AppError(
                "Password reset by email is not available on this server.",
                status_code=503,
                code="email_unavailable",
            )

        normalized = email.strip().lower()
        # Every request counts here, not just failures: the abuse is mailing a
        # real address repeatedly, which from the server's side looks like
        # success. Count before the lookup so the behaviour is identical for
        # registered and unregistered addresses.
        await count_attempt(normalized, scope="reset", settings=self._settings)

        user = await self._session.scalar(select(User).where(User.email == normalized))
        if user is None:
            return None

        await self._session.execute(
            update(PasswordResetToken)
            .where(
                PasswordResetToken.user_id == user.id,
                PasswordResetToken.used_at.is_(None),
            )
            .values(used_at=datetime.now(UTC))
        )

        raw = secrets.token_urlsafe(32)
        row = PasswordResetToken(
            user_id=user.id,
            token_hash=hash_token(raw),
            expires_at=datetime.now(UTC)
            + timedelta(minutes=self._settings.password_reset_ttl_minutes),
        )
        self._session.add(row)
        await self._session.flush()
        logger.info("password_reset_issued user_id=%s", user.id)

        if dev_mode:
            return raw

        link = f"{self._settings.public_app_url.rstrip('/')}/reset-password?token={raw}"
        body = (
            "Hi,\n\n"
            "We received a request to reset your CineTaste password.\n"
            f"Open this link within {self._settings.password_reset_ttl_minutes} minutes:\n\n"
            f"{link}\n\n"
            "If you did not request this, you can ignore this email.\n"
        )
        try:
            await self._email.send(
                to=user.email, subject="Reset your CineTaste password", text_body=body
            )
        except Exception as exc:
            logger.exception("password_reset_email_failed user_id=%s", user.id)
            raise AppError(
                "Could not send reset email. Try again later.",
                status_code=503,
                code="email_unavailable",
            ) from exc
        return None

    async def reset_password(self, *, token: str, new_password: str) -> None:
        token_hash = hash_token(token.strip())
        # Row lock: a link submitted twice at once (two tabs, a double click)
        # must be spent once. Without it both requests read it as unused and
        # both changed the password.
        stored = await self._session.scalar(
            select(PasswordResetToken)
            .where(PasswordResetToken.token_hash == token_hash)
            .with_for_update()
        )
        if stored is None or stored.used_at is not None:
            raise AppError(
                "Invalid or expired reset link", status_code=400, code="invalid_reset_token"
            )

        now = datetime.now(UTC)
        expires = stored.expires_at
        if expires.tzinfo is None:
            expires = expires.replace(tzinfo=UTC)
        if expires < now:
            raise AppError(
                "Invalid or expired reset link", status_code=400, code="invalid_reset_token"
            )

        user = await self._session.get(User, stored.user_id)
        if user is None:
            raise AppError(
                "Invalid or expired reset link", status_code=400, code="invalid_reset_token"
            )

        user.password_hash = await hash_password_async(new_password)
        # The link was opened from this inbox, which is exactly what email
        # verification proves. It also settles squatting: if someone else
        # registered this address, its owner resets the password, takes the
        # account over, and every session the squatter held is revoked below.
        if user.email_verified_at is None:
            user.email_verified_at = now
        # Revoking refresh tokens below only closes the long-lived door.
        # Access tokens are stateless and stay valid for their full TTL, so
        # record the cut-off that api.deps checks them against.
        user.password_changed_at = now
        stored.used_at = now

        await self._session.execute(
            update(RefreshToken)
            .where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None))
            .values(revoked_at=now)
        )
        await self._session.flush()

    # ------------------------------------------------------- email verification

    async def request_email_verification(self, user: User) -> str | None:
        """Issue a fresh verification link for this account.

        Mirrors the reset flow: with SMTP the link is mailed and nothing is
        returned; without it, local and test runs get the raw token back so the
        flow is exercisable, and anywhere else it is a 503 rather than a token
        handed to whoever asked.

        Any earlier unused token is retired first — a verification link the user
        already replaced should stop working.
        """
        if user.email_verified_at is not None:
            raise ConflictError("This email is already verified", code="already_verified")

        dev_mode = self._settings.is_dev_like and not self._settings.email_configured
        if not self._settings.email_configured and not dev_mode:
            raise AppError(
                "Email verification is not available on this server.",
                status_code=503,
                code="email_unavailable",
            )

        await count_attempt(user.email, scope="verify", settings=self._settings)

        await self._session.execute(
            update(EmailVerificationToken)
            .where(
                EmailVerificationToken.user_id == user.id,
                EmailVerificationToken.used_at.is_(None),
            )
            .values(used_at=datetime.now(UTC))
        )

        raw = secrets.token_urlsafe(32)
        self._session.add(
            EmailVerificationToken(
                user_id=user.id,
                token_hash=hash_token(raw),
                expires_at=datetime.now(UTC)
                + timedelta(hours=self._settings.email_verification_ttl_hours),
            )
        )
        await self._session.flush()
        logger.info("email_verification_issued user_id=%s", user.id)

        if dev_mode:
            return raw

        link = f"{self._settings.public_app_url.rstrip('/')}/verify-email?token={raw}"
        body = (
            "Hi,\n\n"
            "Confirm this address to finish setting up your CineTaste account.\n"
            f"Open this link within {self._settings.email_verification_ttl_hours} hours:\n\n"
            f"{link}\n\n"
            "If you did not create an account, you can ignore this email.\n"
        )
        try:
            await self._email.send(
                to=user.email, subject="Confirm your CineTaste email", text_body=body
            )
        except Exception as exc:
            logger.exception("email_verification_send_failed user_id=%s", user.id)
            raise AppError(
                "Could not send the verification email. Try again later.",
                status_code=503,
                code="email_unavailable",
            ) from exc
        return None

    async def verify_email(self, *, token: str) -> User:
        """Consume a verification token.

        Every failure answers identically: a caller guessing tokens must not
        learn whether one existed, had been used, or had merely expired.
        """
        stored = await self._session.scalar(
            select(EmailVerificationToken)
            .where(EmailVerificationToken.token_hash == hash_token(token.strip()))
            .with_for_update()  # one-time, even under concurrent clicks
        )
        invalid = AppError(
            "Invalid or expired verification link",
            status_code=400,
            code="invalid_verification_token",
        )
        if stored is None or stored.used_at is not None:
            raise invalid

        now = datetime.now(UTC)
        expires = stored.expires_at
        if expires.tzinfo is None:
            expires = expires.replace(tzinfo=UTC)
        if expires < now:
            raise invalid

        user = await self._session.get(User, stored.user_id)
        if user is None:
            raise invalid

        stored.used_at = now
        # Re-verifying is a no-op rather than an error: clicking the link twice
        # is something people do.
        if user.email_verified_at is None:
            user.email_verified_at = now
        await self._session.flush()
        logger.info("email_verified user_id=%s", user.id)
        return user

    async def delete_account(self, *, user: User, password: str) -> None:
        """Permanently delete the user and cascaded data (taste, interactions, tokens).

        A wrong password is a 403, not a 401. The caller is already
        authenticated, and the SPA reads every 401 as "access token expired":
        it refreshed the session and resent the request, so each wrong
        password was checked twice and rotated the refresh token, and a
        failed refresh signed the person out for mistyping.

        Guesses are throttled per account: anyone holding a stolen access
        token could otherwise use this endpoint to brute-force the password.
        """
        identity = str(user.id)
        if not await check_password(
            identity,
            scope="delete",
            settings=self._settings,
            check=lambda: verify_password_async(password, user.password_hash),
        ):
            raise ForbiddenError("Password is incorrect", code="invalid_credentials")

        await self._session.execute(delete(RefreshToken).where(RefreshToken.user_id == user.id))
        await self._session.execute(
            delete(PasswordResetToken).where(PasswordResetToken.user_id == user.id)
        )
        await self._session.execute(
            delete(EmailVerificationToken).where(EmailVerificationToken.user_id == user.id)
        )
        await self._session.delete(user)
        await self._session.flush()
        logger.info("account_deleted user_id=%s", user.id)

    async def get_user(self, user_id: UUID) -> User | None:
        return await self._session.get(User, user_id)

    async def _revoke_family(self, family_id: UUID, user_id: UUID, *, now: datetime) -> None:
        await self._session.execute(
            update(RefreshToken)
            .where(
                RefreshToken.family_id == family_id,
                RefreshToken.user_id == user_id,
                RefreshToken.revoked_at.is_(None),
            )
            .values(revoked_at=now)
        )
        await self._session.flush()

    async def _issue_tokens(
        self,
        user: User,
        *,
        family_id: UUID | None = None,
    ) -> tuple[str, str, UUID]:
        access = create_access_token(user_id=user.id, settings=self._settings)
        raw_refresh = generate_refresh_token()
        row = RefreshToken(
            id=uuid4(),
            user_id=user.id,
            family_id=family_id or uuid4(),
            token_hash=hash_token(raw_refresh),
            expires_at=datetime.now(UTC) + timedelta(days=self._settings.jwt_refresh_ttl_days),
        )
        self._session.add(row)
        await self._session.flush()
        return access, raw_refresh, row.id
