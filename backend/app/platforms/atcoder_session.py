"""AtCoder REVEL_SESSION storage, validation, and automatic cookie renewal."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
import re
from typing import Literal
from urllib.parse import unquote

import httpx
from loguru import logger
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import SessionLocal
from app.models import SystemSetting, utcnow

ATCODER_SESSION_KEY = "atcoder_revel_session"
ATCODER_SETTINGS_URL = "https://atcoder.jp/settings"
ATCODER_EXPIRED_MSG = "REVEL_SESSION 已失效或已过期，请重新登录 AtCoder 更新 Cookie"
ATCODER_USER_AGENT = "USST-XCPC-Rating/1.0 (AtCoder sync)"

_SET_COOKIE_RE = re.compile(r"(?:^|,\s*)REVEL_SESSION=([^;\r\n]+)")


def normalize_revel_session(raw: str | None) -> str | None:
    """Extract a clean REVEL_SESSION cookie value from raw or header-formatted input."""
    if not raw:
        return None
    value = raw.strip().strip('"').strip("'").strip()
    if not value:
        return None
    if value.lower().startswith("cookie:"):
        value = value.split(":", 1)[1].strip()
    if "REVEL_SESSION=" in value:
        match = re.search(r"REVEL_SESSION=([^;\s]+)", value)
        value = match[1] if match else ""
    else:
        value = value.split(";", 1)[0].strip()
    return value or None


def parse_revel_session_fields(value: str | None) -> dict[str, str]:
    """Decode AtCoder's Revel session cookie key-value pairs without validating HMAC."""
    normalized = normalize_revel_session(value)
    if not normalized or "-" not in normalized:
        return {}
    _, payload = normalized.split("-", 1)
    decoded = unquote(payload)
    fields: dict[str, str] = {}
    for segment in decoded.split("\x00"):
        if ":" not in segment:
            continue
        key, val = segment.split(":", 1)
        if key:
            fields[key] = val
    return fields


def is_authenticated_revel_session(value: str | None) -> bool:
    """Return True only when a REVEL_SESSION contains an active logged-in session."""
    fields = parse_revel_session_fields(value)
    return bool(fields.get("SessionKey") and (fields.get("UserScreenName") or fields.get("UserName")))


def extract_revel_session_handle(value: str | None) -> str | None:
    fields = parse_revel_session_fields(value)
    return (fields.get("UserScreenName") or fields.get("UserName") or "").strip() or None


def _extract_response_revel_session(response: httpx.Response) -> str | None:
    cookie_val = response.cookies.get("REVEL_SESSION")
    if cookie_val:
        return normalize_revel_session(cookie_val)
    for header in response.headers.get_list("set-cookie"):
        match = _SET_COOKIE_RE.search(header)
        if match:
            return normalize_revel_session(match[1])
    return None


def _is_login_redirect(response: httpx.Response) -> bool:
    if response.status_code in (301, 302, 303, 307, 308):
        location = response.headers.get("location") or ""
        if "/login" in location.lower():
            return True
    if response.url and response.url.path.rstrip("/").lower() == "/login":
        return True
    for hist in response.history:
        location = hist.headers.get("location") or ""
        if "/login" in location.lower():
            return True
    return False


@dataclass
class AtCoderSessionHandle:
    """Mutable per-sync handle that carries REVEL_SESSION and captures auto-renewals."""

    token: str | None = None
    source: Literal["db", "env", "none"] = "none"
    expired: bool = False
    on_renew: Callable[[str], None] | None = None
    on_expire: Callable[[str], None] | None = None

    @property
    def active(self) -> bool:
        return bool(self.token) and not self.expired

    def headers(self) -> dict[str, str]:
        if not self.active:
            return {}
        return {"Cookie": f"REVEL_SESSION={self.token}"}

    def handle_response(self, response: httpx.Response) -> bool:
        """Return False if AtCoder rejected the session; otherwise capture renewed cookies."""
        if _is_login_redirect(response):
            if not self.expired:
                self.expired = True
                logger.warning("AtCoder REVEL_SESSION rejected (redirected to /login)")
                if self.on_expire:
                    self.on_expire(ATCODER_EXPIRED_MSG)
            return False

        if 200 <= response.status_code < 300:
            renewed = _extract_response_revel_session(response)
            if renewed and is_authenticated_revel_session(renewed) and renewed != self.token:
                self.token = renewed
                if self.on_renew:
                    self.on_renew(renewed)
        return True


