"""How many titles have each keyword, counted by the real database."""

from __future__ import annotations

from uuid import uuid4

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.application.theme_cache import ThemeCountCache
from app.infrastructure.db.models.catalog import Keyword, TitleKeyword
from tests.integration.conftest import seed_catalog

pytestmark = pytest.mark.integration


async def test_titles_are_counted_per_keyword_whatever_its_capitals(
    db_session: AsyncSession,
) -> None:
    titles = await seed_catalog(db_session)
    # A profile keeps keywords in lowercase, TMDb does not.
    for name, having_it in (("Dystopia", titles[:3]), ("wormhole", titles[:1])):
        keyword = Keyword(id=uuid4(), name=name)
        db_session.add(keyword)
        await db_session.flush()
        db_session.add_all(TitleKeyword(title_id=t.id, keyword_id=keyword.id) for t in having_it)
    await db_session.commit()

    # One title has "wormhole": left out, as rare as a keyword nobody counted.
    assert await ThemeCountCache().get(db_session) == {"dystopia": 3}
