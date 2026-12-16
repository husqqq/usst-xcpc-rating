"""Keep season practice scores independent of contest ratings."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "0014_practice_rating"
down_revision = "0013_online_participation_type"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("seasons", sa.Column("start_at", sa.DateTime(timezone=True), nullable=False,
                                       server_default=sa.text("now()")))
    op.add_column("seasons", sa.Column("end_at", sa.DateTime(timezone=True)))
    op.execute("""
        UPDATE seasons SET start_at = COALESCE(
            (SELECT MIN(contest_time) FROM contests WHERE contests.season_id = seasons.id), created_at
        ), end_at = CASE WHEN NOT is_current THEN frozen_at END
    """)
    for name, kind in (("practice_rating", sa.Float), ("practice_contests_count", sa.Integer),
                       ("total_rating", sa.Float)):
        op.add_column("season_leaderboard_snapshots", sa.Column(name, kind, nullable=False, server_default="0"))
    op.execute("UPDATE season_leaderboard_snapshots SET total_rating = current_rating")
    op.add_column("external_contests", sa.Column("practice_enabled", sa.Boolean))
    op.add_column("external_contests", sa.Column("practice_tier_override", sa.String(32)))
    op.add_column("external_contests", sa.Column("practice_steps_override", JSONB))
    op.create_table(
        "season_practice_ratings",
        sa.Column("season_id", sa.BigInteger, sa.ForeignKey("seasons.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("user_id", sa.BigInteger, sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        *(sa.Column(key, sa.Integer, nullable=False, server_default="0") for key in (
            "practice_half_points", "raw_half_points", "today_half_points", "week_half_points", "contests_scored_count"
        )),
        sa.Column("details_json", JSONB, nullable=False, server_default=sa.text("'{}'::jsonb")),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")),
    )


def downgrade():
    op.drop_table("season_practice_ratings")
    for name in ("practice_enabled", "practice_tier_override", "practice_steps_override"):
        op.drop_column("external_contests", name)
    for name in ("practice_rating", "practice_contests_count", "total_rating"):
        op.drop_column("season_leaderboard_snapshots", name)
    op.drop_column("seasons", "end_at")
    op.drop_column("seasons", "start_at")
