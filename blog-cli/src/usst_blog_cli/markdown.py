"""Shared Frontmatter subset and lossless edits of image spans outside code."""

import json
import re
from dataclasses import dataclass
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

import yaml

from .client import IMAGE_PATH
from .config import BlogError

POST_FIELDS = (
    "title",
    "slug",
    "category",
    "tags",
    "cover_url",
    "visibility",
    "show_in_plaza",
    "author_pinned",
    "comments_enabled",
    "related_contest_slug",
)


def _scalar(node):
    if not isinstance(node, yaml.ScalarNode):
        raise BlogError("Frontmatter 不支持嵌套对象或列表")
    if node.style is None:
        value = node.value.lower()
        if value in ("null", "~", ""):
            return None
        if value in ("true", "false"):
            return value == "true"
    return node.value


def parse_frontmatter(text: str) -> tuple[dict, str]:
    text = text.removeprefix("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    start = re.match(r"---[ \t]*(?:\n|$)", text)
    if not start:
        return {}, text
    end = re.compile(r"^---[ \t]*(?:\n|$)", re.M).search(text, start.end())
    if not end:
        raise BlogError("Frontmatter 未闭合")
    raw = text[start.end() : end.start()]
    meta = {}
    try:
        for token in yaml.scan(raw):
            if isinstance(token, (yaml.AnchorToken, yaml.AliasToken, yaml.TagToken)):
                raise BlogError("Frontmatter 不支持锚点、别名或 YAML 类型标记")
        root = yaml.compose(raw, Loader=yaml.BaseLoader)
        if root is not None and not isinstance(root, yaml.MappingNode):
            raise BlogError("Frontmatter 顶层必须是键值对")
        for key, node in root.value if root else []:
            name = _scalar(key)
            if not isinstance(name, str) or name in meta:
                raise BlogError("Frontmatter 字段无效或重复")
            meta[name] = (
                [_scalar(v) for v in node.value]
                if isinstance(node, yaml.SequenceNode)
                else _scalar(node)
            )
    except (yaml.YAMLError, RecursionError):
        raise BlogError("Frontmatter YAML 格式错误") from None
    return meta, text[end.end() :]


def confirmed_summary(post: dict) -> str | None:
    if post.get("summary_is_auto") is False and post.get("summary_confirmed") is True:
        return (post.get("summary") or "").strip() or None
    return None


def export_markdown(post: dict) -> str:
    # JSON scalars and arrays keep commas, colons and boolean-looking strings
    # unambiguous for both the Python and browser parsers.
    fields = {k: post[k] for k in POST_FIELDS if k in post}
    summary = confirmed_summary(post)
    if summary:
        fields["summary"] = summary
    lines = [f"{k}: {json.dumps(v, ensure_ascii=False)}" for k, v in fields.items()]
    if not summary:
        lines.append("# summary omitted (auto or unconfirmed)")
    return "---\n" + "\n".join(lines) + "\n---\n" + post["content_md"]


def split_crop(value: str) -> tuple[str, str]:
    base, marker, coords = value.rpartition("#crop=")
    if not marker:
        return value, ""
    parts = coords.split(",")
    if len(parts) == 4 and all(re.fullmatch(r"0(?:\.[0-9]{1,4})?|1(?:\.0{1,4})?", n) for n in parts):
        x, y, w, h = map(float, parts)
        if x < 1 and y < 1 and min(w, h) >= 0.05 and x + w <= 1.0005 and y + h <= 1.0005:
            return base, marker + coords
    raise BlogError("封面 #crop 坐标格式错误或越界")


def _inline_prose(text, start, end):
    # Pair identical backtick runs, including runs separated by soft line breaks.
    matches = list(re.compile(r"`+").finditer(text, start, end))
    following = {}
    last = {}
    for run in reversed(matches):
        size = run.end() - run.start()
        following[run.start()] = last.get(size)
        last[size] = run.end()
    for run in matches:
        close = following[run.start()]
        if run.start() >= start and close and not text.endswith("\\", 0, run.start()):
            yield start, run.start()
            start = close
    yield start, end


def _prose(text):
    fence = None
    start = pos = 0
    for line in text.splitlines(keepends=True):
        stop = pos + len(line)
        if fence:
            if fence.fullmatch(line.rstrip("\n")):
                fence = None
            start = stop
        else:
            match = re.match(r" {0,3}(`{3,}|~{3,})", line)
            if match or line.startswith(("    ", "\t")) or not line.strip():
                yield from _inline_prose(text, start, pos)
                start = stop
                if match:
                    mark = match[1]
                    fence = re.compile(r" {0,3}" + mark + mark[0] + r"*[ \t]*")
        pos = stop
    yield from _inline_prose(text, start, len(text))


@dataclass(frozen=True)
class Image:
    start: int
    end: int
    src: str
    alt: str
    title: str = ""

    def render(self, url):
        title = ' "' + self.title.replace('"', r"\"") + '"' if self.title else ""
        return f"![{self.alt}]({url}{title})"


class _ImgTag(HTMLParser):
    attrs = None

    def handle_starttag(self, tag, attrs):
        if tag == "img":
            self.attrs = dict(attrs)


_OPEN = re.compile(
    r"""(?<!\\)(?:!\[\[([^\n\]]+)\]\]|!\[((?:\\.|[^\]\\\n])*)\]\(|<img\b(?:[^>"']|"[^"]*"|'[^']*')*>)""",
    re.I,
)


def _destination(text, start, end):
    depth = 1
    quote = ""
    angle = text.startswith("<", start)
    for i in range(start, end):
        ch = text[i]
        if ch == "\n":
            break
        if i > start and text[i - 1] == "\\":
            continue
        if angle:
            angle = ch != ">"
        elif quote:
            if ch == quote:
                quote = ""
        elif ch in "\"'" and i > start and text[i - 1].isspace():
            quote = ch
        elif ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                raw = text[start:i].strip()
                title = re.search(r"""\s+(["'])(.*)\1$""", raw)
                if title:
                    raw = raw[: title.start()].rstrip()
                if raw.startswith("<") and raw.endswith(">"):
                    raw = raw[1:-1]
                return i + 1, re.sub(r"\\([() ])", r"\1", raw), title[2] if title else ""


def find_images(text: str):
    for pos, end in _prose(text):
        while match := _OPEN.search(text, pos, end):
            pos = match.end()
            if match[1]:
                src, _, alt = match[1].partition("|")
                yield Image(match.start(), pos, src, alt)
            elif match[2] is not None:
                dest = _destination(text, pos, end)
                if dest:
                    pos, src, title = dest
                    yield Image(match.start(), pos, src, match[2], title)
            else:
                parser = _ImgTag()
                parser.feed(match[0])
                attrs = parser.attrs or {}
                if attrs.get("src"):
                    alt = re.sub(r"([\\\[\]])", r"\\\1", attrs.get("alt") or "")
                    yield Image(match.start(), pos, attrs["src"], alt, attrs.get("title") or "")


def check_length(text: str):
    if len(text) > 200_000:
        raise BlogError("正文超过 200,000 个 Unicode 码点")


def _source(src: str, base: str, directory: Path):
    src = src.strip()
    if re.match(r"^[A-Za-z]:[/\\]", src):
        return Path(src).resolve()
    url = urlsplit(src)
    if url.scheme == "file" and url.netloc in ("", "localhost"):
        from urllib.request import url2pathname

        return Path(url2pathname(url.path)).resolve()
    site = urlsplit(base)
    path = url.path
    if not url.netloc or (url.scheme.lower(), url.netloc.lower()) == (site.scheme, site.netloc):
        if path.startswith(site.path + "/api/"):
            path = path[len(site.path) :]
        if IMAGE_PATH.fullmatch(path) and not url.query and not url.fragment:
            return path
    if url.scheme or url.netloc or src.startswith("#"):
        return src
    return (directory / unquote(src)).resolve()


def rewrite_images(text: str, cover: str | None, directory: Path, base: str, upload):
    refs = [(img, _source(img.src, base, directory)) for img in find_images(text)]
    value, crop = split_crop(cover.strip()) if cover else ("", "")
    target = _source(value, base, directory) if value else None
    urls = {p: "/api/blogs/images/" + "0" * 36 for _, p in refs if isinstance(p, Path)}
    if isinstance(target, Path):
        urls[target] = "/api/blogs/images/" + "0" * 36

    def render():
        pieces = []
        start = 0
        for img, source in refs:
            if isinstance(source, Path):
                source = urls[source]
            elif not IMAGE_PATH.fullmatch(source):
                continue
            pieces.extend((text[start : img.start], img.render(source)))
            start = img.end
        pieces.append(text[start:])
        result = "".join(pieces)
        check_length(result)
        return result

    content = render()
    if urls:
        for path in urls:
            urls[path] = upload(path)["url"]
        content = render()
    if isinstance(target, Path):
        target = urls[target]
    return content, target + crop if target else None
