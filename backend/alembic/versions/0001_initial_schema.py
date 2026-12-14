"""Initial PostgreSQL schema for USST XCPC Rating System.

Revision ID: 0001_initial_schema
Revises:
Create Date: 2026-12-14 10:40:00
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision: str = "0001_initial_schema"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("username", sa.String(length=64), nullable=False),
        sa.Column("student_id", sa.String(length=64), nullable=True),
        sa.Column("display_name", sa.String(length=128), nullable=False),
        sa.Column("grade", sa.String(length=32), nullable=True),
        sa.Column("password_hash", sa.String(length=255), nullable=False),
        sa.Column("role", sa.String(length=16), nullable=False, server_default="member"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("cf_handle", sa.String(length=64), nullable=True),
        sa.Column("atcoder_handle", sa.String(length=64), nullable=True),
        sa.Column(
            "extra",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.CheckConstraint(
            "role = 'admin' OR (student_id IS NOT NULL AND username = student_id)",
            name="chk_member_student_id",
        ),
        sa.CheckConstraint("role IN ('admin', 'member')", name="chk_user_role"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("atcoder_handle"),
        sa.UniqueConstraint("cf_handle"),
        sa.UniqueConstraint("student_id"),
        sa.UniqueConstraint("username"),
    )
    op.create_index("ix_users_username", "users", ["username"], unique=True)
    op.create_index("ix_users_student_id", "users", ["student_id"], unique=True)

    op.create_table(
        "seasons",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("name", sa.String(length=128), nullable=False),
        sa.Column("is_current", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("initial_rating", sa.Integer(), nullable=False, server_default="1400"),
        sa.Column("algorithm", sa.String(length=32), nullable=False, server_default="elo_mmr"),
        sa.Column(
            "algorithm_config",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("name"),
    )

    op.create_table(
        "contests",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("season_id", sa.BigInteger(), nullable=False),
        sa.Column("slug", sa.String(length=128), nullable=False),
        sa.Column("title", sa.String(length=256), nullable=False),
        sa.Column("contest_time", sa.DateTime(timezone=True), nullable=False),
        sa.Column("source_type", sa.String(length=32), nullable=False, server_default="canonical_json"),
        sa.Column("weight", sa.Float(), nullable=False, server_default="1.0"),
        sa.Column("is_rated", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("raw_import_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column(
            "extra",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.ForeignKeyConstraint(["season_id"], ["seasons.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("slug"),
    )
    op.create_index("ix_contests_slug", "contests", ["slug"], unique=True)
    op.create_index("idx_contests_season_time", "contests", ["season_id", "contest_time", "id"])

    op.create_table(
        "contest_entries",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("contest_id", sa.BigInteger(), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("rank", sa.Integer(), nullable=False),
        sa.Column("solved", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("penalty", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("is_rated", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "extra",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.ForeignKeyConstraint(["contest_id"], ["contests.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("contest_id", "user_id", name="uq_contest_entry_user"),
    )
    op.create_index("ix_contest_entries_contest_id", "contest_entries", ["contest_id"])
    op.create_index("ix_contest_entries_user_id", "contest_entries", ["user_id"])

    op.create_table(
        "rating_history",
        sa.Column("id", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column("season_id", sa.BigInteger(), nullable=False),
        sa.Column("contest_id", sa.BigInteger(), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("rank", sa.Integer(), nullable=False),
        sa.Column("old_rating", sa.Integer(), nullable=False),
        sa.Column("new_rating", sa.Integer(), nullable=False),
        sa.Column("delta", sa.Integer(), nullable=False),
        sa.Column("perf_rating", sa.Integer(), nullable=False),
        sa.Column("mu_after", sa.Float(), nullable=False),
        sa.Column("sig_after", sa.Float(), nullable=False),
        sa.ForeignKeyConstraint(["contest_id"], ["contests.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["season_id"], ["seasons.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("contest_id", "user_id", name="uq_rating_history_contest_user"),
    )
    op.create_index("idx_rating_history_season_user", "rating_history", ["season_id", "user_id"])

    op.create_table(
        "season_ratings",
        sa.Column("season_id", sa.BigInteger(), nullable=False),
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("current_rating", sa.Integer(), nullable=False),
        sa.Column("max_rating", sa.Integer(), nullable=False),
        sa.Column("contests_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_contest_id", sa.BigInteger(), nullable=True),
        sa.ForeignKeyConstraint(["last_contest_id"], ["contests.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["season_id"], ["seasons.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("season_id", "user_id"),
    )

    op.create_table(
        "external_ratings",
        sa.Column("user_id", sa.BigInteger(), nullable=False),
        sa.Column("platform", sa.String(length=32), nullable=False),
        sa.Column("handle", sa.String(length=64), nullable=False),
        sa.Column("current_rating", sa.Integer(), nullable=True),
        sa.Column("max_rating", sa.Integer(), nullable=True),
        sa.Column("rank_title", sa.String(length=64), nullable=True),
        sa.Column("history_json", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("sync_status", sa.String(length=24), nullable=False, server_default="pending"),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("synced_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("user_id", "platform"),
    )


def downgrade() -> None:
    op.drop_table("external_ratings")
    op.drop_table("season_ratings")
    op.drop_index("idx_rating_history_season_user", table_name="rating_history")
    op.drop_table("rating_history")
    op.drop_index("ix_contest_entries_user_id", table_name="contest_entries")
    op.drop_index("ix_contest_entries_contest_id", table_name="contest_entries")
    op.drop_table("contest_entries")
    op.drop_index("idx_contests_season_time", table_name="contests")
    op.drop_index("ix_contests_slug", table_name="contests")
    op.drop_table("contests")
    op.drop_table("seasons")
    op.drop_index("ix_users_student_id", table_name="users")
    op.drop_index("ix_users_username", table_name="users")
    op.drop_table("users")
