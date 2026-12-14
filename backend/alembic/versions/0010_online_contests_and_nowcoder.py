"""Add NowCoder bindings and snapshots, online standings and offline events."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "0010_online_contests_nowcoder"
down_revision = "0009_honor_award_podium"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("users", sa.Column("nowcoder_handle", sa.String(64)))
    op.create_unique_constraint("uq_users_nowcoder_handle", "users", ["nowcoder_handle"])
    snapshot = "season_leaderboard_snapshots"
    op.add_column(snapshot, sa.Column("nowcoder_handle", sa.String(64)))
    op.add_column(snapshot, sa.Column("nowcoder_handles", JSONB, nullable=False, server_default="[]"))
    op.add_column(snapshot, sa.Column("nowcoder_rating", sa.Integer))
    op.add_column(snapshot, sa.Column("nowcoder_max_rating", sa.Integer))
    op.add_column(snapshot, sa.Column("nowcoder_rank_title", sa.String(64)))

    op.create_table(
        "external_contests",
        sa.Column("id", sa.BigInteger, primary_key=True, autoincrement=True),
        sa.Column("platform", sa.String(16), nullable=False),
        sa.Column("external_id", sa.String(128), nullable=False),
        sa.Column("title", sa.String(256), nullable=False),
        sa.Column("phase", sa.String(16), nullable=False),
        sa.Column("start_time", sa.DateTime(timezone=True), nullable=False),
        sa.Column("duration_seconds", sa.Integer, nullable=False, server_default="7200"),
        sa.Column("url", sa.String(512), nullable=False),
        sa.Column("problems_json", JSONB, nullable=False, server_default="[]"),
        sa.Column("standings_synced_at", sa.DateTime(timezone=True)),
        sa.Column("extra", JSONB, nullable=False, server_default="{}"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.UniqueConstraint("platform", "external_id", name="uq_external_contest_platform_id"),
    )
    op.create_index("idx_external_contests_phase_start", "external_contests", ["phase", "start_time"])
    op.create_table(
        "external_contest_results",
        sa.Column("id", sa.BigInteger, primary_key=True, autoincrement=True),
        sa.Column("contest_id", sa.BigInteger, sa.ForeignKey("external_contests.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.BigInteger, sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("handle", sa.String(64), nullable=False),
        sa.Column("handle_display", sa.String(128)),
        sa.Column("global_rank", sa.Integer),
        sa.Column("team_rank", sa.Integer),
        sa.Column("solved_count", sa.Integer, nullable=False, server_default="0"),
        sa.Column("points", sa.Float),
        sa.Column("penalty_seconds", sa.Integer, nullable=False, server_default="0"),
        sa.Column("old_rating", sa.Integer),
        sa.Column("new_rating", sa.Integer),
        sa.Column("rating_delta", sa.Integer),
        sa.Column("performance", sa.Integer),
        sa.Column("problems_json", JSONB, nullable=False, server_default="{}"),
        sa.UniqueConstraint("contest_id", "user_id", name="uq_external_contest_result_user"),
    )
    for column in ("contest_id", "user_id"):
        op.create_index(f"ix_external_contest_results_{column}", "external_contest_results", [column])
    op.create_table(
        "upcoming_offline_contests",
        sa.Column("id", sa.BigInteger, primary_key=True, autoincrement=True),
        sa.Column("title", sa.String(256), nullable=False),
        sa.Column("start_time", sa.DateTime(timezone=True), nullable=False),
        sa.Column("duration_minutes", sa.Integer, nullable=False, server_default="180"),
        sa.Column("location", sa.String(256)),
        sa.Column("url", sa.String(512)),
        sa.Column("note", sa.String(512)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
    )


def downgrade() -> None:
    op.drop_table("upcoming_offline_contests")
    op.drop_table("external_contest_results")
    op.drop_table("external_contests")
    for column in ("handle", "handles", "rating", "max_rating", "rank_title"):
        op.drop_column("season_leaderboard_snapshots", f"nowcoder_{column}")
    op.drop_constraint("uq_users_nowcoder_handle", "users", type_="unique")
    op.drop_column("users", "nowcoder_handle")
