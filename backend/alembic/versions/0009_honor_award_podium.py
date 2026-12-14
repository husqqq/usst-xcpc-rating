"""Store explicit XCPC podium titles independently of team rank."""

from alembic import op
import sqlalchemy as sa

revision = "0009_honor_award_podium"
down_revision = "0008_season_snapshots"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("honor_awards", sa.Column("podium_title", sa.String(16), nullable=True))
    op.create_check_constraint(
        "chk_honor_podium_title", "honor_awards", "podium_title IN ('冠军','亚军','季军')"
    )
    op.execute("""
        UPDATE honor_awards AS a
        SET podium_title = CASE a.official_rank
            WHEN 1 THEN '冠军' WHEN 2 THEN '亚军' WHEN 3 THEN '季军'
        END
        FROM honor_contests AS c
        WHERE c.id = a.honor_contest_id AND c.category = 'xcpc'
          AND a.official_rank IN (1, 2, 3)
    """)


def downgrade() -> None:
    op.drop_constraint("chk_honor_podium_title", "honor_awards", type_="check")
    op.drop_column("honor_awards", "podium_title")
