import ast
import asyncio
import json
import os
import sys
from pathlib import Path

import httpx
import pytest
from conftest import BASE, TOKEN
from mcp import ClientSession, StdioServerParameters, stdio_client

import usst_blog_cli
from usst_blog_cli import cli, mcp_server
from usst_blog_cli.client import BlogClient
from usst_blog_cli.config import (
    BlogError,
    Config,
    config_path,
    load_config,
    save_config,
)


@pytest.mark.parametrize(
    "url,expected",
    [
        (" https://Example.org/ ", "https://example.org"),
        ("https://example.org/blog///", BASE),
        ("https://api.example.org/v1/", "https://api.example.org/v1"),
    ],
)
def test_config_precedence_and_url(url, expected, monkeypatch):
    save_config(Config("http://localhost", "usst_pat_saved", 5))
    if os.name == "posix":
        assert config_path().stat().st_mode & 0o777 == 0o600
    monkeypatch.setenv("USST_BLOG_TIMEOUT", "7")
    assert load_config() == Config(BASE, TOKEN, 7)
    assert load_config(url, "usst_pat_arg", 9) == Config(expected, "usst_pat_arg", 9)
    for key in ["URL", "TOKEN", "TIMEOUT"]:
        monkeypatch.delenv("USST_BLOG_" + key)
    assert load_config().timeout == 5
    assert load_config().token == "usst_pat_saved"
    assert "usst_pat_saved" not in repr(load_config())


@pytest.mark.parametrize("token", ["jwt", "usst_pat_", "usst_pat_ a", "usst_pat_a\n", " usst_pat_a"])
def test_reject_token(token):
    with pytest.raises(BlogError):
        Config(BASE, token)


@pytest.mark.parametrize(
    "code,op,hint",
    [
        (401, "whoami", "过期"),
        (403, "whoami", "blog:read"),
        (403, "upload", "media:write"),
        (403, "post", "blog:write"),
    ],
)
def test_permissions_and_no_token_echo(code, op, hint, tmp_path, capsys, monkeypatch):
    def deny(request):
        return httpx.Response(code, json={"detail": TOKEN})

    monkeypatch.setattr(cli, "BlogClient", lambda c: BlogClient(c, transport=httpx.MockTransport(deny)))
    file = tmp_path / "img.jpg"
    file.write_bytes(b"test")
    args = dict(whoami=["whoami"], upload=["upload", str(file)], post=["moment", "hi"])
    assert cli.main(args[op]) == 1
    out, err = capsys.readouterr()
    assert not out and hint in err and TOKEN not in err
    with pytest.raises(SystemExit):
        cli.main(["whoami", TOKEN])
    assert TOKEN not in capsys.readouterr().err


def test_login_and_typora(server, tmp_path, capsys, garden):
    assert cli.main(["login"]) == 0
    assert TOKEN not in capsys.readouterr().out
    assert not garden.calls
    files = ["a.png", "b.png"]
    for name in files:
        Path(name).write_bytes(b"png")
    assert cli.main(["upload", *files]) == 0
    out, err = capsys.readouterr()
    assert out == f"{server}/api/blogs/images/img-1\n{server}/api/blogs/images/img-2\n"
    assert not err
    assert cli.main(["upload", "--json", *files]) == 0
    assert json.loads(capsys.readouterr().out)[1]["url"].endswith("img-4")
    assert cli.main(["upload", "a.png", "missing.png"]) == 1
    out, err = capsys.readouterr()
    assert not out and err
    assert cli.main(["moment", "hi", "-i", "a.png", "--image", "b.png", "--tag", "dp"]) == 0
    moment = json.loads(capsys.readouterr().out)
    assert moment["images"] == ["/api/blogs/images/img-6", "/api/blogs/images/img-7"]
    assert moment["tags"] == ["dp"]


def test_cli_sync_and_recreate(server, tmp_path, garden, capsys):
    file = tmp_path / "test.md"
    file.write_text("hello", encoding="utf-8")
    assert cli.main(["--url", server, "sync", str(tmp_path)]) == 0
    assert garden.posts[1]["visibility"] == "draft"
    garden.posts.clear()
    assert cli.main(["push", str(file), "--recreate"]) == 0
    assert garden.posts[1]["visibility"] == "draft"
    assert "草稿" in capsys.readouterr().err
    assert cli.main(["push", str(file), "--public"]) == 0
    assert garden.posts[1]["visibility"] == "public"
    assert cli.main(["pull", "1", "-o", "copy.md"]) == 0
    assert Path("copy.md").read_text(encoding="utf-8").endswith("hello")


