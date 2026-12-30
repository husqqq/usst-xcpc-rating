import json
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx
import pytest

from usst_blog_cli.client import BlogClient
from usst_blog_cli.config import Config

TOKEN = "usst_pat_fake_test_only"
BASE = "https://example.org/blog"


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USST_BLOG_URL", BASE)
    monkeypatch.setenv("USST_BLOG_TOKEN", TOKEN)
    monkeypatch.delenv("USST_BLOG_TIMEOUT", raising=False)
    monkeypatch.setenv("NO_PROXY", "127.0.0.1,localhost")
    monkeypatch.chdir(tmp_path)


class Garden:
    def __init__(self):
        self.calls = []
        self.posts = {}
        self.fail = None
        self.delay = 0
        self.version = 0

    def seed(self, **values):
        post = dict(
            id=len(self.posts) + 1,
            slug="my-post",
            title="笔记",
            content_md="A",
            author={"id": 7},
            can_edit=True,
            summary_is_auto=True,
            summary_confirmed=True,
            summary="自动",
            category="算法笔记",
            tags=[],
            visibility="draft",
            cover_url=None,
            comments_enabled=True,
            author_pinned=False,
            related_contest_slug=None,
            show_in_plaza=True,
            updated_at="v0",
        )
        post.update(values)
        self.posts[post["id"]] = post
        return post

    def dispatch(self, req):
        assert req.headers["Authorization"] == "Bearer " + TOKEN
        assert req.url.path.startswith("/blog/api/blogs")
        path = req.url.path.removeprefix("/blog/api/blogs")
        method = req.method
        body = json.loads(req.content) if req.headers.get("content-type") == "application/json" else {}
        self.calls.append((method, path, body))
        if method == "GET":
            if path == "/me":
                return 200, {"id": 7, "scopes": ["blog:read", "blog:write", "media:write"]}
            if path == "/categories":
                return 200, {"items": [{"name": "算法笔记"}, {"name": "题解"}]}
            if path in ("", "/moments", "/images/mine"):
                if path != "/images/mine":
                    assert req.url.params["mine"] == "true"
                return 200, {"items": []}
            assert req.url.query == b"track_view=false"
            for post in self.posts.values():
                if path in ("/" + post["slug"], "/" + str(post["id"])):
                    return 200, post
            return 404, {}
        if method == "POST" and path == "/images":
            assert b'name="file"' in req.content
            index = sum(p == path for _, p, _ in self.calls)
            return 201, {"url": f"/api/blogs/images/img-{index}", "deduplicated": False}
        if method == "POST" and path == "/moments":
            return 201, body
        if method == "POST" and path == "":
            if self.fail == "race":
                return 409, {}
            if self.fail == "before":
                raise httpx.ReadTimeout("timeout")
            time.sleep(self.delay)
            if any(p["slug"] == body.get("slug") for p in self.posts.values()):
                return 409, {}
            post = self.seed()
            status = 201
        else:
            assert method == "PATCH" and path[1:].isdecimal()
            post = self.posts[int(path[1:])]
            if body.get("expected_updated_at") != post["updated_at"]:
                return 409, {}
            status = 200
        post.update(body)
        if "summary" in body:
            post.update(summary_confirmed=True, summary_is_auto=not body["summary"])
        if post["visibility"] == "draft":
            post["author_pinned"] = False
        self.version += 1
        post.update(updated_at=f"v{self.version}")
        if self.fail == "after":
            raise httpx.ReadTimeout("timeout")
        return status, post

    def handle(self, req):
        status, data = self.dispatch(req)
        return httpx.Response(status, json=data)

    @property
    def writes(self):
        return [c for c in self.calls if c[0] != "GET"]


@pytest.fixture
def garden():
    return Garden()


@pytest.fixture
def client(garden):
    with BlogClient(Config(BASE, TOKEN), transport=httpx.MockTransport(garden.handle)) as c:
        yield c


@pytest.fixture
def server(garden, monkeypatch):
    class Handler(BaseHTTPRequestHandler):
        def serve(self):
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            request = httpx.Request(
                self.command, "http://localhost" + self.path, headers=dict(self.headers), content=body
            )
            status, data = garden.dispatch(request)
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(data).encode())

        do_GET = do_POST = do_PATCH = serve

        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as httpd:
        monkeypatch.setenv("USST_BLOG_URL", f"http://127.0.0.1:{httpd.server_port}/blog")
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            yield os.environ["USST_BLOG_URL"]
        finally:
            httpd.shutdown()
            thread.join()
