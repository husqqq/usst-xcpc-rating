import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

from usst_blog_cli.config import BlogError
from usst_blog_cli.markdown import parse_frontmatter
from usst_blog_cli.sync import compute_post_fingerprint, pull, push


@pytest.fixture
def article(tmp_path):
    file = tmp_path / "笔记.md"
    file.write_text("A", encoding="utf-8")
    return file


def entry():
    data = json.loads(Path(".usst-blog/sync-state.json").read_text(encoding="utf-8"))
    assert len(data) == 1
    return next(iter(data.values()))


def interrupt(client, garden, article, where="after"):
    garden.fail = where
    with pytest.raises(BlogError, match="请求失败"):
        push(client, article)
    garden.fail = None
    pending = entry()
    assert pending["status"] == "pending_create"
    assert re.fullmatch("cli-[a-f0-9]{16}", pending["pending_slug"])
    assert pending["pending_slug"] == garden.writes[0][2]["slug"]
    assert pending["create_fingerprint"] == compute_post_fingerprint(garden.writes[0][2])
    return pending


@pytest.mark.parametrize("edited", [True, False])
def test_recover_committed(client, garden, article, edited):
    article.write_text('---\ntags: ["y", "x"]\nauthor_pinned: true\n---\nA', encoding="utf-8")
    interrupt(client, garden, article)
    if edited:
        article.write_text("C", encoding="utf-8")
    push(client, article)
    assert garden.posts[1]["content_md"] == ("C" if edited else "A")
    assert entry()["status"] == "synced"
    assert [c[0] for c in garden.writes] == (["POST", "PATCH"] if edited else ["POST"])


def test_recover_404_refreshes_before_retry(client, garden, article):
    first = interrupt(client, garden, article, "before")
    article.write_text("C", encoding="utf-8")
    garden.fail = "after"
    with pytest.raises(BlogError):
        push(client, article)
    second = entry()
    assert first["pending_slug"] == second["pending_slug"] == garden.posts[1]["slug"]
    assert first["create_fingerprint"] != second["create_fingerprint"]
    assert second["create_fingerprint"] == compute_post_fingerprint(garden.posts[1])
    garden.fail = None
    push(client, article)
    assert len(garden.writes) == 2


def test_recovery_equivalent_tag_order_and_empty_summary(client, garden, article):
    article.write_text("---\nsummary: null\ntags: [y, x]\n---\nA", encoding="utf-8")
    interrupt(client, garden, article)
    garden.posts[1]["tags"].reverse()
    push(client, article)
    assert len(garden.writes) == 1 and entry()["status"] == "synced"


def test_invalid_title_rejected_before_upload(client, garden, article):
    article.write_text("---\ntitle: null\n---\n![](a.png)", encoding="utf-8")
    with pytest.raises(BlogError, match="标题"):
        push(client, article)
    assert not garden.writes


@pytest.mark.parametrize(
    "field,value",
    [
        ("content_md", "B"),
        ("title", "B"),
        ("category", "题解"),
        ("tags", ["changed"]),
        ("summary", "B"),
        ("cover_url", "preset:sky"),
        ("visibility", "private"),
        ("show_in_plaza", False),
        ("comments_enabled", False),
        ("related_contest_slug", "cup"),
        ("author_pinned", True),
    ],
)
def test_recovery_refuses_web_edit(client, garden, article, field, value):
    article.write_text("---\nvisibility: team\n---\nA", encoding="utf-8")
    pending = interrupt(client, garden, article)
    web = garden.posts[1]
    web.update(updated_at="vB")
    web[field] = value
    if field == "summary":
        web["summary_is_auto"] = False
    article.write_text("C", encoding="utf-8")
    with pytest.raises(BlogError, match="409.*pull.*force"):
        push(client, article)
    assert len(garden.writes) == 1 and entry() == pending
    push(client, article, force=True)
    assert garden.writes[-1] == ("PATCH", "/1", {"content_md": "C", "expected_updated_at": "vB"})


def test_recovery_incomplete_or_foreign(client, garden, article):
    interrupt(client, garden, article)
    del garden.posts[1]["comments_enabled"]
    with pytest.raises(BlogError, match="409"):
        push(client, article)
    garden.posts[1]["author"]["id"] = 3
    with pytest.raises(BlogError, match="不属于"):
        push(client, article, force=True)
    assert len(garden.writes) == 1


def test_fingerprint_normalization():
    payload = dict(title=" Title ", content_md="a\r\nb", tags=["a", "b", "b"], summary="  s ")
    remote = dict(
        title="Title",
        content_md="a\nb",
        tags=["b", "a"],
        summary="s",
        summary_confirmed=True,
        summary_is_auto=False,
        visibility="draft",
        show_in_plaza=True,
        comments_enabled=True,
        category="算法笔记",
    )
    assert compute_post_fingerprint(payload) == compute_post_fingerprint(remote)
    remote["summary_confirmed"] = False
    assert compute_post_fingerprint(payload) != compute_post_fingerprint(remote)


def test_explicit_slug_race(client, garden, article):
    article.write_text("---\nslug: test\n---\nA", encoding="utf-8")
    garden.fail = "race"
    with pytest.raises(BlogError, match="409"):
        push(client, article, force=True, adopt=True)
    assert [c[0] for c in garden.writes] == ["POST"]


