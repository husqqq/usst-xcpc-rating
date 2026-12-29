"""Add blog platform features: site settings, categories, notifications, analytics, post lock & comment toggle."""
from alembic import op
import sqlalchemy as sa

revision = "0019_blog_platform_features"
down_revision = "0018_blog_summary_is_auto"


def upgrade():
    op.add_column(
        "blog_posts",
        sa.Column("comments_enabled", sa.Boolean(), server_default=sa.text("true"), nullable=False),
    )
    op.add_column(
        "blog_posts",
        sa.Column("password_hash", sa.String(length=255), nullable=True),
    )

    op.create_table(
        "blog_site_settings",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("site_title", sa.String(length=128), server_default="USST XCPC 博客园", nullable=False),
        sa.Column("site_subtitle", sa.String(length=256), server_default="记录每一道 AC 与每一次成长", nullable=False),
        sa.Column("hero_cover_url", sa.String(length=512), nullable=True),
        sa.Column("footer_copyright", sa.String(length=160), server_default="© USST XCPC", nullable=False),
        sa.Column(
            "footer_note",
            sa.String(length=256),
            server_default="USST XCPC Blog Garden · Koharu Style",
            nullable=False,
        ),
        sa.Column("broadcast_enabled", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("broadcast_title", sa.String(length=128), server_default="", nullable=False),
        sa.Column("broadcast_content", sa.String(length=1000), server_default="", nullable=False),
        sa.Column("broadcast_level", sa.String(length=16), server_default="info", nullable=False),
        sa.Column("broadcast_version", sa.Integer(), server_default="1", nullable=False),
        sa.Column("broadcast_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("comments_enabled", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("festival_mode", sa.String(length=32), server_default="none", nullable=False),
        sa.Column("analytics_enabled", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("broadcast_level IN ('info','tip','warning')", name="chk_blog_site_broadcast_level"),
        sa.CheckConstraint(
            "festival_mode IN ('none','christmas','spring','sakura-fest')",
            name="chk_blog_site_festival_mode",
        ),
        sa.PrimaryKeyConstraint("id"),
    )

    op.create_table(
        "blog_categories",
        sa.Column("id", sa.BigInteger(), nullable=False),
        sa.Column("name", sa.String(length=64), nullable=False),
        sa.Column("slug", sa.String(length=64), nullable=False),
        sa.Column("description", sa.String(length=256), server_default="", nullable=False),
        sa.Column("color", sa.String(length=16), server_default="#e9546b", nullable=False),
        sa.Column("sort_order", sa.Integer(), server_default="0", nullable=False),
        sa.Column("is_enabled", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_blog_categories_name"), "blog_categories", ["name"], unique=True)
    op.create_index(op.f("ix_blog_categories_slug"), "blog_categories", ["slug"], unique=True)

    op.create_table(
        "blog_notifications",
        sa.Column("id", sa.BigInteger(), nullable=False),
        sa.Column("recipient_id", sa.BigInteger(), nullable=False),
        sa.Column("actor_id", sa.BigInteger(), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column("post_id", sa.BigInteger(), nullable=False),
        sa.Column("comment_id", sa.BigInteger(), nullable=True),
        sa.Column("excerpt", sa.String(length=200), server_default="", nullable=False),
        sa.Column("is_read", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["actor_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["comment_id"], ["blog_comments.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["post_id"], ["blog_posts.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["recipient_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_blog_notifications_recipient_id"), "blog_notifications", ["recipient_id"], unique=False)
    op.create_index(
        "ix_blog_notifications_recipient_unread",
        "blog_notifications",
        ["recipient_id", "is_read", "created_at"],
        unique=False,
    )

    op.create_table(
        "blog_daily_analytics",
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("path_key", sa.String(length=128), nullable=False),
        sa.Column("hits", sa.Integer(), server_default="0", nullable=False),
        sa.PrimaryKeyConstraint("day", "path_key"),
    )


def downgrade():
    op.drop_table("blog_daily_analytics")
    op.drop_index("ix_blog_notifications_recipient_unread", table_name="blog_notifications")
    op.drop_index(op.f("ix_blog_notifications_recipient_id"), table_name="blog_notifications")
    op.drop_table("blog_notifications")
    op.drop_index(op.f("ix_blog_categories_slug"), table_name="blog_categories")
    op.drop_index(op.f("ix_blog_categories_name"), table_name="blog_categories")
    op.drop_table("blog_categories")
    op.drop_table("blog_site_settings")
    op.drop_column("blog_posts", "password_hash")
    op.drop_column("blog_posts", "comments_enabled")
