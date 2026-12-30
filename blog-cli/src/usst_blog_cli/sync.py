"""File synchronization. Keep the state lock through lookup, write and checkpoint."""

import hashlib
import json
import os
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

from .client import BlogClient, post_key
from .config import BlogError, atomic_write, read_json
from .markdown import (
    POST_FIELDS,
    check_length,
    confirmed_summary,
    export_markdown,
    parse_frontmatter,
    rewrite_images,
)


@contextmanager
def _locked(path):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with path.with_name(path.name + ".lock").open("a+b") as lock:
        if os.name == "nt":
            import msvcrt
            import time

            lock.seek(0)
            while True:
                try:
                    msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
                    break
                except PermissionError:
                    time.sleep(0.05)
        else:
            import fcntl

            fcntl.flock(lock, fcntl.LOCK_EX)
        yield  # closing the descriptor releases either lock, also on exceptions


class _State:
    def __init__(self, path, base, uid, file):
        self.path = path
        self.key = json.dumps([base, uid, os.path.normcase(str(file))], ensure_ascii=False)
        self.data = read_json(path)
        self.entry = self.data.get(self.key)
        if self.key in self.data and (
            not isinstance(self.entry, dict)
            or self.entry.get("status") not in ("pending_create", "synced")
        ):
            raise BlogError("同步记录损坏，请先核对本地状态")

    def save(self, **entry):
        self.data[self.key] = self.entry = entry
        atomic_write(self.path, json.dumps(self.data, indent=2, ensure_ascii=False))

    def synced(self, post):
        self.save(
            status="synced",
            post_id=post["id"],
            slug=post["slug"],
            last_synced_updated_at=post["updated_at"],
            last_synced_summary=confirmed_summary(post),
        )


def compute_post_fingerprint(
    title,
    content_md=None,
    summary_if_confirmed=None,
    category_id=None,
    tags=None,
    cover_url=None,
    visibility="draft",
    show_in_plaza=True,
    author_pinned=False,
    comments_enabled=True,
    related_contest_slug=None,
) -> str:
    """Accept either a create/detail dict or the individual managed fields."""
    if isinstance(title, dict):
        post = title
        remote = any(k in post for k in ("summary_is_auto", "summary_confirmed", "author"))
        summary = confirmed_summary(post) if remote else post.get("summary")
        return compute_post_fingerprint(
            post["title"],
            post["content_md"],
            summary,
            post.get("category", post.get("category_id")),
            post.get("tags"),
            post.get("cover_url"),
            post.get("visibility", "draft"),
            post.get("show_in_plaza", True),
            post.get("author_pinned", False),
            post.get("comments_enabled", True),
            post.get("related_contest_slug"),
        )
    # The wire category is its name. Preserve significant Markdown whitespace.
    fields = [
        title.strip(),
        content_md.replace("\r\n", "\n").replace("\r", "\n"),
        (summary_if_confirmed or "").strip(),
        str(category_id or "算法笔记").strip(),
        sorted({tag.strip() for tag in tags or []}),
        (cover_url or "").strip(),
        visibility,
        show_in_plaza,
        False if visibility == "draft" else author_pinned,
        comments_enabled,
        (related_contest_slug or "").strip(),
    ]
    return hashlib.sha256(json.dumps(fields, ensure_ascii=False).encode()).hexdigest()


def _conflict():
    raise BlogError("409 冲突，远端内容已变更或无法确认，请先 pull 合并或显式 --force 覆盖", 409)


def _owned(post, uid):
    if post.get("author", {}).get("id") != uid or post.get("can_edit") is False:
        raise BlogError("文章不属于当前用户")
    if not post.get("updated_at"):
        _conflict()


def _lookup(client, key):
    try:
        return client.get_post(key)
    except BlogError as exc:
        if exc.status != 404:
            raise
        return None


