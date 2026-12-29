"""Track whether blog post summary is auto-generated."""
from alembic import op
import sqlalchemy as sa

revision = "0018_blog_summary_is_auto"
down_revision = "0017_blog_garden"


def upgrade():
    op.add_column(
        "blog_posts",
        sa.Column("summary_is_auto", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )


def downgrade():
    op.drop_column("blog_posts", "summary_is_auto")
