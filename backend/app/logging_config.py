"""Application logging, request correlation and bounded log inspection."""

from __future__ import annotations

from collections import deque
from collections.abc import Sequence
from contextvars import ContextVar
from dataclasses import dataclass
import errno
from ipaddress import ip_address
import json
import logging
import os
import re
import stat
import sys
from time import perf_counter
import traceback
from uuid import uuid4

from loguru import logger
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.config import Settings
from app.security import decode_access_token

request_id_ctx: ContextVar[str] = ContextVar("request_id", default="-")
actor_ctx: ContextVar[str] = ContextVar("actor", default="-")


@dataclass
class _RequestActor:
    # FastAPI copies context into sync worker threads. Share DB updates with
    # the endpoint and final access log via a fresh object for each request.
    value: str = "-"


_request_actor: ContextVar[_RequestActor | None] = ContextVar("request_actor", default=None)
_JWT = re.compile(r"eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+")
_FORMAT = (
    "<green>{time:YYYY-MM-DD HH:mm:ss.SSS Z}</green> | <level>{level: <8}</level> | "
    "<cyan>{extra[request_id]}</cyan> | <magenta>{extra[actor]}</magenta> | {name}:{line} | <level>{message}</level>"
)


def _clean_actor(value: str | None) -> str:
    if not isinstance(value, str):
        return ""
    clean = "".join(c for c in value if c.isprintable() and c != "|").strip()
    return _JWT.sub("[redacted]", clean)


def format_actor(display_name: str | None, student_id: str | None, username: str | None = None) -> str:
    name = _clean_actor(display_name)
    identifier = _clean_actor(student_id) or _clean_actor(username)
    return f"{name}({identifier})" if name and identifier else identifier or name or "-"


def get_request_actor() -> str:
    shared = _request_actor.get()
    return shared.value if shared else actor_ctx.get()


def set_request_actor(actor: str) -> None:
    actor_ctx.set(actor)
    shared = _request_actor.get()
    if shared:
        shared.value = actor


def set_request_actor_from_user(user) -> str:
    actor = format_actor(user.display_name, user.student_id, user.username)
    set_request_actor(actor)
    return actor


def _client_ip(scope: Scope, headers: Headers) -> str:
    peer = scope["client"][0] if scope.get("client") else "-"
    if peer in {"127.0.0.1", "::1", "localhost"}:
        for value in (headers.get("x-real-ip", ""), headers.get("x-forwarded-for", "").partition(",")[0]):
            candidate = value.strip(" ")
            if not re.fullmatch(r"[0-9a-fA-F:.]{1,64}", candidate):
                continue
            try:
                ip_address(candidate)
            except ValueError:
                continue
            return candidate
    return peer


def get_request_id() -> str:
    return request_id_ctx.get()


def _trace(exc: BaseException) -> str:
    # Exception text, source lines and locals can contain request bodies or SQL parameters.
    frames = "".join(
        f'  File "{frame.f_code.co_filename}", line {line}, in {frame.f_code.co_name}\n'
        for frame, line in traceback.walk_tb(exc.__traceback__)
    )
    return f"Traceback (most recent call last):\n{frames}{type(exc).__name__}"


def _safe_record(record: dict) -> None:
    # Paths, usernames and correlation IDs are also untrusted input.
    extra = record["extra"]
    if extra.get("actor", "-") == "-":
        extra["actor"] = get_request_actor()
    extra["actor"] = _clean_actor(extra["actor"]) or "-"
    record["message"] = _JWT.sub("[redacted]", record["message"])
    for key, value in record["extra"].items():
        if isinstance(value, str):
            record["extra"][key] = _JWT.sub("[redacted]", value)
    if record["exception"]:
        exc = record["exception"].value
        if exc is not None:
            record["message"] += "\n" + _trace(exc)
        record["exception"] = None


class InterceptHandler(logging.Handler):
    def emit(self, record: logging.LogRecord) -> None:
        # Uvicorn's native access line includes the raw query and precedes our summary.
        if record.name == "uvicorn.access" and get_request_id() != "-":
            return
        exc = record.exc_info[1] if record.exc_info else None
        if record.name == "uvicorn.error" and getattr(exc, "_access_logged", False):
            return
        try:
            level = logger.level(record.levelname).name
        except ValueError:
            level = record.levelno
        message = record.getMessage()
        if record.name == "uvicorn.access":
            message = re.sub(r"\?\S+", "?[redacted]", message)
        if exc:
            message += "\n" + _trace(exc)
        frame = sys._getframe()
        depth = 0
        while frame and (depth == 0 or frame.f_code.co_filename == logging.__file__):
            frame = frame.f_back
            depth += 1
        logger.opt(depth=depth).log(level, message)


