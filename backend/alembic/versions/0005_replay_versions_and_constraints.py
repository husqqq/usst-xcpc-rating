"""Persist replay progress and enforce unique current seasons and primary handles."""

from alembic import op
import sqlalchemy as sa

revision = "0005_replay_versions_constraints"
down_revision = "0004_season_replay_status"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for name in ("replay_requested_version", "replay_applied_version"):
        op.add_column("seasons", sa.Column(name, sa.BigInteger(), nullable=False, server_default="0"))
    op.add_column("seasons", sa.Column("replay_last_records", sa.Integer(), nullable=True))

    op.execute("""
        UPDATE seasons SET is_current = false
        WHERE is_current AND id <> (SELECT max(id) FROM seasons WHERE is_current)
    """)
    op.create_index(
        "uq_seasons_single_current", "seasons", ["is_current"],
        unique=True, postgresql_where=sa.text("is_current"),
    )
    op.execute("""
        UPDATE external_ratings AS extra SET is_primary = false
        FROM external_ratings AS first_handle
        WHERE extra.is_primary AND first_handle.is_primary
          AND extra.user_id = first_handle.user_id AND extra.platform = first_handle.platform
          AND extra.id > first_handle.id
    """)
    op.create_index(
        "uq_external_primary_per_platform", "external_ratings", ["user_id", "platform"],
        unique=True, postgresql_where=sa.text("is_primary"),
    )


def downgrade() -> None:
    op.drop_index("uq_external_primary_per_platform", table_name="external_ratings")
    op.drop_index("uq_seasons_single_current", table_name="seasons")
    for name in ("replay_last_records", "replay_applied_version", "replay_requested_version"):
        op.drop_column("seasons", name)
