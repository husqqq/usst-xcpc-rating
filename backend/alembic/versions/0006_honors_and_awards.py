"""Store honor contests, awards and ordered recipients."""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0006_honors_and_awards"
down_revision = "0005_replay_versions_constraints"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table('honor_contests',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('category', sa.String(length=16), nullable=False),
        sa.Column('subtype', sa.String(length=24), nullable=False),
        sa.Column('title', sa.String(length=256), nullable=False),
        sa.Column('contest_month', sa.String(length=7), nullable=False),
        sa.Column('year', sa.Integer(), nullable=False),
        sa.Column('gplt_cutoff_nat1', sa.Integer(), nullable=True),
        sa.Column('gplt_cutoff_nat2', sa.Integer(), nullable=True),
        sa.Column('gplt_cutoff_nat3', sa.Integer(), nullable=True),
        sa.Column('extra', postgresql.JSONB(), server_default='{}', nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("(category = 'gplt' AND gplt_cutoff_nat1 IS NOT NULL AND gplt_cutoff_nat2 IS NOT NULL AND gplt_cutoff_nat3 IS NOT NULL AND gplt_cutoff_nat1 >= gplt_cutoff_nat2 AND gplt_cutoff_nat2 >= gplt_cutoff_nat3 AND gplt_cutoff_nat3 >= 0) OR (category <> 'gplt' AND gplt_cutoff_nat1 IS NULL AND gplt_cutoff_nat2 IS NULL AND gplt_cutoff_nat3 IS NULL)", name='chk_honor_cutoffs'),
        sa.CheckConstraint("(category = 'xcpc' AND subtype IN ('regional','invitational','city')) OR (category = 'gplt' AND subtype = 'national') OR (category = 'lanqiao' AND subtype IN ('national','provincial'))", name='chk_honor_category'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('category', 'subtype', 'title', 'contest_month', name='uq_honor_contest_identity')
    )
    op.create_index('idx_honor_contests_cat_year', 'honor_contests', ['category', 'subtype', 'year'], unique=False)
    op.create_table('honor_awards',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('honor_contest_id', sa.BigInteger(), nullable=False),
        sa.Column('award_level', sa.String(length=16), nullable=False),
        sa.Column('team_name', sa.String(length=128), nullable=True),
        sa.Column('solved_count', sa.Integer(), nullable=True),
        sa.Column('total_problems', sa.Integer(), nullable=True),
        sa.Column('overall_rank', sa.Integer(), nullable=True),
        sa.Column('total_teams', sa.Integer(), nullable=True),
        sa.Column('official_rank', sa.Integer(), nullable=True),
        sa.Column('official_teams', sa.Integer(), nullable=True),
        sa.Column('score', sa.Integer(), nullable=True),
        sa.Column('division', sa.String(length=32), nullable=True),
        sa.Column('extra', postgresql.JSONB(), server_default='{}', nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
        sa.CheckConstraint("award_level IN ('gold','silver','bronze','nat1','nat2','nat3','prov1','prov2','prov3')", name='chk_honor_level'),
        sa.CheckConstraint("division IN ('C/C++ A组','C/C++ B组','Java A组','Java B组','Python A组','Python B组')", name='chk_honor_division'),
        sa.CheckConstraint('solved_count >= 0 AND total_problems >= 1 AND solved_count <= total_problems AND overall_rank >= 1 AND total_teams >= 1 AND overall_rank <= total_teams AND official_rank >= 1 AND official_teams >= 1 AND official_rank <= official_teams AND score BETWEEN 0 AND 500', name='chk_honor_results'),
        sa.ForeignKeyConstraint(['honor_contest_id'], ['honor_contests.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_honor_awards_honor_contest_id'), 'honor_awards', ['honor_contest_id'], unique=False)
    op.create_table('honor_award_members',
        sa.Column('award_id', sa.BigInteger(), nullable=False),
        sa.Column('user_id', sa.BigInteger(), nullable=False),
        sa.Column('seat_order', sa.Integer(), server_default='0', nullable=False),
        sa.ForeignKeyConstraint(['award_id'], ['honor_awards.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='RESTRICT'),
        sa.PrimaryKeyConstraint('award_id', 'user_id')
    )
    op.create_index('idx_honor_award_members_user', 'honor_award_members', ['user_id'], unique=False)


def downgrade() -> None:
    op.drop_table("honor_award_members")
    op.drop_table("honor_awards")
    op.drop_table("honor_contests")
