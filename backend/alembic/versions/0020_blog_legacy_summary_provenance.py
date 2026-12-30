"""Identify generated excerpts and withhold uncertain legacy summaries on locked posts."""
import re

from alembic import op
from markdown_it import MarkdownIt
import sqlalchemy as sa

revision = "0020_blog_legacy_summary_provenance"
down_revision = "0019_blog_platform_features"

# Freeze the excerpt rules so later application changes cannot affect this backfill.
_markdown = MarkdownIt().enable(["strikethrough", "table"])


def excerpt(content: str) -> str:
    blocks = []
    for token in _markdown.parse(content):
        if token.type == "inline":
            blocks.append("".join(
                " " if part.type in ("softbreak", "hardbreak") else part.content
                for part in token.children
                if part.type in ("text", "code_inline", "softbreak", "hardbreak")
            ))
        elif token.type in ("fence", "code_block"):
            blocks.append(token.content)
    return " ".join(" ".join(blocks).split())[:180].rstrip()


def _generated(summary, content):
    trimmed = (summary or "").strip()
    body = content or ""
    plain = " ".join(body.split())[:180].rstrip()
    stripped = " ".join(re.sub(r"[#*_~`>\[\]()!-]", "", body).split())[:180].rstrip()
    return not trimmed or trimmed in (plain, stripped) or trimmed == excerpt(body)


def upgrade():
    bind = op.get_bind()
    # Alembic writes this revision after upgrade() and replaces it after downgrade().
    # Keep the wider column on downgrade so both writes fit.
    if bind.dialect.name == "postgresql":
        op.alter_column("alembic_version", "version_num", type_=sa.String(64))
    op.add_column(
        "blog_posts",
        sa.Column("summary_confirmed", sa.Boolean(), server_default=sa.text("true"), nullable=False),
    )
    posts = sa.table(
        "blog_posts", sa.column("id", sa.BigInteger), sa.column("summary", sa.Text),
        sa.column("content_md", sa.Text), sa.column("summary_is_auto", sa.Boolean),
        sa.column("summary_confirmed", sa.Boolean),
    )
    # Already-auto rows inherit confirmed=true. Classify the rest in bounded batches.
    query = sa.select(posts.c.id, posts.c.summary, posts.c.content_md).where(
        posts.c.summary_is_auto.is_(False)
    ).order_by(posts.c.id).limit(100)
    last_id = None
    while True:
        rows = bind.execute(query if last_id is None else query.where(posts.c.id > last_id)).all()
        if not rows:
            break
        auto, ambiguous = [], []
        for row in rows:
            (auto if _generated(row.summary, row.content_md) else ambiguous).append(row.id)
        if auto:
            bind.execute(posts.update().where(posts.c.id.in_(auto)).values(summary_is_auto=True))
        if ambiguous:
            bind.execute(posts.update().where(posts.c.id.in_(ambiguous)).values(summary_confirmed=False))
        last_id = rows[-1].id


def downgrade():
    op.drop_column("blog_posts", "summary_confirmed")
