"""AtCoder adapter: Algorithm rating history + Kenkoooo submissions/difficulty training stats.

Algorithm-only filter (skipping AHC Heuristic contests) and Kenkoooo paginated submission
cursor strategy inspired by lihaoze123/xcpc-workstation/crates/xcpc-plugin/plugins/atcoder/index.js.
"""

from __future__ import annotations

from functools import lru_cache
from datetime import datetime, timedelta, timezone
import re
import time
from typing import Any
from urllib.parse import quote

import httpx

from app.config import get_settings
from app.platforms.base import ExternalPlatformAdapter, PlatformRatingResult

USER_AGENT = "USST-XCPC-Rating/1.0 (AtCoder rating sync)"
CN_TZ = timezone(timedelta(hours=8))
ATCODER_PAGE_SIZE = 500
AHC_PREFIX = re.compile(r"^ahc\d+", re.IGNORECASE)

# Process-level 24h cache for Kenkoooo problem-models.json (~3MB, fetched once per day)
_PROBLEM_MODELS_CACHE: tuple[float, dict[str, Any]] | None = None
_PROBLEM_MODELS_TTL = 86400.0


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


def _difficulty_bucket(raw_diff: float) -> int:
    # Normalize negative/low AtCoder difficulties into 800..2800 buckets for unified chart
    d = max(0, int(round(raw_diff)))
    if d < 800:
        return 800
    if d >= 2800:
        return 2800
    return (d // 200) * 200


def iter_submissions(fetch_page, start, page_size):
    """Kenkoooo includes the cursor second. Overlap pages so ties are not lost."""
    cursor = start
    seen = set()
    while True:
        page = fetch_page(cursor)
        if not isinstance(page, list):
            raise ValueError("Invalid AtCoder submissions")
        for row in page:
            if row["epoch_second"] < start:
                continue
            sid = row.get("id")
            if sid is not None:
                if sid in seen:
                    continue
                seen.add(sid)
            yield row
        if len(page) < page_size:
            return
        latest = max(row["epoch_second"] for row in page)
        if latest <= cursor:
            raise ValueError("AtCoder submission cursor stalled")
        cursor = latest


class AtCoderAdapter(ExternalPlatformAdapter):
    platform_name = "atcoder"

    def __init__(
        self,
        client: httpx.Client | None = None,
        min_interval_seconds: float = 1.5,
    ) -> None:
        settings = get_settings()
        proxy = settings.outbound_proxy or None
        self._owns_client = client is None
        self.client = client or httpx.Client(
            timeout=15.0,
            headers={"User-Agent": USER_AGENT, "Accept": "application/json, text/html, */*"},
            proxy=proxy,
            trust_env=bool(proxy),
            follow_redirects=True,
        )
        self.min_interval_seconds = min_interval_seconds
        self._last_request_ts = 0.0

    def close(self) -> None:
        if self._owns_client:
            self.client.close()

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_value, traceback) -> None:
        self.close()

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

    def _get_problem_models(self) -> dict[str, Any]:
        global _PROBLEM_MODELS_CACHE
        now = time.monotonic()
        if _PROBLEM_MODELS_CACHE is not None and (now - _PROBLEM_MODELS_CACHE[0]) < _PROBLEM_MODELS_TTL:
            return _PROBLEM_MODELS_CACHE[1]
        try:
            resp = self.client.get("https://kenkoooo.com/atcoder/resources/problem-models.json")
            if resp.status_code == 200:
                data = resp.json()
                if isinstance(data, dict):
                    _PROBLEM_MODELS_CACHE = (now, data)
                    return data
        except Exception:
            pass
        return _PROBLEM_MODELS_CACHE[1] if _PROBLEM_MODELS_CACHE is not None else {}

    def _fetch_training_stats(self, handle: str) -> dict[str, Any] | None:
        """Fetch paginated submissions from Kenkoooo AtCoder Problems API."""
        try:
            def fetch_page(cursor):
                self._throttle()
                return self.client.get(
                    "https://kenkoooo.com/atcoder/atcoder-api/v3/user/submissions",
                    params={"user": handle, "from_second": cursor},
                ).raise_for_status().json()

            collected = list(iter_submissions(fetch_page, 0, ATCODER_PAGE_SIZE))
            models = self._get_problem_models() if collected else {}

            now_cn = datetime.now(CN_TZ)
            cutoff_epoch = int((now_cn - timedelta(days=375)).timestamp())
            cut_7d = int((now_cn - timedelta(days=7)).timestamp())
            cut_30d = int((now_cn - timedelta(days=30)).timestamp())

            total_submissions = 0
            ac_submissions = 0
            daily_sub: dict[str, int] = {}
            daily_ac_problems: dict[str, set[str]] = {}
            daily_max_diff: dict[str, int] = {}
            solved_first_ac: dict[str, int] = {}

            items = {}
            for row in collected:
                total_submissions += 1
                epoch = int(row.get("epoch_second") or 0)
                pid = str(row.get("problem_id") or "")
                result = str(row.get("result") or "")

                date_str: str | None = None
                if epoch > 0 and epoch >= cutoff_epoch:
                    date_str = datetime.fromtimestamp(epoch, tz=CN_TZ).strftime("%Y-%m-%d")
                    daily_sub[date_str] = daily_sub.get(date_str, 0) + 1

                if result == "AC" and pid:
                    ac_submissions += 1
                    if date_str is not None:
                        daily_ac_problems.setdefault(date_str, set()).add(pid)
                        pmodel = models.get(pid)
                        if isinstance(pmodel, dict) and isinstance(pmodel.get("difficulty"), (int, float)):
                            pdiff = max(0, int(round(float(pmodel["difficulty"]))))
                            prev_d = daily_max_diff.get(date_str)
                            if prev_d is None or pdiff > prev_d:
                                daily_max_diff[date_str] = pdiff
                    prev = solved_first_ac.get(pid)
                    if prev is None or (epoch > 0 and epoch < prev):
                        solved_first_ac[pid] = epoch
                        cid = str(row.get("contest_id") or pid.split("_")[0]).lower()
                        score = row.get("point")
                        items[pid] = dict(problem_key=pid.lower(), first_ac_at=epoch,
                                          contest_external_id=cid,
                                          official_score=round(score) if isinstance(score, (float, int)) else None,
                                          url=f"https://atcoder.jp/contests/{cid}/tasks/{pid.lower()}")

            solved_7d = 0
            solved_30d = 0
            diff_count: dict[str, int] = {}
            solved_problems_compact: dict[str, list[Any]] = {}
            for pid, first_ac in solved_first_ac.items():
                if first_ac >= cut_7d:
                    solved_7d += 1
                if first_ac >= cut_30d:
                    solved_30d += 1
                pmodel = models.get(pid)
                pdiff: int | None = None
                if isinstance(pmodel, dict) and isinstance(pmodel.get("difficulty"), (int, float)):
                    raw_d = float(pmodel["difficulty"])
                    pdiff = max(0, int(round(raw_d)))
                    b = str(_difficulty_bucket(raw_d))
                    diff_count[b] = diff_count.get(b, 0) + 1
                solved_problems_compact[pid] = [first_ac, pdiff]

            return {
                "total_solved": len(solved_first_ac),
                "total_submissions": total_submissions,
                "ac_submissions": ac_submissions,
                "solved_7d": solved_7d,
                "solved_30d": solved_30d,
                "daily_ac": {d: len(pset) for d, pset in daily_ac_problems.items()},
                "daily_ac_problems": {d: sorted(pset) for d, pset in daily_ac_problems.items()},
                "daily_sub": daily_sub,
                "daily_max_diff": daily_max_diff,
                "tags": {},
                "difficulties": diff_count,
                "solved_items": list(items.values()),
                "solved_problems": solved_problems_compact,
            }
        except Exception:
            return None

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
                    error=f"AtCoder rate-limited or blocked (HTTP {resp.status_code})",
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

            # Algorithm rating only: skip Heuristic contests (ContestType == 1 or ahc* screen name)
            rated_entries: list[dict[str, Any]] = []
            for entry in payload:
                if not isinstance(entry, dict):
                    continue
                if entry.get("ContestType") == 1:
                    continue
                screen = str(entry.get("ContestScreenName") or "")
                if AHC_PREFIX.match(screen):
                    continue
                if entry.get("IsRated") is True and isinstance(entry.get("NewRating"), (int, float)):
                    rated_entries.append(entry)

            if not payload:
                exists, err = self._verify_profile_exists(handle)
                if not exists:
                    status = "not_found" if err and "not found" in err.lower() else "error"
                    return PlatformRatingResult(
                        platform="atcoder", handle=handle, status=status, error=err
                    )

            stats = self._fetch_training_stats(handle) if include_history else None

            if not rated_entries:
                return PlatformRatingResult(
                    platform="atcoder",
                    handle=handle,
                    canonical_handle=handle,
                    status="ok",
                    current_rating=None,
                    max_rating=None,
                    rank_title="Unrated",
                    history=[] if include_history else None,
                    stats=stats,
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
                stats=stats,
            )
        except Exception as exc:
            return PlatformRatingResult(
                platform="atcoder", handle=handle, status="error", error=str(exc)
            )



@lru_cache(maxsize=1)
def _problem_catalog(day):
    data = httpx.get("https://kenkoooo.com/atcoder/resources/merged-problems.json",
                     proxy=get_settings().outbound_proxy or None, timeout=10).raise_for_status().json()
    return {p["id"].lower(): dict(title=p.get("title") or p.get("name") or "",
                                    official_score=round(p["point"]) if isinstance(p.get("point"), (float, int)) else None,
                                    contest_external_id=p.get("contest_id"))
            for p in data}


def lookup_atcoder_problem(key: str):
    return _problem_catalog(int(time.time() // 86400)).get(key)
