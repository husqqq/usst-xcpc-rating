"""Add user_avatars table and users.avatar_version counter.

Revision ID: 0007_user_avatars
Revises: 0006_honors_and_awards
Create Date: 2026-12-14 20:30:00
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa


revision = "0007_user_avatars"
down_revision = "0006_honors_and_awards"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("avatar_version", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_table(
        "user_avatars",
        sa.Column(
            "user_id",
            sa.BigInteger(),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("content_type", sa.String(length=32), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )


def downgrade() -> None:
    op.drop_table("user_avatars")
    op.drop_column("users", "avatar_version")
