"""Add personal blog tokens and backfill per-uploader image digests."""

import hashlib

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = "0022_blog_api_tokens_and_image_sha256"
down_revision = "0021_blog_space_permissions"


def upgrade():
    bind = op.get_bind()
    if bind.scalar(sa.text("SELECT id FROM blog_posts WHERE lower(slug) IN ('me', 'api-tokens') LIMIT 1")):
        raise RuntimeError("Rename conflicting blog slugs (me or api-tokens) before upgrading")

    op.create_table(
        "blog_api_tokens",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("user_id", sa.BigInteger(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(64), nullable=False),
        sa.Column("token_prefix", sa.String(20), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False),
        sa.Column("token_version", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("scopes_json", JSONB(), nullable=False,
                  server_default=sa.text("""'["blog:read","blog:write","media:write"]'::jsonb""")),
        sa.Column("expires_at", sa.DateTime(timezone=True)),
        sa.Column("last_used_at", sa.DateTime(timezone=True)),
        sa.Column("revoked_at", sa.DateTime(timezone=True)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_blog_api_tokens_user_id", "blog_api_tokens", ["user_id"])
    op.create_index("ix_blog_api_tokens_token_hash", "blog_api_tokens", ["token_hash"], unique=True)
    op.create_index("ix_blog_api_tokens_user_active", "blog_api_tokens", ["user_id", "revoked_at", "created_at"])

    op.add_column("blog_images", sa.Column("sha256", sa.String(64), nullable=True))
    page = sa.text(
        "SELECT id, data FROM blog_images WHERE sha256 IS NULL AND id > :last_id ORDER BY id ASC LIMIT 20"
    )
    last_id = ""
    while True:
        rows = bind.execute(page, {"last_id": last_id}).all()
        if not rows:
            break
        bind.execute(
            sa.text("UPDATE blog_images SET sha256 = :digest WHERE id = :id"),
            [{"id": row.id, "digest": hashlib.sha256(row.data).hexdigest()} for row in rows],
        )
        last_id = rows[-1].id
        del rows  # Release the bytea payloads before fetching the next page.
    if bind.scalar(sa.text("SELECT count(*) FROM blog_images WHERE sha256 IS NULL")):
        raise RuntimeError("Incomplete blog image SHA-256 backfill")
    op.alter_column("blog_images", "sha256", nullable=False)
    op.create_index("ix_blog_images_uploader_sha256", "blog_images", ["uploader_id", "sha256"], unique=False)


def downgrade():
    op.drop_index("ix_blog_images_uploader_sha256", table_name="blog_images")
    op.drop_column("blog_images", "sha256")
    op.drop_index("ix_blog_api_tokens_user_active", table_name="blog_api_tokens")
    op.drop_index("ix_blog_api_tokens_token_hash", table_name="blog_api_tokens")
    op.drop_index("ix_blog_api_tokens_user_id", table_name="blog_api_tokens")
    op.drop_table("blog_api_tokens")
