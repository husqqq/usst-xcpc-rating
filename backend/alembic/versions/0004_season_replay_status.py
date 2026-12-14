"""Add replay_status, replay_error, and replay_updated_at columns to seasons for async replay tracking.

Revision ID: 0004_season_replay_status
Revises: 0003_multi_external_accounts
Create Date: 2026-12-14 16:45:00
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0004_season_replay_status"
down_revision: Union[str, None] = "0003_multi_external_accounts"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "seasons",
        sa.Column(
            "replay_status",
            sa.String(length=16),
            nullable=False,
            server_default="idle",
        ),
    )
    op.add_column(
        "seasons",
        sa.Column("replay_error", sa.Text(), nullable=True),
    )
    op.add_column(
        "seasons",
        sa.Column("replay_updated_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("seasons", "replay_updated_at")
    op.drop_column("seasons", "replay_error")
    op.drop_column("seasons", "replay_status")
