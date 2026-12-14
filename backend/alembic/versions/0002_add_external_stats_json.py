"""Add stats_json JSONB column to external_ratings for CF/AtCoder training overview, heatmap, and tags.

Revision ID: 0002_add_external_stats_json
Revises: 0001_initial_schema
Create Date: 2026-12-14 11:36:00
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0002_add_external_stats_json"
down_revision: Union[str, None] = "0001_initial_schema"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "external_ratings",
        sa.Column("stats_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("external_ratings", "stats_json")
