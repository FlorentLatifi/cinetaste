"""Start the API container: wait for the database, migrate, then serve.

    python -m app.scripts.serve

This is what ``entrypoint.sh`` runs. It used to be two Python processes,
``alembic upgrade head`` and then ``uvicorn``. Render's free instance starts from
nothing for the first visitor after 15 idle minutes, on a fraction of a CPU, and
importing SQLAlchemy and the models twice was a good part of that person's wait.

A failed migration still stops the container: new code must not run against an
old schema. A database that is briefly unreachable no longer does; it gets
``DATABASE_RETRY_DELAYS`` to come back first.
"""

from __future__ import annotations

import asyncio
import os
import sys
from collections.abc import Awaitable, Callable, Sequence
from pathlib import Path

import uvicorn
from alembic.config import Config
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

from alembic import command
from app.core.config import get_settings

BACKEND_DIR = Path(__file__).resolve().parents[2]

# About half a minute in all: longer than Neon needs to wake a suspended
# compute, short enough that a real outage shows up as a failed start.
DATABASE_RETRY_DELAYS = (1.0, 2.0, 4.0, 8.0, 15.0)
CONNECT_TIMEOUT_SECONDS = 10


def _say(message: str) -> None:
    # print, not logging: alembic.ini and the app each configure the root logger
    # for themselves, and these lines have to survive both.
    print(message, flush=True)


async def _probe_database() -> None:
    """One connection, one query. The engine is thrown away: pooled connections
    belong to the event loop that opened them, and uvicorn starts its own."""
    engine = create_async_engine(
        get_settings().database_url,
        poolclass=NullPool,
        connect_args={"timeout": CONNECT_TIMEOUT_SECONDS},
    )
    try:
        async with engine.connect() as connection:
            await connection.execute(text("SELECT 1"))
    finally:
        await engine.dispose()


async def wait_for_database(
    probe: Callable[[], Awaitable[None]] = _probe_database,
    *,
    delays: Sequence[float] = DATABASE_RETRY_DELAYS,
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
) -> None:
    """Return once the database answers; raise its last error if it never does."""
    for attempt, delay in enumerate(delays, start=1):
        try:
            await probe()
            return
        except Exception as exc:  # noqa: BLE001 - any failure means "not yet"
            # The type only: driver messages can carry the connection string.
            _say(
                f"Database not reachable (try {attempt}, {type(exc).__name__}); "
                f"again in {delay:g}s."
            )
            await sleep(delay)
    await probe()


def migrate() -> None:
    config = Config(str(BACKEND_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    command.upgrade(config, "head")


def main() -> int:
    try:
        asyncio.run(wait_for_database())
    except Exception as exc:  # noqa: BLE001 - reported, then the platform restarts us
        _say(f"Database still unreachable ({type(exc).__name__}). Not starting the API.")
        return 1

    _say("Running database migrations...")
    migrate()

    port = int(os.environ.get("PORT") or 8000)
    workers = int(os.environ.get("WEB_CONCURRENCY") or 2)
    # Only trust X-Forwarded-* from the platform proxy. Override via env if needed.
    # Unset means uvicorn's own default (127.0.0.1). '*' only behind a known LB.
    forwarded_allow_ips = os.environ.get("FORWARDED_ALLOW_IPS") or "127.0.0.1"
    _say(
        f"Starting API on port {port} "
        f"(workers={workers}, forwarded_allow_ips={forwarded_allow_ips})..."
    )
    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",
        port=port,
        workers=workers,
        proxy_headers=True,
        forwarded_allow_ips=forwarded_allow_ips,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
