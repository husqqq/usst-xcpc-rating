"""Distinguish official results from virtual contests and upsolves."""

from alembic import op
import sqlalchemy as sa

revision = "0013_online_participation_type"
down_revision = "0012_system_settings"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("external_contest_results", sa.Column(
        "participation_type", sa.String(16), nullable=False, server_default="official",
    ))


def downgrade() -> None:
    op.drop_column("external_contest_results", "participation_type")
