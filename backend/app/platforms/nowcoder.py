"""NowCoder accounts use a stable numeric UID, independent of the public nickname."""

from __future__ import annotations

from collections import Counter
from datetime import datetime
from zoneinfo import ZoneInfo
from threading import Lock
import html
import re
import time

import httpx

from app.config import get_settings
from app.platforms.base import ExternalPlatformAdapter, PlatformRatingResult, register_platform

BASE = "https://ac.nowcoder.com/acm/contest"


def nowcoder_rank_from_rating(rating: int | None) -> str:
    if not rating or rating <= 0:
        return "Unrated"
    for cutoff, title in ((1200, "Gray"), (1500, "Green"), (1800, "Blue"), (2200, "Purple"), (2600, "Orange")):
        if rating < cutoff:
            return title
    return "Red"


def profile_nickname(page: str) -> str | None:
    match = re.search(r"""class\s*=\s*["']coder-name[^"']*["'][^>]*>\s*([^<]+)""", page, re.I)
    if not match:
        return None
    return html.unescape(match[1]).strip() or None


def _history(data: list[dict]) -> list[dict]:
    entries = []
    for item in data:
        if item.get("rating") is None:
            continue
        rating, delta = int(item["rating"]), int(item.get("changeValue") or 0)
        entries.append({
            "contest_id": item.get("contestId"), "contest_name": item.get("contestName"),
            "rank": item.get("rank"), "old_rating": rating - delta,
            "new_rating": rating, "delta": delta, "time": int(item["time"]) // 1000,
        })
    return sorted(entries, key=lambda row: row["time"])


@register_platform
class NowCoderAdapter(ExternalPlatformAdapter):
    platform_name = "nowcoder"

    def __init__(self, client: httpx.Client | None = None, min_interval_seconds: float = 0.5):
        proxy = get_settings().outbound_proxy or None
        self._owns_client = client is None
        self.client = client or httpx.Client(
            timeout=15, proxy=proxy, trust_env=bool(proxy), follow_redirects=True,
        )
        self.interval = max(0.5, min_interval_seconds)
        self.last_request = 0.0

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        self.close()

    def close(self) -> None:
        if self._owns_client:
            self.client.close()

    def _get(self, path: str) -> httpx.Response:
        delay = self.interval - (time.monotonic() - self.last_request)
        if delay > 0:
            time.sleep(delay)
        self.last_request = time.monotonic()
        return self.client.get(f"{BASE}/{path}").raise_for_status()

    def _practice(self, uid: str, stop_before_epoch=None) -> dict:
        daily_sub, daily_ac = Counter(), Counter()
        stats = {}
        previous = None
        items = {}
        for page in range(1, 31):
            try:
                suffix = "" if page == 1 else f"?page={page}"
                source = self._get(f"profile/{uid}/practice-coding{suffix}").text
            except httpx.HTTPError:
                break
            if source == previous:
                break
            previous = source
            if page == 1:
                text = html.unescape(re.sub("<[^>]*>", " ", source))
                for label, key in (("题已通过", "total_solved"), ("次提交", "total_submissions")):
                    match = re.search(r"([\d,]+)\s*" + label, text)
                    if match:
                        stats[key] = int(match[1].replace(",", ""))
            rows = re.findall(r"<tr\b[^>]*>(.*?)</tr>", source, re.S | re.I)
            epochs = []
            for row in rows or source.splitlines():
                stamp = re.search(r"(\d{4}-\d\d-\d\d) \d\d:\d\d:\d\d", row)
                if stamp:
                    epoch = int(datetime.strptime(stamp[0], "%Y-%m-%d %H:%M:%S").replace(
                        tzinfo=ZoneInfo("Asia/Shanghai")).timestamp())
                    epochs.append(epoch)
                    daily_sub[stamp[1]] += 1
                    if re.search(r"答案正确|Accepted|\bAC\b", row, re.I):
                        daily_ac[stamp[1]] += 1
                        link = re.search(r"/acm/problem/(\d+)[^>]*>(.*?)</a>", row, re.I | re.S)
                        if link:
                            pid = link[1]
                            if pid not in items or items[pid]["first_ac_at"] > epoch:
                                items[pid] = dict(problem_key=pid, first_ac_at=epoch,
                                                  title=html.unescape(re.sub("<[^>]+>", "", link[2])).strip(),
                                                  url=f"https://ac.nowcoder.com/acm/problem/{pid}")
            if epochs:
                stats.setdefault("latest_submission", max(epochs))
                if stop_before_epoch and max(epochs) < stop_before_epoch:
                    break
            if not re.search(fr"""(?:data-page=["']|page=){page + 1}\b""", source):
                break
        if daily_sub or stats:
            stats.update(solved_items=list(items.values()), daily_sub=dict(daily_sub), daily_ac=dict(daily_ac), ac_submissions=sum(daily_ac.values()))
        return stats

    def fetch_one(self, handle: str, include_history: bool = True, *, stop_before_epoch=None) -> PlatformRatingResult:
        uid = handle.strip()
        if not re.fullmatch(r"\d{1,20}", uid):
            return PlatformRatingResult("nowcoder", uid, "not_found", error="牛客账号需填写纯数字 UID")
        try:
            nickname = profile_nickname(self._get(f"profile/{uid}").text)
            if not nickname:
                return PlatformRatingResult("nowcoder", uid, "not_found", error="牛客用户不存在")
            data = self._get(f"rating-history?uid={uid}").json()["data"]
            if not isinstance(data, list):
                raise ValueError("Invalid NowCoder rating history")
            entries = _history(data)
            current = entries[-1]["new_rating"] if entries else None
            stats = self._practice(uid, stop_before_epoch) if include_history else {}
            return PlatformRatingResult(
                "nowcoder", uid, "ok", canonical_handle=uid, current_rating=current,
                max_rating=max((row["new_rating"] for row in entries), default=None),
                rank_title=nowcoder_rank_from_rating(current), history=entries[-100:] if include_history else None,
                stats={"nickname": nickname, **stats},
            )
        except httpx.HTTPStatusError as exc:
            code = exc.response.status_code
            status = "rate_limited" if code in (403, 429) else "error"
            if code == 404 and exc.request.url.path.endswith(f"/profile/{uid}"):
                status = "not_found"
            return PlatformRatingResult("nowcoder", uid, status, error=f"NowCoder HTTP {code}")
        except (httpx.HTTPError, ValueError, TypeError, KeyError, AttributeError) as exc:
            return PlatformRatingResult("nowcoder", uid, "error", error=str(exc))


_meta_lock = Lock()
_last_meta = 0.0


def fetch_nowcoder_problem_meta(pid: str):
    global _last_meta
    if not pid.isdigit():
        return None
    with _meta_lock:
        time.sleep(max(0, 0.5 - (time.monotonic() - _last_meta)))
        _last_meta = time.monotonic()
        url = f"https://ac.nowcoder.com/acm/problem/{pid}"
        page = httpx.get(url, timeout=5, proxy=get_settings().outbound_proxy or None).raise_for_status().text
    title = re.search(r"<(?:h1|title)\b[^>]*>(.*?)</(?:h1|title)>", page, re.I | re.S)
    rating = re.search(r'(?:难度|difficulty|rating)["\s:：]*(\d{1,4})\b', re.sub("<[^>]*>", " ", page), re.I)
    return dict(title=html.unescape(title[1]).split("_牛客")[0].strip() if title else "",
                official_difficulty=int(rating[1]) if rating else None, url=url)
