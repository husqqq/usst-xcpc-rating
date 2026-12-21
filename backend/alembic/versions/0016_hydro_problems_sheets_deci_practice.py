"""Structured solves, sheets and tenths of a practice point."""
from alembic import op
import sqlalchemy as sa

revision = "0016_hydro_sheets_deci"
down_revision = "0015_user_token_version"
branch_labels = depends_on = None
fields = ("practice", "raw", "today", "week")


def upgrade():
    op.add_column("users", sa.Column("hydro_handle", sa.String(64), unique=True))
    op.add_column("season_practice_ratings", sa.Column("problems_scored_count", sa.Integer(), nullable=False, server_default="0"))
    for field in fields:
        op.alter_column("season_practice_ratings", field + "_half_points", new_column_name=field + "_deci_points")
    op.execute("UPDATE season_practice_ratings SET " + ", ".join(f"{f}_deci_points = {f}_deci_points * 5" for f in fields))
    op.execute("""CREATE TABLE problems (
    id BIGSERIAL NOT NULL,
    platform VARCHAR(32) NOT NULL,
    problem_key VARCHAR(128) NOT NULL,
    title VARCHAR(512) DEFAULT '' NOT NULL,
    url VARCHAR(512) DEFAULT '' NOT NULL,
    contest_external_id VARCHAR(128),
    official_difficulty INTEGER,
    official_score INTEGER,
    manual_difficulty INTEGER,
    manual_difficulty_by BIGINT,
    manual_difficulty_at TIMESTAMP WITH TIME ZONE,
    tags_json JSONB DEFAULT '[]' NOT NULL,
    extra JSONB DEFAULT '{}' NOT NULL,
    meta_synced_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (id),
    UNIQUE (platform, problem_key),
    FOREIGN KEY(manual_difficulty_by) REFERENCES users (id) ON DELETE SET NULL
)""")
    op.execute("""CREATE INDEX ix_problems_difficulty ON problems (platform, manual_difficulty, official_difficulty)""")
    op.execute("""CREATE TABLE user_problem_solves (
    user_id BIGINT NOT NULL,
    platform VARCHAR(32) NOT NULL,
    problem_key VARCHAR(128) NOT NULL,
    first_ac_at TIMESTAMP WITH TIME ZONE NOT NULL,
    source_handle VARCHAR(64),
    synced_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (user_id, platform, problem_key),
    FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
)""")
    op.execute("""CREATE INDEX ix_solves_user_time ON user_problem_solves (user_id, first_ac_at)""")
    op.execute("""CREATE INDEX ix_solves_problem ON user_problem_solves (platform, problem_key)""")
    op.execute("""CREATE TABLE problem_sheets (
    id BIGSERIAL NOT NULL,
    slug VARCHAR(128) NOT NULL,
    title VARCHAR(256) NOT NULL,
    summary VARCHAR(512) DEFAULT '' NOT NULL,
    description_md TEXT DEFAULT '' NOT NULL,
    tags_json JSONB DEFAULT '[]' NOT NULL,
    sort_order INTEGER DEFAULT '0' NOT NULL,
    is_published BOOLEAN DEFAULT 'true' NOT NULL,
    created_by BIGINT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (id),
    UNIQUE (slug),
    FOREIGN KEY(created_by) REFERENCES users (id) ON DELETE SET NULL
)""")
    op.execute("""CREATE TABLE problem_sheet_items (
    id BIGSERIAL NOT NULL,
    sheet_id BIGINT NOT NULL,
    problem_id BIGINT NOT NULL,
    section_name VARCHAR(128) DEFAULT '' NOT NULL,
    sort_order INTEGER DEFAULT '0' NOT NULL,
    note VARCHAR(512) DEFAULT '' NOT NULL,
    PRIMARY KEY (id),
    UNIQUE (sheet_id, problem_id),
    FOREIGN KEY(sheet_id) REFERENCES problem_sheets (id) ON DELETE CASCADE,
    FOREIGN KEY(problem_id) REFERENCES problems (id) ON DELETE RESTRICT
)""")
    op.execute("""CREATE INDEX ix_sheet_items_order ON problem_sheet_items (sheet_id, sort_order, id)""")


def downgrade():
    for table in ("problem_sheet_items", "problem_sheets", "user_problem_solves", "problems"):
        op.drop_table(table)
    op.execute("UPDATE season_practice_ratings SET " + ", ".join(f"{f}_deci_points = round({f}_deci_points / 5.0)" for f in fields))
    for field in fields:
        op.alter_column("season_practice_ratings", field + "_deci_points", new_column_name=field + "_half_points")
    op.drop_column("season_practice_ratings", "problems_scored_count")
    op.drop_column("users", "hydro_handle")
