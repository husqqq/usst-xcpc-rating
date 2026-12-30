import json
import math
import os
import re
import tempfile
from dataclasses import asdict, dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

import httpx


class BlogError(Exception):
    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


def redact(text: str) -> str:
    return re.sub(r"usst_pat_\S+", "[已隐藏]", text)


def normalize_api_base(url: str) -> str:
    try:
        raw = url.strip().rstrip("/")
        parts = urlsplit(raw)
        if (
            parts.scheme in {"http", "https"}
            and parts.hostname
            and parts.username is None
            and not re.search(r"[?#\\\s\x00-\x1f]|usst_pat_", raw)
        ):
            return str(httpx.URL(raw)).rstrip("/")
    except (AttributeError, ValueError, httpx.InvalidURL):
        pass
    raise BlogError("请通过 --url 或 USST_BLOG_URL 提供有效的 HTTP(S) 站点或 API 基址")


@dataclass(frozen=True)
class Config:
    url: str
    token: str = field(repr=False)
    timeout: float = 30

    def __post_init__(self):
        object.__setattr__(self, "url", normalize_api_base(self.url))
        if not isinstance(self.token, str) or not re.fullmatch(r"usst_pat_[!-~]+", self.token):
            raise BlogError("请提供有效的个人 API 密钥（usst_pat_ 前缀，不含空白）")
        try:
            seconds = float(self.timeout)
            if seconds <= 0 or not math.isfinite(seconds):
                raise ValueError
        except (TypeError, ValueError, OverflowError):
            raise BlogError("超时秒数必须是正数") from None
        object.__setattr__(self, "timeout", seconds)


def atomic_write(path: Path, text: str):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as tmp:
            tmp.write(text.encode("utf-8"))
            tmp.flush()
            os.fsync(tmp.fileno())
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def read_json(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            raise ValueError
        return data
    except FileNotFoundError:
        return {}
    except ValueError:
        raise BlogError("本地配置或同步状态损坏，请检查 JSON 文件") from None


def config_path():
    return Path.home() / ".usst-blog" / "config.json"


def save_config(config: Config):
    atomic_write(config_path(), json.dumps(asdict(config), indent=2))


def load_config(url=None, token=None, timeout=None, *, prompt=False) -> Config:
    path = config_path()
    if os.name == "posix" and path.exists() and path.stat().st_mode & 0o077:
        raise BlogError("请先执行 chmod 600 ~/.usst-blog/config.json")
    data = read_json(path)

    def pick(key, override, default=None):
        if override is not None:
            return override
        return os.environ.get("USST_BLOG_" + key.upper(), data.get(key, default))

    secret = pick("token", token)
    if prompt and token is None and not os.environ.get("USST_BLOG_TOKEN"):
        import getpass

        secret = getpass.getpass("个人 API 密钥（输入隐藏）: ")
    return Config(pick("url", url), secret, pick("timeout", timeout, 30))
