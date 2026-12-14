"""Store archived leaderboard membership and results."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "0008_season_snapshots"
down_revision = "0007_user_avatars"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("seasons", sa.Column("frozen_at", sa.DateTime(timezone=True), nullable=True))
    op.create_table(
        "season_leaderboard_snapshots",
        sa.Column("season_id", sa.BigInteger, sa.ForeignKey("seasons.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("user_id", sa.BigInteger, sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("student_id", sa.String(64), nullable=False),
        sa.Column("display_name", sa.String(128), nullable=False),
        sa.Column("grade", sa.String(32), nullable=True),
        sa.Column("current_rating", sa.Integer, nullable=False),
        sa.Column("max_rating", sa.Integer, nullable=False),
        sa.Column("contests_count", sa.Integer, nullable=False),
        sa.Column("last_delta", sa.Integer, nullable=True),
        sa.Column("cf_handle", sa.String(64), nullable=True),
        sa.Column("cf_handles", JSONB, nullable=False),
        sa.Column("cf_rating", sa.Integer, nullable=True),
        sa.Column("cf_max_rating", sa.Integer, nullable=True),
        sa.Column("cf_rank_title", sa.String(64), nullable=True),
        sa.Column("atcoder_handle", sa.String(64), nullable=True),
        sa.Column("atcoder_handles", JSONB, nullable=False),
        sa.Column("atcoder_rating", sa.Integer, nullable=True),
        sa.Column("atcoder_max_rating", sa.Integer, nullable=True),
        sa.Column("atcoder_rank_title", sa.String(64), nullable=True),
        sa.Column("overall_rank", sa.Integer, nullable=False),
    )


def downgrade() -> None:
    op.drop_table("season_leaderboard_snapshots")
    op.drop_column("seasons", "frozen_at")
