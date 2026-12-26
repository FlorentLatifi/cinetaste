from __future__ import annotations

from functools import lru_cache
from typing import Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Accepted APP_ENV spellings → canonical environment.
_ENV_ALIASES = {
    "local": "local",
    "dev": "local",
    "development": "local",
    "test": "test",
    "testing": "test",
    "ci": "test",
    "staging": "staging",
    "stage": "staging",
    "prod": "production",
    "production": "production",
}

_WEAK_SECRETS = {
    "local-dev-only-change-me-to-a-long-random-string-32chars",
    "change-me-to-a-long-random-string",
    "ci-test-secret-key-at-least-32-characters-long",
}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "CineTaste"
    # local | test | staging | production (aliases accepted, anything else fails).
    app_env: str = "local"
    app_debug: bool = False
    api_prefix: str = "/api/v1"
    cors_origins: str = "http://localhost:5173"

    jwt_secret: str = Field(min_length=32)
    jwt_access_ttl_minutes: int = 15
    jwt_refresh_ttl_days: int = 30
    # Restricted on purpose: a free-form string would let a deploy select an
    # algorithm the signing key was never meant for.
    jwt_algorithm: Literal["HS256", "HS384", "HS512"] = "HS256"
    # A refresh token presented again within this many seconds of being rotated
    # (two tabs, a double-fired effect) gets a sibling token instead of being
    # treated as theft, which would revoke the whole session family.
    refresh_reuse_grace_seconds: int = Field(default=20, ge=0, le=120)

    database_url: str
    # Connection pool. The ceiling per worker process is
    # db_pool_size + db_max_overflow, so the deploy must satisfy
    #   WEB_CONCURRENCY * (pool_size + max_overflow) < the host's max_connections
    # Render's free Postgres allows ~97; two workers at 5+10 uses 30.
    db_pool_size: int = Field(default=5, ge=1, le=50)
    db_max_overflow: int = Field(default=10, ge=0, le=50)
    # Fail fast instead of queueing: a request that waits 30s for a
    # connection has already lost the user, and holding it there makes the
    # pile-up worse.
    db_pool_timeout_seconds: float = Field(default=5.0, gt=0, le=60)
    # Managed Postgres and poolers drop idle connections without telling the
    # client. pool_pre_ping catches that at the cost of a round trip;
    # recycling first means it rarely has to.
    db_pool_recycle_seconds: int = Field(default=1800, ge=60)
    # Optional. Empty → in-process cache/rate limits (fine for one process).
    redis_url: str = ""

    tmdb_api_key: str = ""
    tmdb_base_url: str = "https://api.themoviedb.org/3"

    # Where-to-watch (TMDb / JustWatch). ISO-3166-1 alpha-2 default region.
    watch_provider_region: str = "US"
    watch_provider_cache_ttl_seconds: int = 43_200  # 12h

    rec_slate_size: int = 20
    rec_cache_ttl_seconds: int = 600
    # 1.0 = pure relevance, lower = more diversity. 0.8 keeps most of the
    # measured accuracy while cutting near-duplicates (docs/EVALUATION.md).
    rec_mmr_lambda: float = 0.8
    # Soft quota of exploration / stretch picks reserved in each For You slate
    rec_exploration_slots: int = 3
    # Candidate generation (pgvector ANN + popularity exploration pool)
    rec_ann_candidates: int = 250
    rec_popular_candidates: int = 120
    rec_use_ann: bool = True
    # Append-only For You impression log (offline eval). Fail-open if write fails.
    rec_log_impressions: bool = True
    # Taste drifts: an interaction loses half its influence after this many days
    # (0 disables decay).
    taste_half_life_days: float = Field(default=365.0, ge=0)
    # Rebuild the taste profile after the response rather than inside the
    # request that recorded the rating. The rebuild re-reads the whole
    # history — 324 ms at two thousand ratings — and nothing the user sees
    # immediately depends on it. Turn off to go back to rebuilding inline,
    # which costs latency but cannot lose a rebuild to a restart.
    taste_recompute_deferred: bool = True

    # Rate limiting
    rate_limit_enabled: bool = True
    rate_limit_requests: int = 120
    rate_limit_window_seconds: int = 60
    rate_limit_auth_requests: int = 20
    rate_limit_auth_window_seconds: int = 60
    # Guest routes are public and one of them ranks a whole slate, so they get
    # their own, lower ceiling. A real guest session is a handful of calls.
    rate_limit_guest_requests: int = 30
    # Search as you type: more calls than the other guest routes, each far cheaper.
    rate_limit_guest_search_requests: int = 60
    # Film pages open to anyone. Higher, because the function that writes a shared
    # link's preview card asks from one address on behalf of everyone who sent one.
    rate_limit_guest_title_requests: int = 120
    # Guest ranking is CPU + DB work that anyone on the internet can trigger, and
    # the IP limit above is only as strong as X-Forwarded-For handling (the origin
    # is directly reachable; see docs/SECURITY.md). This is the backstop that does
    # not depend on who the caller says they are: at most this many slates are
    # ranked at once in one process, so a flood degrades guests (503 + Retry-After)
    # instead of queueing work behind signed-in users' requests.
    # Ranking is CPU-bound in one process, so more slots do not add throughput: measured
    # locally at a 40-user flood, served rate was ~14/s for limits 2, 4 and 8 while served
    # p95 went 0.72 s, 0.94 s, 1.6 s. Tuned on a development box; revisit against hardware
    # like production's (docs/GUEST_PERFORMANCE.md).
    guest_rank_max_concurrent: int = Field(default=2, ge=1, le=64)
    # How long an over-limit request may wait for a slot before it is refused. Long enough
    # for a few real visitors arriving together, short enough that a flood is refused
    # quickly instead of everyone waiting.
    guest_rank_max_wait_seconds: float = Field(default=1.0, ge=0, le=30)
    # Searches without an account that may run at once, and how long one waits for a
    # turn. A two-letter search reads the whole catalog, so a burst the per-IP limit
    # allows would otherwise hold every pooled connection and fail other requests.
    guest_search_max_concurrent: int = Field(default=2, ge=1, le=64)
    guest_search_max_wait_seconds: float = Field(default=1.0, ge=0, le=30)
    # Identical answers (same cards, same order, same limit) get the same slate, so
    # it is stored briefly. 0 turns the cache off.
    guest_slate_cache_ttl_seconds: int = Field(default=300, ge=0, le=3600)
    # The popularity half of the candidate pool is the same for every guest; keep one
    # copy per process instead of re-reading and re-decoding it each time. 0 = off.
    guest_popular_pool_ttl_seconds: float = Field(default=300.0, ge=0, le=3600)
    # Largest request body accepted. The biggest real one, a taste-snapshot
    # import, is a few tens of KB; anything near this is not a client of ours.
    max_request_body_bytes: int = 256 * 1024
    # Per-account throttle for login and password reset. Keyed by the email
    # in the request, not the source IP, so it still holds when the caller
    # controls X-Forwarded-For or spreads attempts across many addresses.
    rate_limit_account_failures: int = 10
    rate_limit_account_window_seconds: int = 900

    # Comma-separated hostnames allowed in production (optional).
    # The service's own hostname does not belong here — see trusted_host_list.
    trusted_hosts: str = ""
    # Injected by Render into every service. Reading it means the deployment
    # does not have to guess the name the platform will assign: a blueprint
    # that finds "cinetaste-api" taken creates "cinetaste-api-mtqp", and a
    # hardcoded list would then reject every request with a 400.
    render_external_hostname: str = ""

    # Shared with Vercel, which adds it to every request it forwards (the route in
    # frontend/vercel.json). It is how the API tells the site's requests from ones
    # sent straight to its own host. Two comma-separated values are accepted while
    # one replaces the other. Empty = not checked (local development, tests);
    # production refuses to start without it, so the check can't vanish silently.
    origin_secret: str = ""

    # Reverse proxies in front of the API that append to X-Forwarded-For
    # (0 = ignore the header). Vercel rewrite → Render: 4, as counted in the live
    # access log. Only the fallback once ORIGIN_SECRET is set: see visitor_ip.
    trusted_proxy_hops: int = Field(default=0, ge=0, le=5)

    # Force Secure cookies even outside production (e.g. https:// local tunnels)
    cookie_secure: bool = False
    # "lax" when the SPA reaches the API on the same site (Vite proxy locally,
    # Vercel rewrite in production). "none" only if the browser calls the API on
    # another site directly — third-party cookies are blocked by Safari.
    cookie_samesite: Literal["lax", "strict", "none"] = "lax"

    # Observability (optional — leave empty to disable)
    sentry_dsn: str = ""
    sentry_traces_sample_rate: float = 0.1
    sentry_release: str = ""

    # Password reset (token TTL). Real email delivery is optional for MVP.
    password_reset_ttl_minutes: int = 60
    # Email verification. Off by default: turning it on without working SMTP
    # would lock every account out, so validate_production_safety refuses
    # that combination rather than letting it reach users.
    email_verification_ttl_hours: int = 48
    require_email_verification: bool = False
    # Public frontend origin used to build reset links in logs (dev/staging).
    public_app_url: str = "http://localhost:5173"

    # Optional SMTP — if smtp_host is empty, password-reset emails are log-only.
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    smtp_use_tls: bool = True
    # Brevo's HTTPS email API. Preferred over SMTP when set: hosts such as
    # Render's free plan block outbound SMTP ports, and HTTPS is never blocked.
    brevo_api_key: str = ""
    # Sender for every provider, e.g. "CineTaste <hello@example.com>". Falls
    # back to SMTP_FROM, then SMTP_USER.
    email_from: str = ""

    @field_validator("app_env", mode="before")
    @classmethod
    def normalize_app_env(cls, value: str) -> str:
        key = str(value).strip().lower()
        if key not in _ENV_ALIASES:
            allowed = ", ".join(sorted(set(_ENV_ALIASES.values())))
            raise ValueError(f"APP_ENV must be one of {allowed} (got {value!r})")
        return _ENV_ALIASES[key]

    @field_validator("cors_origins", mode="before")
    @classmethod
    def strip_cors(cls, value: str) -> str:
        return value.strip() if isinstance(value, str) else value

    @field_validator("database_url", mode="before")
    @classmethod
    def normalize_database_url(cls, value: str) -> str:
        """Hosts often inject postgres:// — SQLAlchemy async needs postgresql+asyncpg://."""
        if not isinstance(value, str):
            return value
        if value.startswith("postgres://"):
            value = value.replace("postgres://", "postgresql+asyncpg://", 1)
        elif value.startswith("postgresql://"):
            value = value.replace("postgresql://", "postgresql+asyncpg://", 1)

        # Providers (Neon, Supabase) hand out libpq options that asyncpg does
        # not accept as keywords: it would fail at connect with a TypeError.
        # sslmode means the same as asyncpg's ssl; channel_binding has no
        # asyncpg equivalent and TLS is still enforced without it.
        base, sep, query = value.partition("?")
        if sep:
            params = [p for p in query.split("&") if p]
            kept: list[str] = []
            for param in params:
                key, _, val = param.partition("=")
                if key == "channel_binding":
                    continue
                if key == "sslmode":
                    param = f"ssl={val}"
                kept.append(param)
            value = f"{base}?{'&'.join(kept)}" if kept else base

        # Managed Postgres (Render/Railway/Neon) usually requires TLS.
        local = any(h in value for h in ("localhost", "127.0.0.1", "@db:", "@db/"))
        if not local and "ssl=" not in value:
            sep = "&" if "?" in value else "?"
            value = f"{value}{sep}ssl=require"
        return value

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def trusted_host_list(self) -> list[str]:
        """Hosts the API will answer for.

        Empty configuration means "any", which is what keeps local development
        and tests simple. Once a list exists it is extended with two things the
        operator should not have to remember: the hostname the platform gave
        this service, and loopback for the container's own health check. Both
        are legitimate ways in, and forgetting either turns every request into
        a 400 that looks nothing like a configuration mistake.
        """
        configured = [h.strip() for h in self.trusted_hosts.split(",") if h.strip()]
        if not configured:
            return ["*"]

        hosts = list(configured)
        for implicit in (self.render_external_hostname.strip(), "localhost", "127.0.0.1"):
            if implicit and implicit not in hosts:
                hosts.append(implicit)
        return hosts

    @property
    def origin_secret_list(self) -> list[str]:
        return [secret.strip() for secret in self.origin_secret.split(",") if secret.strip()]

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def is_dev_like(self) -> bool:
        """Local development and automated tests (dev conveniences allowed)."""
        return self.app_env in {"local", "test"}

    @property
    def email_configured(self) -> bool:
        return bool(self.smtp_host.strip() or self.brevo_api_key.strip())

    @property
    def email_sender(self) -> str:
        return (self.email_from or self.smtp_from or self.smtp_user).strip()

    @model_validator(mode="after")
    def validate_production_safety(self) -> Settings:
        if not self.is_production:
            return self

        if self.app_debug:
            raise ValueError("APP_DEBUG must be false in production")

        if self.jwt_secret in _WEAK_SECRETS or "change-me" in self.jwt_secret.lower():
            raise ValueError(
                "JWT_SECRET is weak or default — set a strong unique secret in production"
            )

        if len(self.jwt_secret) < 32:
            raise ValueError("JWT_SECRET should be at least 32 characters in production")

        if not self.cors_origin_list:
            raise ValueError("CORS_ORIGINS must be set in production")

        if "*" in self.cors_origin_list:
            # Starlette answers a credentialed request by echoing the caller's
            # Origin when allow_origins is "*", so any site could read
            # authenticated responses. Explicit origins only.
            raise ValueError(
                "CORS_ORIGINS must list explicit origins in production — "
                "'*' together with credentials lets any site read authenticated responses"
            )

        if any("localhost" in o or "127.0.0.1" in o for o in self.cors_origin_list):
            raise ValueError("CORS_ORIGINS must not include localhost in production")

        if self.database_url.startswith("postgresql+asyncpg://cinetaste:cinetaste@"):
            raise ValueError("Default local DATABASE_URL credentials are not allowed in production")

        if not self.origin_secret_list:
            raise ValueError(
                "ORIGIN_SECRET must be set in production, to the same value as in Vercel — "
                "without it anyone can call the API around the site"
            )

        if any(len(secret) < 32 for secret in self.origin_secret_list):
            raise ValueError("ORIGIN_SECRET should be at least 32 characters in production")

        if self.require_email_verification and not self.email_configured:
            raise ValueError(
                "REQUIRE_EMAIL_VERIFICATION needs BREVO_API_KEY or SMTP_* configured — without it nobody can verify, and every account is locked out"
            )

        if self.brevo_api_key.strip() and "@" not in self.email_sender:
            raise ValueError(
                "BREVO_API_KEY needs a sender: set EMAIL_FROM to an address verified in Brevo"
            )

        if self.email_configured and (
            not self.public_app_url.startswith("https://") or "localhost" in self.public_app_url
        ):
            raise ValueError(
                "PUBLIC_APP_URL must be the public https:// SPA URL when email is enabled "
                "(password-reset links point there)"
            )

        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
