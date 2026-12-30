"""Only the authoring API. Never follow redirects or reflect raw errors."""

import re
from contextlib import AbstractContextManager
from pathlib import Path
from urllib.parse import urlsplit

import httpx

from .config import BlogError, Config

IMAGE_PATH = re.compile(r"/api/blogs/images/[A-Za-z0-9_-]{1,36}")
_RESERVED = set(
    "me api-tokens overview random activity new mine u images authors comments "
    "moments profile archives categories tags about music bangumi settings studio "
    "login site-config notifications analytics admin".split()
)


def post_key(value: str | int) -> str:
    key = str(value)
    if not re.fullmatch(r"[\w-]{1,160}", key) or key.lower() in _RESERVED or "usst_pat_" in key:
        raise BlogError("文章标识无效或为保留词")
    return key


class BlogClient(AbstractContextManager):
    def __init__(self, config: Config, *, transport=None):
        self.base = config.url
        self._token = config.token
        self._http = httpx.Client(
            timeout=config.timeout,
            headers={"Authorization": "Bearer " + config.token},
            follow_redirects=False,
            transport=transport,
        )

    def __exit__(self, *args):
        self._http.close()

    def _request(self, method, path="", *, params=None, json=None, files=None):
        if method == "GET":
            if path not in {"", "me", "categories", "images/mine", "moments"}:
                post_key(path)
                if params != {"track_view": False}:
                    raise BlogError("文章详情必须关闭浏览计数")
        elif not (
            (method == "POST" and path in {"", "images", "moments"})
            or (method == "PATCH" and re.fullmatch(r"[1-9][0-9]*", path))
        ):
            raise BlogError("不支持的博客请求")
        # Use the exact collection URL without a trailing slash (FastAPI redirects).
        url = self.base + "/api/blogs" + ("/" + path if path else "")
        try:
            response = self._http.request(method, url, params=params, json=json, files=files)
        except httpx.HTTPError:
            raise BlogError("请求失败，请检查网络、超时与 API 基址") from None
        code = response.status_code
        if not response.is_success:
            scope = (
                "blog:read" if method == "GET" else "media:write" if path == "images" else "blog:write"
            )
            reason = {
                401: "个人 API 密钥无效、已过期或被吊销，请重新配置",
                403: f"权限不足，请确认文章归属并检查密钥 Scope 是否包含 {scope}",
                404: "文章不存在或不可见",
                409: "冲突，slug 已存在或文章已更新，请先 pull 核对",
                413: "图片过大或图床配额已满",
                422: "字段校验失败，请核对分类、标签、可见性和长度",
            }.get(code, "请求失败，请检查站点配置和输入")
            raise BlogError(f"HTTP {code} {reason}", code)
        try:
            result = response.json()
        except ValueError:
            raise BlogError("无效的 API 响应，请检查基址") from None
        rendered = str(result)
        if (
            not isinstance(result, dict)
            or self._token in rendered
            or re.search(r"usst_pat_[\w-]+", rendered)
        ):
            raise BlogError("API 响应异常")
        return result

    def whoami(self):
        return self._request("GET", "me")

    def categories(self):
        return self._request("GET", "categories")

    def posts(self, page=1, page_size=20):
        return self._request("GET", params=dict(mine=True, page=page, page_size=page_size))

    def get_post(self, key):
        return self._request("GET", post_key(key), params={"track_view": False})

    def create_post(self, payload):
        return self._request("POST", json={"visibility": "draft", **payload})

    def update_post(self, post_id, payload):
        if type(post_id) is not int or post_id < 1 or not payload.get("expected_updated_at"):
            raise BlogError("更新需要文章 ID 和版本时间")
        return self._request("PATCH", str(post_id), json=payload)

    def upload(self, path):
        if str(path).startswith("file://"):
            uri = urlsplit(str(path))
            if uri.netloc and uri.netloc != "localhost":
                raise BlogError("只支持本地图片文件")
            from urllib.request import url2pathname

            path = url2pathname(uri.path)
        path = Path(path).expanduser()
        if path.resolve().suffix.lower() not in {".png", ".jpg", ".jpeg", ".webp", ".gif"}:
            raise BlogError("只支持 PNG、JPG、WebP 和 GIF 图片")
        if not path.is_file() or path.stat().st_size > 10 * 1024 * 1024:
            raise BlogError("图片不存在或超过 10 MiB")
        with path.open("rb") as stream:
            result = self._request("POST", "images", files={"file": (path.name, stream)})
        if not IMAGE_PATH.fullmatch(result.get("url", "")):
            raise BlogError("图床返回的路径无效")
        return {**result, "absolute_url": self.base + result["url"]}

    def media(self, page=1, page_size=20):
        return self._request("GET", "images/mine", params=dict(page=page, page_size=page_size))

    def moments(self, page=1, page_size=20):
        return self._request("GET", "moments", params=dict(mine=True, page=page, page_size=page_size))

    def create_moment(self, content, images=(), visibility="public", tags=(), mood=None):
        if len(images) > 9 or not 1 <= len(content.strip()) <= 2000:
            raise BlogError("杂谈需 1 至 2000 字，最多 9 张图片")
        urls = [self.upload(p)["url"] for p in images]
        return self._request(
            "POST",
            "moments",
            json=dict(content=content, images=urls, visibility=visibility, tags=tags, mood=mood),
        )
