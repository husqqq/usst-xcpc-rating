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
    columns = set()
    if not op.get_context().as_sql:
        columns = {col["name"] for col in sa.inspect(op.get_bind()).get_columns("external_ratings")}
    if "id" not in columns:
        op.drop_constraint("external_ratings_pkey", "external_ratings", type_="primary")
        op.execute("ALTER TABLE external_ratings ADD COLUMN id BIGSERIAL PRIMARY KEY")
    if "is_primary" not in columns:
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
            WHERE er.platform = 'codeforces'
              AND (er.user_id = u.id OR lower(er.handle) = lower(u.cf_handle))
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
            WHERE er.platform = 'atcoder'
              AND (er.user_id = u.id OR lower(er.handle) = lower(u.atcoder_handle))
          )
        """
    )

    op.create_index(
        "idx_external_ratings_user_platform",
        "external_ratings",
        ["user_id", "platform"],
        unique=False,
        if_not_exists=True,
    )
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_external_ratings_platform_handle_lower "
        "ON external_ratings (platform, lower(handle))"
    )


def downgrade() -> None:
    duplicates = "SELECT 1 FROM external_ratings GROUP BY user_id, platform HAVING count(*) > 1 LIMIT 1"
    message = (
        "Refusing lossy downgrade: multiple external accounts exist per (user_id, platform). "
        "Remove secondary accounts first."
    )
    if op.get_context().as_sql:
        op.execute(f"DO $$ BEGIN IF EXISTS ({duplicates}) THEN RAISE EXCEPTION '{message}'; END IF; END $$")
    elif op.get_bind().scalar(sa.text(duplicates)):
        raise RuntimeError(message)
    op.execute("DROP INDEX IF EXISTS uq_external_ratings_platform_handle_lower")
    op.drop_index("idx_external_ratings_user_platform", table_name="external_ratings")
    op.drop_column("external_ratings", "is_primary")
    op.drop_column("external_ratings", "id")
    op.create_primary_key("external_ratings_pkey", "external_ratings", ["user_id", "platform"])
