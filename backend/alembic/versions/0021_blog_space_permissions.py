"""Add space isolation permissions and indexes for Blog Garden posts."""

from alembic import op
import sqlalchemy as sa

revision = "0021_blog_space_permissions"
down_revision = "0020_blog_legacy_summary_provenance"


def upgrade():
    op.add_column(
        "blog_posts",
        sa.Column("author_pinned", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )
    op.add_column(
        "blog_posts",
        sa.Column("show_in_plaza", sa.Boolean(), server_default=sa.text("true"), nullable=False),
    )
    op.add_column(
        "blog_posts",
        sa.Column("plaza_hidden", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )
    op.create_index(
        "ix_blog_posts_plaza_feed",
        "blog_posts",
        ["visibility", "show_in_plaza", "plaza_hidden", "is_pinned", "published_at"],
        unique=False,
    )
    op.create_index(
        "ix_blog_posts_author_pinned",
        "blog_posts",
        ["author_id", "author_pinned", "published_at"],
        unique=False,
    )


def downgrade():
    op.drop_index("ix_blog_posts_author_pinned", table_name="blog_posts")
    op.drop_index("ix_blog_posts_plaza_feed", table_name="blog_posts")
    op.drop_column("blog_posts", "plaza_hidden")
    op.drop_column("blog_posts", "show_in_plaza")
    op.drop_column("blog_posts", "author_pinned")
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute(
            sa.text(
                "UPDATE blog_profiles "
                "SET theme_config_json = theme_config_json - 'plaza_style' "
                "WHERE jsonb_typeof(theme_config_json) = 'object' "
                "AND theme_config_json ? 'plaza_style'"
            )
        )