def setup_logging(settings: Settings) -> None:
    logger.remove()
    logger.configure(extra={"request_id": "-", "actor": "-"}, patcher=_safe_record)
    serialize = settings.log_format == "json"
    level = settings.log_level.upper()
    common = dict(format=_FORMAT, serialize=serialize, diagnose=False, backtrace=True)
    logger.add(sys.stderr, level=level, colorize=not serialize and sys.stderr.isatty(), **common)
    if settings.log_to_file:
        directory = settings.log_path
        directory.mkdir(parents=True, exist_ok=True)
        options = dict(**common, rotation=settings.log_rotation, compression="gz",
                       encoding="utf-8", enqueue=True)
        logger.add(directory / "app.log", level=level, retention=settings.log_retention, **options)
        logger.add(directory / "error.log", level="WARNING", retention=settings.log_error_retention, **options)

    root = logging.getLogger()
    root.handlers = [InterceptHandler()]
    root.setLevel(min(logger.level(level).no, logging.WARNING))
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access", "fastapi", "alembic"):
        target = logging.getLogger(name)
        target.disabled = False
        target.handlers.clear()
        target.setLevel(logging.NOTSET)
        target.propagate = True
    # HTTP client debug and request lines can include credentials and full URLs.
    for name in ("httpx", "httpcore"):
        logging.getLogger(name).setLevel(logging.WARNING)


class RequestLoggingMiddleware:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = Headers(scope=scope)
        supplied = headers.get("x-request-id", "")
        valid = re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}", supplied)
        request_id = supplied if valid and not _JWT.search(supplied) else uuid4().hex[:12]
        started = perf_counter()
        status = 500

        async def send_response(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                MutableHeaders(scope=message)["X-Request-ID"] = request_id
            await send(message)

        token = request_id_ctx.set(request_id)
        actor_token = actor_ctx.set("-")
        shared_token = _request_actor.set(_RequestActor())
        try:
            scheme, _, bearer = headers.get("authorization", "").partition(" ")
            if scheme.lower() == "bearer" and bearer:
                try:
                    payload = decode_access_token(bearer)
                    set_request_actor(format_actor(
                        payload.get("display_name"), payload.get("student_id"), payload.get("username")
                    ))
                except Exception:
                    pass  # Authentication is enforced only by route dependencies.
            with logger.contextualize(request_id=request_id):
                failure = ""
                try:
                    await self.app(scope, receive, send_response)
                except Exception as exc:
                    failure = "\n" + _trace(exc)
                    exc._access_logged = True
                    raise
                finally:
                    path = scope["path"]
                    if failure or status >= 500:
                        level = "ERROR"
                    elif status >= 400:
                        level = "WARNING"
                    else:
                        level = "DEBUG" if path in {"/api/health", "/api/admin/logs"} else "INFO"
                    logger.log(
                        level,
                        "{method} {path!r} query={has_query} status={status} duration_ms={duration_ms} client={client}{}",
                        failure, method=scope["method"], path=path, has_query=bool(scope["query_string"]),
                        status=status, duration_ms=round((perf_counter() - started) * 1000, 2),
                        client=_client_ip(scope, headers),
                    )
        finally:
            _request_actor.reset(shared_token)
            actor_ctx.reset(actor_token)
            request_id_ctx.reset(token)


def _line_level(line: str) -> str:
    if line.startswith("{"):
        try:
            return json.loads(line)["record"]["level"]["name"]
        except (ValueError, KeyError, TypeError):
            return ""
    return line.partition("|")[2].partition("|")[0].strip()


def _open_log(path: str, flags: int) -> int:
    # Windows lacks O_NOFOLLOW. Verify file identity before reading the descriptor.
    before = os.lstat(path) if os.name == "nt" else None
    if before is not None and not stat.S_ISREG(before.st_mode):
        raise FileNotFoundError(errno.ENOENT, "Not a regular file", path)
    fd = os.open(path, flags if before is not None else flags | os.O_NOFOLLOW | os.O_NONBLOCK)
    opened = os.fstat(fd)
    if not stat.S_ISREG(opened.st_mode) or (before is not None and not os.path.samestat(before, opened)):
        os.close(fd)
        raise FileNotFoundError(errno.ENOENT, "Not a regular file", path)
    return fd


def read_log_tail(
    settings: Settings, channel: str, limit: int, level: str | None, search: str | None,
    exclude: str | Sequence[str] | None = None,
) -> dict:
    path = settings.log_path / ("error.log" if channel == "error" else "app.log")
    matches = deque(maxlen=limit)
    count = 0
    needle = search.casefold() if search else ""
    patterns = [exclude] if isinstance(exclude, str) else exclude or ()
    exclude_terms = {
        term.strip().casefold()
        for pattern in patterns
        for term in re.split(r"[,，\r\n]", pattern)
        if term.strip()
    }
    expected = level.upper() if level else None
    try:
        # Only open the active regular log, never follow a replacement symlink.
        with open(path, encoding="utf-8", errors="replace", opener=_open_log) as stream:
            for line in stream:
                if needle or exclude_terms:
                    lowered = line.casefold()
                    if needle and needle not in lowered:
                        continue
                    if exclude_terms and any(term in lowered for term in exclude_terms):
                        continue
                if expected and _line_level(line) != expected:
                    continue
                count += 1
                matches.append(line.rstrip("\r\n"))
    except OSError as exc:
        if exc.errno not in (errno.ENOENT, errno.ELOOP, errno.ENOTDIR):
            raise
        return dict(channel=channel, file_exists=False, total_matched=0, lines=[])
    return dict(channel=channel, file_exists=True, total_matched=count, lines=list(matches))
