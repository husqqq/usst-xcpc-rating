"""Blog Garden posts, profiles, media and moments."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0017_blog_garden"
down_revision = "0016_hydro_sheets_deci"


def upgrade():
    op.create_table(
        'blog_images',
        sa.Column('id', sa.String(length=36), nullable=False),
        sa.Column('uploader_id', sa.BigInteger(), nullable=False),
        sa.Column('content_type', sa.String(length=32), nullable=False),
        sa.Column('filename', sa.String(length=255), nullable=False),
        sa.Column('size_bytes', sa.Integer(), nullable=False),
        sa.Column('data', sa.LargeBinary(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(['uploader_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_blog_images_uploader_id'), 'blog_images', ['uploader_id'], unique=False)

    op.create_table(
        'blog_moments',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('author_id', sa.BigInteger(), nullable=False),
        sa.Column('content', sa.Text(), nullable=False),
        sa.Column('images_json', postgresql.JSONB(), server_default='[]', nullable=False),
        sa.Column('tags_json', postgresql.JSONB(), server_default='[]', nullable=False),
        sa.Column('mood', sa.String(length=32), nullable=True),
        sa.Column('visibility', sa.String(length=16), server_default='public', nullable=False),
        sa.Column('like_count', sa.Integer(), server_default='0', nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("visibility IN ('public','team','private')", name='chk_blog_moment_visibility'),
        sa.ForeignKeyConstraint(['author_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_blog_moments_author_id'), 'blog_moments', ['author_id'], unique=False)

    op.create_table(
        'blog_posts',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('slug', sa.String(length=160), nullable=False),
        sa.Column('author_id', sa.BigInteger(), nullable=False),
        sa.Column('title', sa.String(length=256), nullable=False),
        sa.Column('summary', sa.String(length=600), server_default='', nullable=False),
        sa.Column('content_md', sa.Text(), server_default='', nullable=False),
        sa.Column('cover_url', sa.String(length=512), nullable=True),
        sa.Column('category', sa.String(length=64), server_default='算法笔记', nullable=False),
        sa.Column('series_name', sa.String(length=128), nullable=True),
        sa.Column('tags_json', postgresql.JSONB(), server_default='[]', nullable=False),
        sa.Column('visibility', sa.String(length=16), server_default='public', nullable=False),
        sa.Column('is_pinned', sa.Boolean(), server_default='false', nullable=False),
        sa.Column('is_featured', sa.Boolean(), server_default='false', nullable=False),
        sa.Column('related_contest_slug', sa.String(length=128), nullable=True),
        sa.Column('related_problem_url', sa.String(length=512), nullable=True),
        sa.Column('word_count', sa.Integer(), server_default='0', nullable=False),
        sa.Column('reading_minutes', sa.Integer(), server_default='1', nullable=False),
        sa.Column('view_count', sa.Integer(), server_default='0', nullable=False),
        sa.Column('like_count', sa.Integer(), server_default='0', nullable=False),
        sa.Column('comment_count', sa.Integer(), server_default='0', nullable=False),
        sa.Column('bookmark_count', sa.Integer(), server_default='0', nullable=False),
        sa.Column('published_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("visibility IN ('public','team','private','draft')", name='chk_blog_post_visibility'),
        sa.ForeignKeyConstraint(['author_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_blog_posts_author_id'), 'blog_posts', ['author_id'], unique=False)
    op.create_index('ix_blog_posts_author_visibility', 'blog_posts', ['author_id', 'visibility', 'updated_at'], unique=False)
    op.create_index(op.f('ix_blog_posts_category'), 'blog_posts', ['category'], unique=False)
    op.create_index('ix_blog_posts_feed', 'blog_posts', ['visibility', 'is_pinned', 'published_at'], unique=False)
    op.create_index(op.f('ix_blog_posts_series_name'), 'blog_posts', ['series_name'], unique=False)
    op.create_index(op.f('ix_blog_posts_slug'), 'blog_posts', ['slug'], unique=True)

    op.create_table(
        'blog_profiles',
        sa.Column('user_id', sa.BigInteger(), nullable=False),
        sa.Column('nickname', sa.String(length=64), nullable=True),
        sa.Column('site_title', sa.String(length=128), nullable=True),
        sa.Column('site_subtitle', sa.String(length=256), nullable=True),
        sa.Column('bio', sa.String(length=300), server_default='', nullable=False),
        sa.Column('about_md', sa.Text(), server_default='', nullable=False),
        sa.Column('hero_cover_url', sa.String(length=512), nullable=True),
        sa.Column('social_links_json', postgresql.JSONB(), server_default='{}', nullable=False),
        sa.Column('theme_config_json', postgresql.JSONB(), server_default='{}', nullable=False),
        sa.Column('playlist_json', postgresql.JSONB(), server_default='[]', nullable=False),
        sa.Column('bangumi_json', postgresql.JSONB(), server_default='[]', nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('user_id')
    )

    op.create_table(
        'blog_comments',
        sa.Column('id', sa.BigInteger(), nullable=False),
        sa.Column('post_id', sa.BigInteger(), nullable=False),
        sa.Column('author_id', sa.BigInteger(), nullable=False),
        sa.Column('parent_id', sa.BigInteger(), nullable=True),
        sa.Column('content', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(['author_id'], ['users.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['parent_id'], ['blog_comments.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['post_id'], ['blog_posts.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id')
    )
    op.create_index(op.f('ix_blog_comments_author_id'), 'blog_comments', ['author_id'], unique=False)
    op.create_index(op.f('ix_blog_comments_parent_id'), 'blog_comments', ['parent_id'], unique=False)
    op.create_index(op.f('ix_blog_comments_post_id'), 'blog_comments', ['post_id'], unique=False)

    op.create_table(
        'blog_moment_likes',
        sa.Column('moment_id', sa.BigInteger(), nullable=False),
        sa.Column('user_id', sa.BigInteger(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(['moment_id'], ['blog_moments.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('moment_id', 'user_id')
    )

    op.create_table(
        'blog_post_bookmarks',
        sa.Column('post_id', sa.BigInteger(), nullable=False),
        sa.Column('user_id', sa.BigInteger(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(['post_id'], ['blog_posts.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('post_id', 'user_id')
    )

    op.create_table(
        'blog_post_likes',
        sa.Column('post_id', sa.BigInteger(), nullable=False),
        sa.Column('user_id', sa.BigInteger(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(['post_id'], ['blog_posts.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('post_id', 'user_id')
    )


def downgrade():
    op.drop_table("blog_post_likes")
    op.drop_table("blog_post_bookmarks")
    op.drop_table("blog_moment_likes")
    op.drop_table("blog_comments")
    op.drop_table("blog_profiles")
    op.drop_table("blog_posts")
    op.drop_table("blog_moments")
    op.drop_table("blog_images")
