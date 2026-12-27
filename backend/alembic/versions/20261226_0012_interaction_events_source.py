"""Remember which signals were imported.

Revision ID: 20261226_0012
Revises: 20261223_0011
Create Date: 2026-12-26

Ratings brought from another service have to be told apart from the ones made
here: undoing an import deletes only those, and the engagement report leaves
them out. NULL means made in CineTaste, so no row changes. A nullable column
without a default is a catalog-only change in Postgres, and the partial index
starts empty.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "20261226_0012"
down_revision: str | None = "20261223_0011"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("interaction_events", sa.Column("source", sa.String(32), nullable=True))
    op.create_index(
        "uq_interaction_events_import",
        "interaction_events",
        ["user_id", "title_id", "source"],
        unique=True,
        postgresql_where=sa.text("source IS NOT NULL"),
    )


def downgrade() -> None:
    # Without the column an import can never be told apart or undone again.
    imported = op.get_bind().scalar(
        sa.text("SELECT count(*) FROM interaction_events WHERE source IS NOT NULL")
    )
    if imported:
        raise RuntimeError(
            f"Cannot downgrade: {imported} imported rating(s) would be mistaken for ones made "
            "here, for good. Older code runs on this schema as it is."
        )
    op.drop_index("uq_interaction_events_import", table_name="interaction_events")
    op.drop_column("interaction_events", "source")
