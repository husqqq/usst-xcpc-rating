"""Local stdio authoring tools. Credentials are never tool parameters."""

from contextlib import contextmanager
from pathlib import Path
from typing import Literal

try:
    from mcp.server.mcpserver import MCPServer
except ImportError:  # MCP SDK 1.x
    from mcp.server.fastmcp import FastMCP as MCPServer

from .client import BlogClient
from .config import BlogError, load_config
from .sync import push, upsert

mcp = MCPServer("usst-blog", log_level="WARNING")
Visibility = Literal["public", "team", "private", "draft"]


@contextmanager
def _client():
    try:
        with BlogClient(load_config()) as client:
            yield client
    except BlogError:
        raise
    except (OSError, ValueError, KeyError, TypeError):
        raise BlogError("文件或 API 数据异常，请核对输入") from None


@mcp.tool()
def whoami():
    """查看本人资料、密钥权限和图床用量。"""
    with _client() as client:
        return client.whoami()


@mcp.tool()
def list_categories():
    """列出可用文章分类，发文时使用 name。"""
    with _client() as client:
        return client.categories()


@mcp.tool()
def list_my_posts(page: int = 1, page_size: int = 20):
    """分页查看本人文章（含草稿）。"""
    with _client() as client:
        return client.posts(page, page_size)


@mcp.tool()
def get_post(slug_or_id: str | int):
    """读取文章和 updated_at，不增加浏览量。"""
    with _client() as client:
        return client.get_post(slug_or_id)


@mcp.tool()
def upload_local_image(path: str):
    """上传本地图片，返回站内路径与完整 URL。"""
    with _client() as client:
        return client.upload(path)


@mcp.tool()
def publish_markdown_file(
    path: str,
    visibility: Visibility | None = None,
    force: bool = False,
    adopt: bool = False,
    recreate: bool = False,
):
    """同步本地 Markdown 和配图。新建及重建默认草稿。覆盖、接管、重建须经作者明确同意。"""
    with _client() as client:
        return push(
            client, Path(path), visibility=visibility, force=force, adopt=adopt, recreate=recreate
        )


@mcp.tool()
def upsert_post(
    content_md: str,
    title: str | None = None,
    post_id: int | None = None,
    expected_updated_at: str | None = None,
    slug: str | None = None,
    summary: str | None = None,
    category: str | None = None,
    tags: list[str] | None = None,
    cover_url: str | None = None,
    visibility: Visibility | None = None,
    show_in_plaza: bool | None = None,
    author_pinned: bool | None = None,
    comments_enabled: bool | None = None,
    related_contest_slug: str | None = None,
):
    """用已含图片 URL 的正文新建草稿或更新。更新需 post_id 和先前读取的 expected_updated_at。"""
    fields = dict(
        title=title,
        slug=slug,
        summary=summary,
        category=category,
        tags=tags,
        cover_url=cover_url,
        visibility=visibility,
        show_in_plaza=show_in_plaza,
        author_pinned=author_pinned,
        comments_enabled=comments_enabled,
        related_contest_slug=related_contest_slug,
    )
    with _client() as client:
        return upsert(
            client,
            content_md,
            {k: v for k, v in fields.items() if v is not None},
            post_id,
            expected_updated_at,
        )


@mcp.tool()
def list_my_media(page: int = 1, page_size: int = 20):
    """分页查看本人媒体库。"""
    with _client() as client:
        return client.media(page, page_size)


@mcp.tool()
def create_moment(
    content: str,
    images: list[str] | None = None,
    visibility: Literal["team", "private", "public"] = "public",
    tags: list[str] | None = None,
    mood: str | None = None,
):
    """发布杂谈，默认公开。images 为最多九个本地图片路径。"""
    with _client() as client:
        return client.create_moment(content, images or [], visibility, tags or [], mood)


@mcp.resource("usst-blog://guide/authoring")
def authoring() -> str:
    """博客园写作指南。"""
    return (
        "读取需要 blog:read，写入需要 blog:write，上传配图需要 media:write。"
        "先用 list_categories 选择分类名称。用 publish_markdown_file 同步可信的 Markdown 文件及相对路径配图，"
        "或用 upsert_post 提交已含图片 URL 的正文。新文章默认草稿，杂谈默认公开。"
        "更新前 get_post 并核对版本，将 updated_at 传给 expected_updated_at。"
        "遇到冲突先合并，未经作者明确同意不得强制覆盖或公开。不要将未确认摘要填入 summary。"
    )


def main():
    mcp.run(transport="stdio")


if __name__ == "__main__":
    main()
