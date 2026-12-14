"""Add is_hidden flag to external_contests so admins can hide unwanted online contests."""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "0011_external_contest_is_hidden"
down_revision = "0010_online_contests_nowcoder"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "external_contests",
        sa.Column("is_hidden", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )


def downgrade() -> None:
    op.drop_column("external_contests", "is_hidden")
