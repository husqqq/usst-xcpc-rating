"""AtCoder adapter using /users/{handle}/history/json + profile existence check.

Inspired by greenthree/USTSACMLand/supabase/functions/_shared/adapters/atcoder.ts.
"""

from __future__ import annotations

import time
from typing import Any
from urllib.parse import quote

import httpx

from app.config import get_settings
from app.platforms.base import ExternalPlatformAdapter, PlatformRatingResult

USER_AGENT = "USST-XCPC-Rating/1.0 (AtCoder rating sync)"


def atcoder_color_from_rating(rating: int | None) -> str:
    if rating is None or rating <= 0:
        return "Unrated"
    if rating < 400:
        return "Gray"
    if rating < 800:
        return "Brown"
    if rating < 1200:
        return "Green"
    if rating < 1600:
        return "Cyan"
    if rating < 2000:
        return "Blue"
    if rating < 2400:
        return "Yellow"
    if rating < 2800:
        return "Orange"
    return "Red"


class AtCoderAdapter(ExternalPlatformAdapter):
    platform_name = "atcoder"

    def __init__(
        self,
        client: httpx.Client | None = None,
        min_interval_seconds: float = 1.8,
    ) -> None:
        settings = get_settings()
        proxy = settings.outbound_proxy or None
        self.client = client or httpx.Client(
            timeout=12.0,
            headers={"User-Agent": USER_AGENT},
            proxy=proxy,
            follow_redirects=True,
        )
        self.min_interval_seconds = min_interval_seconds
        self._last_request_ts = 0.0

    def _throttle(self) -> None:
        if self.min_interval_seconds <= 0:
            return
        elapsed = time.monotonic() - self._last_request_ts
        if self._last_request_ts > 0 and elapsed < self.min_interval_seconds:
            time.sleep(self.min_interval_seconds - elapsed)
        self._last_request_ts = time.monotonic()

    def _verify_profile_exists(self, handle: str) -> tuple[bool, str | None]:
        self._throttle()
        url = f"https://atcoder.jp/users/{quote(handle, safe='')}"
        resp = self.client.get(url)
        if resp.status_code == 404:
            return (False, "AtCoder user not found")
        if resp.status_code in (403, 429):
            return (False, f"AtCoder blocked/rate-limited (HTTP {resp.status_code})")
        if resp.status_code >= 400:
            return (False, f"AtCoder profile check failed (HTTP {resp.status_code})")
        return (True, None)

    def fetch_one(self, handle: str, include_history: bool = True) -> PlatformRatingResult:
        try:
            self._throttle()
            url = f"https://atcoder.jp/users/{quote(handle, safe='')}/history/json"
            resp = self.client.get(url)
            if resp.status_code == 404:
                return PlatformRatingResult(
                    platform="atcoder", handle=handle, status="not_found", error="User not found"
                )
            if resp.status_code in (403, 429):
                return PlatformRatingResult(
                    platform="atcoder",
                    handle=handle,
                    status="rate_limited",
                    error=f"AtCoder rate-limited or Cloudflare challenged (HTTP {resp.status_code})",
                )
            resp.raise_for_status()
            payload = resp.json()
            if not isinstance(payload, list):
                return PlatformRatingResult(
                    platform="atcoder",
                    handle=handle,
                    status="error",
                    error="AtCoder history response is not a JSON list",
                )

            rated_entries: list[dict[str, Any]] = []
            for entry in payload:
                if not isinstance(entry, dict):
                    continue
                if entry.get("IsRated") is True and isinstance(entry.get("NewRating"), (int, float)):
                    rated_entries.append(entry)

            if not rated_entries:
                # Distinguish real Unrated account from nonexistent handle
                exists, err = self._verify_profile_exists(handle)
                if not exists:
                    status = "not_found" if err and "not found" in err.lower() else "error"
                    return PlatformRatingResult(
                        platform="atcoder", handle=handle, status=status, error=err
                    )
                return PlatformRatingResult(
                    platform="atcoder",
                    handle=handle,
                    canonical_handle=handle,
                    status="ok",
                    current_rating=None,
                    max_rating=None,
                    rank_title="Unrated",
                    history=[] if include_history else None,
                )

            rated_entries.sort(key=lambda e: str(e.get("EndTime") or ""))
            cur = int(rated_entries[-1]["NewRating"])
            mx = max(int(e["NewRating"]) for e in rated_entries)
            history: list[dict[str, Any]] | None = None
            if include_history:
                history = [
                    {
                        "contest_name": e.get("ContestName"),
                        "contest_screen": e.get("ContestScreenName"),
                        "rank": e.get("Place"),
                        "old_rating": e.get("OldRating"),
                        "new_rating": e.get("NewRating"),
                        "performance": e.get("Performance"),
                        "end_time": e.get("EndTime"),
                    }
                    for e in rated_entries[-100:]
                ]

            return PlatformRatingResult(
                platform="atcoder",
                handle=handle,
                canonical_handle=handle,
                status="ok",
                current_rating=cur,
                max_rating=mx,
                rank_title=atcoder_color_from_rating(cur),
                history=history,
            )
        except Exception as exc:
            return PlatformRatingResult(
                platform="atcoder", handle=handle, status="error", error=str(exc)
            )
