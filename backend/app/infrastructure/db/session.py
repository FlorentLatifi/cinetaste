from collections.abc import AsyncGenerator

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.core.timing import install_statement_timing

settings = get_settings()

engine = create_async_engine(
    settings.database_url,
    echo=settings.app_debug and not settings.is_production,
    # A failed statement's error must not list its values: it reaches the log and
    # Sentry, and the values are what people typed. This does not cover a DETAIL
    # line written by Postgres itself, as for a duplicate key.
    hide_parameters=True,
    # Verify a pooled connection before handing it out. Managed Postgres
    # closes idle ones silently, and without this the first query after an
    # idle period fails instead of reconnecting.
    pool_pre_ping=True,
    pool_size=settings.db_pool_size,
    max_overflow=settings.db_max_overflow,
    pool_timeout=settings.db_pool_timeout_seconds,
    pool_recycle=settings.db_pool_recycle_seconds,
)

# Counts SQL statements for the request timing log; inert unless a timer is active.
install_statement_timing(engine.sync_engine)

async_session_factory = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """Yield a request-scoped session.

    Commits only when the request handler completes successfully.
    Callers that need explicit control can still flush mid-request.
    """
    async with async_session_factory() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise
        else:
            await session.commit()
