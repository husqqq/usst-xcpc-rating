"""Add encrypted token storage for password-verified API key reveal."""

from alembic import op
import sqlalchemy as sa


revision = "0023_blog_api_token_encrypted"
down_revision = "0022_blog_api_tokens_and_image_sha256"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("blog_api_tokens", sa.Column("token_encrypted", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("blog_api_tokens", "token_encrypted")
