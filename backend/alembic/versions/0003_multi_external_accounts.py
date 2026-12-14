"""Allow multiple external accounts per platform per user with global handle uniqueness.

Revision ID: 0003_multi_external_accounts
Revises: 0002_add_external_stats_json
Create Date: 2026-12-14 15:15:00
"""

from __future__ import annotations

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "0003_multi_external_accounts"
down_revision: Union[str, None] = "0002_add_external_stats_json"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_constraint("external_ratings_pkey", "external_ratings", type_="primary")
    op.execute("ALTER TABLE external_ratings ADD COLUMN id BIGSERIAL PRIMARY KEY")
    op.add_column(
        "external_ratings",
        sa.Column("is_primary", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.execute("UPDATE external_ratings SET is_primary = true")

    # Backfill any user handle bound with verify_online=false that didn't have an external_ratings row yet.
    op.execute(
        """
        INSERT INTO external_ratings (user_id, platform, handle, is_primary, sync_status)
        SELECT u.id, 'codeforces', u.cf_handle, true, 'pending'
        FROM users u
        WHERE u.cf_handle IS NOT NULL AND btrim(u.cf_handle) <> ''
          AND NOT EXISTS (
            SELECT 1 FROM external_ratings er
            WHERE er.platform = 'codeforces' AND lower(er.handle) = lower(u.cf_handle)
          )
        """
    )
    op.execute(
        """
        INSERT INTO external_ratings (user_id, platform, handle, is_primary, sync_status)
        SELECT u.id, 'atcoder', u.atcoder_handle, true, 'pending'
        FROM users u
        WHERE u.atcoder_handle IS NOT NULL AND btrim(u.atcoder_handle) <> ''
          AND NOT EXISTS (
            SELECT 1 FROM external_ratings er
            WHERE er.platform = 'atcoder' AND lower(er.handle) = lower(u.atcoder_handle)
          )
        """
    )

    op.create_index(
        "idx_external_ratings_user_platform",
        "external_ratings",
        ["user_id", "platform"],
        unique=False,
    )
    op.execute(
        "CREATE UNIQUE INDEX uq_external_ratings_platform_handle_lower "
        "ON external_ratings (platform, lower(handle))"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS uq_external_ratings_platform_handle_lower")
    op.drop_index("idx_external_ratings_user_platform", table_name="external_ratings")
    # Keep only the primary (or earliest) account per (user_id, platform) before restoring composite PK.
    op.execute(
        """
        DELETE FROM external_ratings a
        USING external_ratings b
        WHERE a.user_id = b.user_id
          AND a.platform = b.platform
          AND (
            (b.is_primary AND NOT a.is_primary)
            OR (a.is_primary = b.is_primary AND a.id > b.id)
          )
        """
    )
    op.drop_column("external_ratings", "is_primary")
    op.drop_column("external_ratings", "id")
    op.create_primary_key("external_ratings_pkey", "external_ratings", ["user_id", "platform"])