def _metadata(client, meta, remote):
    values = {k: v for k, v in meta.items() if k in POST_FIELDS or k == "summary"}
    if "cover" in meta:
        values.setdefault("cover_url", meta["cover"])
    if "summary" in values and values["summary"] is None:
        values["summary"] = ""
    if "tags" in values:
        tags = [] if values["tags"] is None else values["tags"]
        if not isinstance(tags, list) or not all(isinstance(t, str) for t in tags):
            raise BlogError("tags 必须是字符串列表")
        values["tags"] = list(dict.fromkeys(t.strip() for t in tags))
    for key in ("author_pinned", "show_in_plaza", "comments_enabled"):
        if key in values and type(values[key]) is not bool:
            raise BlogError(f"{key} 必须是布尔值")
    for key in ("title", "slug", "category", "summary", "cover_url", "related_contest_slug"):
        if key in values and values[key] is not None:
            if not isinstance(values[key], str):
                raise BlogError(f"{key} 必须是字符串")
            values[key] = values[key].strip()
    if "title" in values and not values["title"]:
        raise BlogError("文章标题不能为空")
    if "visibility" in values and values["visibility"] not in ("draft", "team", "private", "public"):
        raise BlogError("visibility 无效")
    if not values.get("slug"):
        values.pop("slug", None)
    else:
        post_key(values["slug"])
        if values["slug"].isdecimal():
            raise BlogError("slug 不能是纯数字")
    if remote is None or ("category" in values and values["category"] != remote["category"]):
        categories = client.categories()["items"]
        names = [row["name"] for row in categories if row.get("is_enabled", True)]
        if not names:
            raise BlogError("没有可用分类")
        name = values.get("category", "算法笔记" if "算法笔记" in names else names[0])
        if name not in names:
            raise BlogError("分类不存在或已停用，请用 categories 查看可用分类")
        values["category"] = name
    return values


def build_update_payload(values, remote, last_synced_summary):
    payload = dict(content_md=values["content_md"], expected_updated_at=remote["updated_at"])
    for key in POST_FIELDS:
        if key == "author_pinned" and values.get("visibility", remote.get("visibility")) == "draft":
            continue  # save_post always clears a draft's pin.
        if key in values and values[key] != remote.get(key):
            payload[key] = values[key]
    clearing_auto = values.get("summary") == "" and remote.get("summary_is_auto") is True
    if "summary" in values and values["summary"] != last_synced_summary and not clearing_auto:
        payload["summary"] = values["summary"]
    return payload


def _state_path(path):
    return Path(path).expanduser().resolve() if path else Path.home() / ".usst-blog/sync-state.json"


def pull(client: BlogClient, key, file, *, state_file=None, force=False):
    path = _state_path(state_file)
    file = Path(file).expanduser().resolve()
    with _locked(path):
        if file == path or file == path.with_name(path.name + ".lock"):
            raise BlogError("输出路径与同步状态冲突")
        if file.exists() and not force:
            raise BlogError("本地文件已存在，请选择其他路径或使用 --force 覆盖")
        uid = client.whoami()["id"]
        post = client.get_post(key)
        _owned(post, uid)
        state = _State(path, client.base, uid, file)
        atomic_write(file, export_markdown(post))
        state.synced(post)
        return {"path": str(file), "id": post["id"], "slug": post["slug"]}


