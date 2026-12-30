import json
from pathlib import Path

import pytest

from usst_blog_cli.config import BlogError
from usst_blog_cli.markdown import (
    export_markdown,
    parse_frontmatter,
    rewrite_images,
    split_crop,
)
from usst_blog_cli.sync import push

FIXTURE = json.loads(
    (Path(__file__).resolve().parents[2] / "docs/fixtures/markdown-import-cases.json").read_text(
        encoding="utf-8"
    )
)


@pytest.mark.parametrize("case", FIXTURE["cases"], ids=lambda c: c["name"])
def test_shared_cases(case, tmp_path):
    if "error" in case:
        with pytest.raises(BlogError, match=case["error"]):
            parse_frontmatter(case["input"])
        return
    meta, body = parse_frontmatter(case["input"])
    assert meta == case["frontmatter"]
    assert body == case["body"]
    uploads = []

    def upload(path):
        uploads.append(path.relative_to(tmp_path).as_posix())
        return {"url": FIXTURE["uploadUrl"]}

    cover = meta.get("cover_url", meta.get("cover"))
    result = rewrite_images(body, cover, tmp_path, FIXTURE["apiBase"], upload)
    assert uploads == case["uploads"]
    assert result == (case["rewritten"], case["cover_url"])


@pytest.mark.parametrize("crop", ["0,0,1,1.01", "0,0,0.04,1", "0.9,0,1,1", "0,0,0.12345,1"])
def test_crop_rejected(crop):
    with pytest.raises(BlogError, match="crop"):
        split_crop("a.png#crop=" + crop)


@pytest.mark.parametrize(
    "auto,confirmed,value",
    [(True, True, "auto"), (False, False, "private"), (None, None, "hidden"), (False, True, "   ")],
)
def test_omit(auto, confirmed, value):
    text = export_markdown(
        dict(summary_is_auto=auto, summary_confirmed=confirmed, summary=value, content_md="x")
    )
    assert "# summary omitted (auto or unconfirmed)" in text
    assert "summary" not in parse_frontmatter(text)[0]


def test_roundtrip():
    fields = dict(summary='a: "b"\n---\nx', title="2026-01-01", tags=["01", "y,n", "true"])
    text = export_markdown(
        dict(**fields, summary_confirmed=True, summary_is_auto=False, content_md="正文")
    )
    assert parse_frontmatter(text) == (fields, "正文")


@pytest.mark.parametrize("source", ['<img src="x.png" alt="a">', "![a](x.png)", "![[x.png|a]]"])
def test_length_before_upload(source, tmp_path, client, garden):
    file = tmp_path / "a.md"
    (tmp_path / "x.png").write_bytes(b"test")
    # ![a](...) adds six characters around the 54-codepoint URL.
    file.write_text("---\ncover: x.png\n---\n" + "🌸" * 199941 + source, encoding="utf-8")
    with pytest.raises(BlogError, match="200,000"):
        push(client, file)
    assert not garden.writes


def test_exact_limit_and_after_upload(tmp_path, client, garden, monkeypatch):
    file = tmp_path / "a.md"
    file.write_text("🌸" * 199940 + "![a](x.png)", encoding="utf-8")
    calls = []

    def upload(path):
        calls.append(path)
        return {"url": "/api/blogs/images/" + "a" * (38 - len(calls))}

    monkeypatch.setattr(client, "upload", upload)
    with pytest.raises(BlogError, match="200,000"):
        push(client, file)
    assert len(calls) == 1 and garden.writes == []
    push(client, file)
    assert len(garden.posts[1]["content_md"]) == 200000


def test_repeated_local_and_external(tmp_path, client, garden):
    (tmp_path / "a b.png").write_bytes(b"png")
    text = '![x](a%20b.png) <img alt="A &amp; B" src="./a b.png"> ![](https://cdn.org/1)'
    body, cover = rewrite_images(text, "a b.png#crop=0,0,1,1", tmp_path, client.base, client.upload)
    assert (
        body == "![x](/api/blogs/images/img-1) ![A & B](/api/blogs/images/img-1) ![](https://cdn.org/1)"
    )
    assert cover == "/api/blogs/images/img-1#crop=0,0,1,1"
    assert len(garden.writes) == 1