def _parse_iso(raw: str | None) -> datetime | None:
    if not raw:
        return None
    try:
        return datetime.fromisoformat(raw)
    except ValueError:
        return None


def _read_db_record(db: Session) -> dict:
    row = db.get(SystemSetting, ATCODER_SESSION_KEY)
    if row and isinstance(row.value_json, dict):
        return row.value_json
    return {}


def get_atcoder_session_status(db: Session) -> dict:
    """Return non-sensitive AtCoder REVEL_SESSION status metadata for admin UI."""
    record = _read_db_record(db)
    db_token = normalize_revel_session(record.get("revel_session"))
    env_token = normalize_revel_session(get_settings().atcoder_revel_session)

    if db_token:
        source: Literal["db", "env", "none"] = "db"
        token = db_token
        status = record.get("status") if record.get("status") in ("active", "expired") else "active"
        last_error = record.get("last_error")
    elif env_token:
        source = "env"
        token = env_token
        if record.get("env_failed_handle") == extract_revel_session_handle(env_token) and record.get("status") == "expired":
            status = "expired"
            last_error = record.get("last_error")
        else:
            status = "active"
            last_error = None
    else:
        source = "none"
        token = None
        status = "unconfigured"
        last_error = None

    return {
        "configured": bool(token),
        "source": source,
        "status": status,
        "account_handle": extract_revel_session_handle(token),
        "updated_at": _parse_iso(record.get("updated_at")),
        "last_verified_at": _parse_iso(record.get("last_verified_at")),
        "last_error": last_error,
    }


def persist_renewed_atcoder_session(new_token: str) -> None:
    """Persist a renewed authenticated REVEL_SESSION in an isolated transaction."""
    normalized = normalize_revel_session(new_token)
    if not normalized or not is_authenticated_revel_session(normalized):
        return
    now_iso = utcnow().isoformat()
    try:
        with SessionLocal() as db:
            row = db.get(SystemSetting, ATCODER_SESSION_KEY, with_for_update=True)
            payload = dict(row.value_json) if row and isinstance(row.value_json, dict) else {}
            payload.update(
                revel_session=normalized,
                status="active",
                updated_at=now_iso,
                last_verified_at=now_iso,
                last_error=None,
            )
            payload.pop("env_failed_handle", None)
            if row is None:
                db.add(SystemSetting(key=ATCODER_SESSION_KEY, value_json=payload))
            else:
                row.value_json = payload
            db.commit()
    except Exception:
        logger.warning("Failed to persist renewed AtCoder REVEL_SESSION")


def mark_atcoder_session_expired(reason: str, *, failed_token: str | None = None) -> None:
    """Mark the stored AtCoder REVEL_SESSION as expired without wiping its handle metadata."""
    now_iso = utcnow().isoformat()
    try:
        with SessionLocal() as db:
            row = db.get(SystemSetting, ATCODER_SESSION_KEY, with_for_update=True)
            payload = dict(row.value_json) if row and isinstance(row.value_json, dict) else {}
            db_token = normalize_revel_session(payload.get("revel_session"))
            # Avoid marking a freshly updated session as expired from a stale worker.
            if db_token and failed_token and db_token != failed_token:
                return
            payload.update(status="expired", last_error=reason, updated_at=now_iso)
            if not db_token and failed_token:
                payload["env_failed_handle"] = extract_revel_session_handle(failed_token)
            if row is None:
                db.add(SystemSetting(key=ATCODER_SESSION_KEY, value_json=payload))
            else:
                row.value_json = payload
            db.commit()
    except Exception:
        logger.warning("Failed to mark AtCoder REVEL_SESSION expired")