def _resolve(client, state, uid, slug, force, adopt, recreate):
    """Return a verified update target or a creation slug, never both."""
    entry = state.entry
    if not entry:
        remote = _lookup(client, slug) if slug else None
        if remote is not None:
            _owned(remote, uid)
            if not adopt:
                raise BlogError("本人的同名文章已存在，请先 pull 或显式 --adopt 接管")
        return remote, slug
    if entry["status"] == "pending_create":
        pending = entry["pending_slug"]
        remote = _lookup(client, pending)
        if remote is None:
            return None, pending
        _owned(remote, uid)
        required = {*POST_FIELDS, "content_md", "summary", "summary_confirmed", "summary_is_auto"}
        if not force and (
            not required.issubset(remote)
            or remote["slug"] != pending
            or remote["summary_confirmed"] is not True
            or type(remote["summary_is_auto"]) is not bool
            or compute_post_fingerprint(remote) != entry.get("create_fingerprint")
        ):
            _conflict()
        if not force:
            state.synced(remote)
        return remote, None
    remote = _lookup(client, entry["post_id"])
    if remote is None:
        if not recreate:
            raise BlogError("远端文章不存在，请确认后使用 --recreate 重建", 404)
        return None, slug
    _owned(remote, uid)
    if remote["id"] != entry["post_id"] or (
        not force and remote["updated_at"] != entry["last_synced_updated_at"]
    ):
        _conflict()
    return remote, None


def push(
    client: BlogClient,
    file,
    *,
    state_file=None,
    visibility=None,
    force=False,
    adopt=False,
    recreate=False,
):
    path = _state_path(state_file)
    file = Path(file).expanduser().resolve()
    if file.suffix.lower() not in {".md", ".markdown"}:
        raise BlogError("请指定 Markdown 文件（.md 或 .markdown）")
    if file == path or file == path.with_name(path.name + ".lock"):
        raise BlogError("文章路径与同步状态冲突")
    with _locked(path):
        meta, text = parse_frontmatter(file.read_text(encoding="utf-8"))
        if visibility is not None:
            meta["visibility"] = visibility
        uid = client.whoami()["id"]
        state = _State(path, client.base, uid, file)
        recovering = state.entry is not None and state.entry["status"] == "pending_create"
        slug = meta.get("slug")
        if slug and (not isinstance(slug, str) or slug.strip().isdecimal()):
            raise BlogError("slug 必须是非纯数字字符串")
        remote, create_slug = _resolve(
            client, state, uid, slug.strip() if slug else None, force, adopt, recreate
        )
        values = _metadata(client, meta, remote)
        body, cover = rewrite_images(
            text, values.get("cover_url"), file.parent, client.base, client.upload
        )
        values["content_md"] = body
        if "cover_url" in values:
            values["cover_url"] = cover
        if remote is None:
            values.setdefault("title", file.stem)
            values.setdefault("visibility", "draft")
            if not create_slug or recovering:
                create_slug = create_slug or f"cli-{uuid4().hex[:16]}"
                state.save(
                    status="pending_create",
                    pending_slug=create_slug,
                    create_fingerprint=compute_post_fingerprint(values),
                )
            values["slug"] = create_slug
            post = client.create_post(values)
        else:
            previous = (state.entry or {}).get("last_synced_summary", confirmed_summary(remote))
            payload = build_update_payload(values, remote, previous)
            if (
                recovering
                and not force
                and "tags" in payload
                and sorted(payload["tags"]) == sorted(remote["tags"])
            ):
                payload.pop("tags")
            if len(payload) == 2 and body == remote["content_md"]:
                post = remote
            else:
                post = client.update_post(remote["id"], payload)
        state.synced(post)
        return {key: post[key] for key in ("id", "slug", "updated_at", "visibility")}


def upsert(client: BlogClient, content_md, metadata, post_id=None, expected_updated_at=None):
    """Direct MCP authoring uses a caller-supplied version, never implicit slug adoption."""
    check_length(content_md)
    uid = client.whoami()["id"]
    remote = None
    if post_id is not None:
        remote = client.get_post(post_id)
        _owned(remote, uid)
        if remote["updated_at"] != expected_updated_at:
            _conflict()
    values = _metadata(client, metadata, remote)
    values["content_md"] = content_md
    if remote is None:
        if not values.get("title"):
            raise BlogError("新建文章需要标题")
        values.setdefault("visibility", "draft")
        return client.create_post(values)
    return client.update_post(post_id, build_update_payload(values, remote, confirmed_summary(remote)))