def test_slug_requires_adopt_even_with_force(client, garden, article):
    article.write_text("---\nslug: test\n---\nA", encoding="utf-8")
    post = garden.seed(slug="test", content_md="remote", visibility="private")
    with pytest.raises(BlogError, match="adopt"):
        push(client, article, force=True)
    post["author"]["id"] = 8
    with pytest.raises(BlogError, match="不属于"):
        push(client, article, adopt=True)
    assert not garden.writes
    post["author"]["id"] = 7
    push(client, article, adopt=True)
    assert garden.writes == [("PATCH", "/1", dict(content_md="A", expected_updated_at="v0"))]


def test_existing_mapping_conflict_and_preservation(client, garden, article):
    push(client, article, visibility="public")
    post = garden.posts[1]
    post.update(updated_at="web", category="停用", author_pinned=True, tags=["web"])
    article.write_text("new", encoding="utf-8")
    with pytest.raises(BlogError, match="409"):
        push(client, article)
    assert len(garden.writes) == 1
    push(client, article, force=True)
    assert garden.writes[-1] == ("PATCH", "/1", dict(content_md="new", expected_updated_at="web"))
    assert post["category"] == "停用" and post["visibility"] == "public"


def test_encrypted_history_pull_edit_push(client, garden, article):
    post = garden.seed(
        is_password_protected=True,
        summary="机密",
        summary_confirmed=False,
        summary_is_auto=False,
        category="停用分类",
        visibility="team",
    )
    pull(client, "my-post", article, force=True)
    text = article.read_text(encoding="utf-8")
    assert "机密" not in text and "summary" not in parse_frontmatter(text)[0]
    assert entry()["last_synced_summary"] is None
    article.write_text(text + "B", encoding="utf-8")
    push(client, article)
    assert garden.writes == [("PATCH", "/1", dict(content_md="AB", expected_updated_at="v0"))]
    assert not post["summary_confirmed"] and post["summary"] == "机密"
    assert not any(path == "/categories" for _, path, _ in garden.calls)


def test_summary_changes_only_explicit(client, garden, article):
    garden.seed(summary_is_auto=False, summary="manual")
    pull(client, 1, article, force=True)
    assert entry()["last_synced_summary"] == "manual"
    text = article.read_text(encoding="utf-8")
    article.write_text(text + "B", encoding="utf-8")
    push(client, article)
    assert "summary" not in garden.writes[-1][2]
    article.write_text(text.replace('"manual"', '"edited"'), encoding="utf-8")
    push(client, article)
    assert garden.writes[-1][2]["summary"] == "edited"
    article.write_text(text.replace('"manual"', "null"), encoding="utf-8")
    push(client, article)
    assert garden.writes[-1][2]["summary"] == ""


def test_create_recreate_default_and_override(client, garden, article):
    push(client, article)
    assert garden.posts[1]["visibility"] == "draft"
    garden.posts.clear()
    with pytest.raises(BlogError, match="recreate"):
        push(client, article)
    push(client, article, recreate=True)
    assert garden.posts[1]["visibility"] == "draft"
    garden.posts.clear()
    push(client, article, recreate=True, visibility="team")
    assert garden.posts[1]["visibility"] == "team"


def test_concurrent_first_push(server, garden, article, tmp_path):
    garden.delay = 0.4
    state = tmp_path / "sub/state.json"
    command = [
        sys.executable,
        "-m",
        "usst_blog_cli.cli",
        "push",
        str(article),
        "--state-file",
        str(state),
    ]
    procs = [subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE) for _ in range(3)]
    for proc in procs:
        out, err = proc.communicate(timeout=30)
        assert proc.returncode == 0, err
        assert json.loads(out)["id"] == 1
    assert len(garden.writes) == 1 and garden.writes[0][0] == "POST"
    assert len(json.loads(state.read_text(encoding="utf-8"))) == 1
    assert (state.parent / "state.json.lock").exists()


def test_process_exit_after_commit_then_mcp_resume(server, garden, article):
    # Simulate losing the process, including its open lock, before checkpointing.
    program = """
import os, sys
from usst_blog_cli.client import BlogClient
from usst_blog_cli.config import load_config
from usst_blog_cli.sync import push
class Interrupted(BlogClient):
    def create_post(self, payload):
        super().create_post(payload)
        os._exit(42)
with Interrupted(load_config()) as client:
    push(client, sys.argv[1])
"""
    result = subprocess.run([sys.executable, "-c", program, str(article)], timeout=20)
    assert result.returncode == 42 and entry()["status"] == "pending_create"
    from usst_blog_cli.mcp_server import publish_markdown_file

    assert publish_markdown_file(str(article))["id"] == 1
    assert entry()["status"] == "synced"
    assert len(garden.writes) == 1


def test_mapping_key_and_atomic_failure(client, garden, article, tmp_path, monkeypatch):
    state = tmp_path / "private" / "state.json"
    push(client, article, state_file=state)
    original = state.read_bytes()
    data = json.loads(original)
    assert json.loads(next(iter(data))) == [client.base, 7, os.path.normcase(str(article.resolve()))]

    def fail_replace(src, dst):
        assert Path(src).parent == state.parent and dst == state
        raise OSError("no space")

    monkeypatch.setattr(os, "replace", fail_replace)
    second = tmp_path / "different.md"
    second.write_text("B", encoding="utf-8")
    with pytest.raises(OSError):
        push(client, second, state_file=state)
    assert state.read_bytes() == original
    assert len(garden.writes) == 1
    assert sorted(p.name for p in state.parent.iterdir()) == ["state.json", "state.json.lock"]
