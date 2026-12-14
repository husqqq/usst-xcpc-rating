"""Authenticated HTTP client wrapper for USST XCPC Rating Admin REST API."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import httpx


class RatingApiError(RuntimeError):
    """Readable error returned by the USST XCPC Rating API."""

    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(f"HTTP {status_code}: {message}")
        self.status_code = status_code
        self.message = message


def _extract_error_detail(resp: httpx.Response) -> str:
    try:
        payload = resp.json()
    except Exception:
        text = resp.text.strip()
        return text[:400] if text else resp.reason_phrase or "Request failed"

    detail = payload.get("detail") if isinstance(payload, dict) else payload
    if isinstance(detail, str):
        return detail
    if isinstance(detail, list):
        parts: list[str] = []
        for item in detail:
            if isinstance(item, dict):
                loc = ".".join(str(x) for x in (item.get("loc") or []))
                msg = str(item.get("msg") or item)
                parts.append(f"{loc}: {msg}" if loc else msg)
            else:
                parts.append(str(item))
        return "; ".join(parts) if parts else str(payload)
    return str(detail)


class RatingAdminClient:
    """Thin stateful admin API client with lazy JWT login and automatic 401 re-login."""

    def __init__(
        self,
        base_url: str | None = None,
        username: str | None = None,
        password: str | None = None,
        token: str | None = None,
        timeout: float | None = None,
    ) -> None:
        raw_base = (base_url or os.environ.get("USST_RATING_BASE_URL") or "http://127.0.0.1:8000").strip()
        self.base_url = raw_base.rstrip("/")
        self.username = (username or os.environ.get("USST_RATING_ADMIN_USERNAME") or "admin").strip()
        self.password = password if password is not None else os.environ.get("USST_RATING_ADMIN_PASSWORD", "")
        self._token: str | None = (token or os.environ.get("USST_RATING_TOKEN") or "").strip() or None
        self.timeout = (
            timeout
            if timeout is not None
            else float(os.environ.get("USST_RATING_TIMEOUT", "60"))
        )
        self._client = httpx.Client(
            base_url=self.base_url,
            timeout=self.timeout,
            follow_redirects=True,
        )

    def close(self) -> None:
        self._client.close()

    def _login(self) -> str:
        if not self.password:
            raise RatingApiError(
                401,
                "未配置管理员凭据：请设置环境变量 USST_RATING_ADMIN_PASSWORD（或 USST_RATING_TOKEN）。",
            )
        resp = self._client.post(
            "/api/auth/login",
            json={"username": self.username, "password": self.password},
        )
        if resp.status_code >= 400:
            raise RatingApiError(resp.status_code, f"管理员登录失败：{_extract_error_detail(resp)}")
        data = resp.json()
        user = data.get("user") or {}
        if user.get("role") != "admin":
            raise RatingApiError(403, f"账号 '{self.username}' 不是管理员（role={user.get('role')}）")
        token = str(data.get("access_token") or "")
        if not token:
            raise RatingApiError(500, "登录响应缺少 access_token")
        self._token = token
        return token

    def _ensure_token(self) -> str:
        if self._token:
            return self._token
        return self._login()

    def request(
        self,
        method: str,
        path: str,
        *,
        auth: bool = True,
        params: dict[str, Any] | None = None,
        json_body: Any = None,
        data: dict[str, Any] | None = None,
        files: dict[str, Any] | None = None,
    ) -> Any:
        clean_params = (
            {k: v for k, v in params.items() if v is not None} if params is not None else None
        )

        def _send() -> httpx.Response:
            headers: dict[str, str] = {}
            if auth:
                headers["Authorization"] = f"Bearer {self._ensure_token()}"
            return self._client.request(
                method,
                path,
                params=clean_params,
                json=json_body,
                data=data,
                files=files,
                headers=headers,
            )

        resp = _send()
        # Re-authenticate once if token expired and password is available.
        if auth and resp.status_code == 401 and self.password:
            self._token = None
            resp = _send()

        if resp.status_code >= 400:
            raise RatingApiError(resp.status_code, _extract_error_detail(resp))
        if resp.status_code == 204 or not resp.content:
            return {"ok": True}
        return resp.json()

    @staticmethod
    def read_file_tuple(file_path: str, default_mime: str = "application/octet-stream") -> tuple[str, bytes, str]:
        p = Path(file_path).expanduser()
        if not p.is_file():
            raise ValueError(f"找不到本地文件：{p}")
        return (p.name, p.read_bytes(), default_mime)
