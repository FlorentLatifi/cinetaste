"""Titles are keyed by TMDb id *and* media type.

Revision ID: 20261223_0011
Revises: 20261007_0010
Create Date: 2026-12-23

TMDb numbers films and series separately: 106 is Predator and also a series. The
id alone was unique here, so whichever came second was left out of the catalog.

The id comes first in the new index because lookups by a list of ids use it too.
Both steps run in one transaction and touch no row. On a few thousand titles the
index takes milliseconds to build, so it needs no CONCURRENTLY.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261223_0011"
down_revision: str | None = "20261007_0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_index(
        "uq_titles_tmdb_id_media_type", "titles", ["external_tmdb_id", "media_type"], unique=True
    )
    op.drop_index("ix_titles_external_tmdb_id", table_name="titles")


def downgrade() -> None:
    # The old index cannot hold a film and a series with one number. Which of the
    # two to delete, with everything people did with it, is not a migration's call.
    shared = op.get_bind().scalar(
        sa.text(
            "SELECT count(*) FROM (SELECT 1 FROM titles GROUP BY external_tmdb_id"
            " HAVING count(*) > 1) AS shared"
        )
    )
    if shared:
        raise RuntimeError(
            f"Cannot downgrade: {shared} TMDb id(s) belong to both a film and a series. "
            "Delete one title of each pair first. Older code runs on this schema as it is."
        )
    op.create_index("ix_titles_external_tmdb_id", "titles", ["external_tmdb_id"], unique=True)
    op.drop_index("uq_titles_tmdb_id_media_type", table_name="titles")