def load_atcoder_session(db: Session | None = None) -> AtCoderSessionHandle:
    """Load the active REVEL_SESSION (DB first, then env var) with auto-renewal callbacks."""
    record: dict = {}
    if db is not None:
        record = _read_db_record(db)

    db_token = normalize_revel_session(record.get("revel_session"))
    env_token = normalize_revel_session(get_settings().atcoder_revel_session)

    if db_token:
        if record.get("status") == "expired":
            return AtCoderSessionHandle(token=None, source="db", expired=True)
        return AtCoderSessionHandle(
            token=db_token,
            source="db",
            on_renew=persist_renewed_atcoder_session,
            on_expire=lambda reason, tok=db_token: mark_atcoder_session_expired(reason, failed_token=tok),
        )

    if env_token:
        if (
            record.get("status") == "expired"
            and record.get("env_failed_handle") == extract_revel_session_handle(env_token)
        ):
            return AtCoderSessionHandle(token=None, source="env", expired=True)
        return AtCoderSessionHandle(
            token=env_token,
            source="env",
            on_renew=persist_renewed_atcoder_session if db is not None else None,
            on_expire=(
                (lambda reason, tok=env_token: mark_atcoder_session_expired(reason, failed_token=tok))
                if db is not None
                else None
            ),
        )

    return AtCoderSessionHandle(token=None, source="none")


def verify_atcoder_session(
    token: str, *, client: httpx.Client | None = None
) -> tuple[bool, str, str | None]:
    """Verify a REVEL_SESSION against AtCoder /settings and return any renewed token."""
    normalized = normalize_revel_session(token)
    if not normalized or not is_authenticated_revel_session(normalized):
        return False, "", "REVEL_SESSION 格式无效或未包含登录态，请在登录 AtCoder 后复制完整的 REVEL_SESSION 值"

    owns = client is None
    if client is None:
        proxy = get_settings().outbound_proxy or None
        client = httpx.Client(
            timeout=15.0,
            follow_redirects=False,
            proxy=proxy,
            trust_env=bool(proxy),
            headers={"User-Agent": ATCODER_USER_AGENT},
        )
    try:
        response = client.get(
            ATCODER_SETTINGS_URL,
            headers={"Cookie": f"REVEL_SESSION={normalized}"},
            follow_redirects=False,
        )
        if _is_login_redirect(response):
            return False, normalized, ATCODER_EXPIRED_MSG
        if response.status_code in (403, 429):
            return False, normalized, f"AtCoder 拒绝访问或触发限流（HTTP {response.status_code}）"
        response.raise_for_status()
        renewed = _extract_response_revel_session(response)
        if renewed and is_authenticated_revel_session(renewed):
            normalized = renewed
        return True, normalized, None
    except httpx.HTTPError as exc:
        return False, normalized, f"无法连接 AtCoder 验证 Cookie（{type(exc).__name__}）"
    finally:
        if owns:
            client.close()


def save_atcoder_session(
    db: Session,
    raw: str | None,
    *,
    verified: bool = False,
) -> dict:
    """Save or clear the DB-stored REVEL_SESSION and return sanitized status metadata."""
    normalized = normalize_revel_session(raw)
    row = db.get(SystemSetting, ATCODER_SESSION_KEY, with_for_update=True)
    if not normalized:
        if row is not None:
            db.delete(row)
        db.commit()
        return get_atcoder_session_status(db)

    now_iso = utcnow().isoformat()
    payload = {
        "revel_session": normalized,
        "status": "active",
        "updated_at": now_iso,
        "last_verified_at": now_iso if verified else None,
        "last_error": None,
    }
    if row is None:
        db.add(SystemSetting(key=ATCODER_SESSION_KEY, value_json=payload))
    else:
        row.value_json = payload
    db.commit()
    return get_atcoder_session_status(db)
