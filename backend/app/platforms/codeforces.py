"""Codeforces Official API adapter with batch user.info, fallback, and rate limiting."""

from __future__ import annotations

import time
from typing import Any

import httpx

from app.config import get_settings
from app.platforms.base import ExternalPlatformAdapter, PlatformRatingResult

CF_API_BASE = "https://codeforces.com/api"
USER_AGENT = "USST-XCPC-Rating/1.0 (team rating sync)"


def cf_rank_from_rating(rating: int | None) -> str:
    if rating is None:
        return "Unrated"
    if rating < 1200:
        return "Newbie"
    if rating < 1400:
        return "Pupil"
    if rating < 1600:
        return "Specialist"
    if rating < 1900:
        return "Expert"
    if rating < 2100:
        return "Candidate Master"
    if rating < 2300:
        return "Master"
    if rating < 2400:
        return "International Master"
    if rating < 2600:
        return "Grandmaster"
    if rating < 3000:
        return "International Grandmaster"
    return "Legendary Grandmaster"


class CodeforcesAdapter(ExternalPlatformAdapter):
    platform_name = "codeforces"

    def __init__(
        self,
        client: httpx.Client | None = None,
        min_interval_seconds: float = 2.1,
    ) -> None:
        settings = get_settings()
        self._owns_client = client is None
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

    def _get_json(self, path: str, params: dict[str, str]) -> dict[str, Any]:
        self._throttle()
        resp = self.client.get(f"{CF_API_BASE}/{path}", params=params)
        if resp.status_code == 429:
            raise httpx.HTTPStatusError("Rate limited", request=resp.request, response=resp)
        # Codeforces returns 400 with JSON body for not-found handles
        try:
            data = resp.json()
        except Exception:
            resp.raise_for_status()
            raise ValueError("Invalid JSON response from Codeforces")
        if not isinstance(data, dict):
            raise ValueError("Unexpected Codeforces payload shape")
        return data

    def fetch_one(self, handle: str, include_history: bool = True) -> PlatformRatingResult:
        try:
            data = self._get_json(
                "user.info",
                {"handles": handle, "checkHistoricHandles": "false"},
            )
            if data.get("status") != "OK":
                comment = str(data.get("comment") or "Codeforces API failed")
                lower = comment.lower()
                if "not found" in lower:
                    return PlatformRatingResult(
                        platform="codeforces", handle=handle, status="not_found", error=comment
                    )
                if "limit exceeded" in lower or "too many" in lower:
                    return PlatformRatingResult(
                        platform="codeforces", handle=handle, status="rate_limited", error=comment
                    )
                return PlatformRatingResult(
                    platform="codeforces", handle=handle, status="error", error=comment
                )

            users = data.get("result") or []
            if not users:
                return PlatformRatingResult(
                    platform="codeforces", handle=handle, status="not_found", error="Empty result"
                )
            info = users[0]
            canonical = str(info.get("handle") or handle)
            cur = int(info["rating"]) if info.get("rating") is not None else None
            mx = int(info["maxRating"]) if info.get("maxRating") is not None else cur
            rank_title = str(info.get("rank") or cf_rank_from_rating(cur))

            history: list[dict[str, Any]] | None = None
            if include_history and cur is not None:
                history = self._fetch_history(canonical)

            return PlatformRatingResult(
                platform="codeforces",
                handle=canonical,
                canonical_handle=canonical,
                status="ok",
                current_rating=cur,
                max_rating=mx,
                rank_title=rank_title,
                history=history,
            )
        except httpx.HTTPStatusError as exc:
            st = "rate_limited" if exc.response.status_code == 429 else "error"
            return PlatformRatingResult(
                platform="codeforces", handle=handle, status=st, error=str(exc)
            )
        except Exception as exc:
            return PlatformRatingResult(
                platform="codeforces", handle=handle, status="error", error=str(exc)
            )

    def _fetch_history(self, handle: str) -> list[dict[str, Any]] | None:
        try:
            data = self._get_json("user.rating", {"handle": handle})
            if data.get("status") != "OK" or not isinstance(data.get("result"), list):
                return None
            return [
                {
                    "contest_id": item.get("contestId"),
                    "contest_name": item.get("contestName"),
                    "rank": item.get("rank"),
                    "old_rating": item.get("oldRating"),
                    "new_rating": item.get("newRating"),
                    "time": item.get("ratingUpdateTimeSeconds"),
                }
                for item in data["result"][-100:]
            ]
        except Exception:
            return None

    def fetch_many(
        self, handles: list[str], include_history: bool = False
    ) -> dict[str, PlatformRatingResult]:
        """Batch fetch up to 50 handles per request, falling back individually on partial failures."""
        results: dict[str, PlatformRatingResult] = {}
        batch_size = 50
        for start in range(0, len(handles), batch_size):
            chunk = handles[start : start + batch_size]
            try:
                data = self._get_json(
                    "user.info",
                    {"handles": ";".join(chunk), "checkHistoricHandles": "false"},
                )
                if data.get("status") == "OK" and isinstance(data.get("result"), list):
                    returned = data["result"]
                    by_lower = {str(u.get("handle", "")).lower(): u for u in returned}
                    for orig_h in chunk:
                        info = by_lower.get(orig_h.lower())
                        if info is None:
                            results[orig_h] = PlatformRatingResult(
                                platform="codeforces",
                                handle=orig_h,
                                status="not_found",
                                error="Handle not returned in batch response",
                            )
                            continue
                        canonical = str(info.get("handle") or orig_h)
                        cur = int(info["rating"]) if info.get("rating") is not None else None
                        mx = int(info["maxRating"]) if info.get("maxRating") is not None else cur
                        rank_title = str(info.get("rank") or cf_rank_from_rating(cur))
                        history = self._fetch_history(canonical) if (include_history and cur is not None) else None
                        results[orig_h] = PlatformRatingResult(
                            platform="codeforces",
                            handle=canonical,
                            canonical_handle=canonical,
                            status="ok",
                            current_rating=cur,
                            max_rating=mx,
                            rank_title=rank_title,
                            history=history,
                        )
                    continue
            except Exception:
                pass

            # Fallback: fetch one-by-one so one invalid handle never breaks the entire batch
            for orig_h in chunk:
                results[orig_h] = self.fetch_one(orig_h, include_history=include_history)

        return results