def test_whitelist_runtime(client, garden, tmp_path):
    for method, path in [
        ("GET", "images/1"),
        ("GET", "profile/me"),
        ("GET", "test"),
        ("POST", "me"),
        ("PATCH", "images"),
        ("PUT", ""),
    ]:
        with pytest.raises(BlogError):
            client._request(method, path)
    for key in ("../x", "me", "overview", "api-tokens", "a/b", "%2F", "a?q", "activity", "moments"):
        with pytest.raises(BlogError):
            client.get_post(key)
    assert not garden.calls
    img = tmp_path / "a.png"
    img.write_bytes(b"image")
    client.whoami()
    client.categories()
    client.posts()
    post = client.create_post(dict(title="title", content_md="A"))
    client.get_post("1")
    client.update_post(1, dict(content_md="x", expected_updated_at=post["updated_at"]))
    client.upload(img)
    client.media()
    client.moments()
    client.create_moment("hi")
    assert [(m, p) for m, p, _ in garden.calls] == [
        ("GET", "/me"),
        ("GET", "/categories"),
        ("GET", ""),
        ("POST", ""),
        ("GET", "/1"),
        ("PATCH", "/1"),
        ("POST", "/images"),
        ("GET", "/images/mine"),
        ("GET", "/moments"),
        ("POST", "/moments"),
    ]


def test_static_authoring_boundary():
    root = Path(usst_blog_cli.__file__).parent
    routes = set()
    for path in root.glob("*.py"):
        source = path.read_text(encoding="utf-8")
        for part in (
            "/ad" + "min",
            "/auth/" + "login",
            "/moder" + "ate",
            "/api-" + "tokens",
            "DEL" + "ETE",
        ):
            assert part not in source
        for node in ast.walk(ast.parse(source)):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
                assert node.func.attr not in ("delete", "put")
                if node.func.attr == "_request":
                    routes.add(node.args[0].value)
    assert routes == {"GET", "POST", "PATCH"}


def test_no_echo_or_redirect(capsys, monkeypatch):
    calls = []

    def respond(request):
        calls.append(request.url)
        if len(calls) == 1:
            return httpx.Response(302, headers={"Location": "https://elsewhere.example"})
        return httpx.Response(200, json={"name": TOKEN})

    monkeypatch.setattr(
        cli, "BlogClient", lambda c: BlogClient(c, transport=httpx.MockTransport(respond))
    )
    for _ in range(2):
        assert cli.main(["whoami"]) == 1
        out, err = capsys.readouterr()
        assert not out and err and TOKEN not in err
    assert [str(url) for url in calls] == [BASE + "/api/blogs/me"] * 2


def test_non_authoring_files_not_sent(server, garden):
    save_config(Config(BASE, TOKEN))
    with pytest.raises(BlogError):
        mcp_server.publish_markdown_file(str(config_path()))
    with pytest.raises(BlogError):
        mcp_server.upload_local_image(str(config_path()))
    assert not garden.calls


def test_mcp_draft_and_conflict(server, garden, tmp_path):
    file = tmp_path / "post.md"
    file.write_text("A", encoding="utf-8")
    assert mcp_server.publish_markdown_file(str(file))["visibility"] == "draft"
    assert mcp_server.upsert_post("B", title="new")["visibility"] == "draft"
    with pytest.raises(BlogError, match="409"):
        mcp_server.upsert_post("C", post_id=2, expected_updated_at="stale")
    assert len(garden.writes) == 2
    mcp_server.upsert_post("C", post_id=2, expected_updated_at=garden.posts[2]["updated_at"])
    assert garden.posts[2]["content_md"] == "C"


def test_stdio_tools_and_resource(server, garden):
    async def exercise():
        params = StdioServerParameters(
            command=sys.executable, args=["-m", "usst_blog_cli.mcp_server"], env=dict(os.environ)
        )
        async with stdio_client(params) as streams, ClientSession(*streams) as session:
            await session.initialize()
            tools = (await session.list_tools()).tools
            assert len(tools) == 9 and {t.name for t in tools} == {
                "whoami",
                "list_categories",
                "list_my_posts",
                "get_post",
                "upload_local_image",
                "publish_markdown_file",
                "upsert_post",
                "list_my_media",
                "create_moment",
            }
            resources = (await session.list_resources()).resources
            assert [str(r.uri) for r in resources] == ["usst-blog://guide/authoring"]
            guide = await session.read_resource(resources[0].uri)
            assert "blog:read" in guide.contents[0].text
            result = await session.call_tool("whoami", {})
            assert "blog:write" in result.content[0].text and TOKEN not in str(result)
            result = await session.call_tool("upsert_post", {"title": "hello", "content_md": "A"})
            assert "draft" in result.content[0].text

    asyncio.run(exercise())
    assert garden.posts[1]["visibility"] == "draft"
