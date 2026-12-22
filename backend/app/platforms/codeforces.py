"""Codeforces Official API adapter with batch user.info, rating history, and training stats.

Submission pagination and stats extraction inspired by lihaoze123/xcpc-workstation.
"""

from __future__ import annotations

from functools import lru_cache
from datetime import datetime, timedelta, timezone
import time
from typing import Any

import httpx

from app.config import get_settings
from app.platforms.base import ExternalPlatformAdapter, PlatformRatingResult

CF_API_BASE = "https://codeforces.com/api"
USER_AGENT = "USST-XCPC-Rating/1.0 (team rating sync)"
CN_TZ = timezone(timedelta(hours=8))
CF_PAGE_SIZE = 1000
CF_MAX_PAGES = 10  # up to 10,000 most recent submissions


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


def _difficulty_bucket(raw_rating: int) -> int:
    if raw_rating < 800:
        return 800
    if raw_rating >= 2800:
        return 2800
    return (raw_rating // 200) * 200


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
            timeout=15.0,
            headers={"User-Agent": USER_AGENT},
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

    def _get_json(self, path: str, params: dict[str, str]) -> dict[str, Any]:
        self._throttle()
        resp = self.client.get(f"{CF_API_BASE}/{path}", params=params)
        if resp.status_code == 429:
            raise httpx.HTTPStatusError("Rate limited", request=resp.request, response=resp)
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
            stats: dict[str, Any] | None = None
            if include_history:
                if cur is not None:
                    history = self._fetch_history(canonical)
                stats = self._fetch_training_stats(canonical)

            return PlatformRatingResult(
                platform="codeforces",
                handle=canonical,
                canonical_handle=canonical,
                status="ok",
                current_rating=cur,
                max_rating=mx,
                rank_title=rank_title,
                history=history,
                stats=stats,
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

    def _fetch_training_stats(self, handle: str) -> dict[str, Any] | None:
        """Fetch paginated user.status submissions and compute solved, heatmap, tags, and difficulty."""
        try:
            seen_sub_ids: set[int] = set()
            solved_problems: dict[str, dict[str, Any]] = {}
            total_submissions = 0
            ac_submissions = 0
            daily_sub: dict[str, int] = {}
            daily_ac_problems: dict[str, set[str]] = {}
            daily_max_diff: dict[str, int] = {}

            now_cn = datetime.now(CN_TZ)
            cutoff_epoch = int((now_cn - timedelta(days=375)).timestamp())

            for page in range(CF_MAX_PAGES):
                from_idx = page * CF_PAGE_SIZE + 1
                data: dict[str, Any] | None = None
                for attempt in range(2):
                    try:
                        data = self._get_json(
                            "user.status",
                            {"handle": handle, "from": str(from_idx), "count": str(CF_PAGE_SIZE)},
                        )
                        break
                    except Exception:
                        if attempt == 1:
                            raise

                if not data or data.get("status") != "OK":
                    return None
                rows = data.get("result")
                if not isinstance(rows, list):
                    return None
                if not rows:
                    break

                for row in rows:
                    if not isinstance(row, dict):
                        return None
                    sub_id = row.get("id")
                    if isinstance(sub_id, int):
                        if sub_id in seen_sub_ids:
                            continue
                        seen_sub_ids.add(sub_id)

                    total_submissions += 1
                    created = int(row.get("creationTimeSeconds") or 0)
                    verdict = row.get("verdict")
                    prob = row.get("problem") or {}
                    cid = prob.get("contestId")
                    idx = prob.get("index")
                    pkey = f"{cid}{idx}" if (cid is not None and idx) else str(prob.get("name") or sub_id)

                    date_str: str | None = None
                    if created > 0 and created >= cutoff_epoch:
                        date_str = datetime.fromtimestamp(created, tz=CN_TZ).strftime("%Y-%m-%d")
                        daily_sub[date_str] = daily_sub.get(date_str, 0) + 1

                    if verdict == "OK":
                        ac_submissions += 1
                        prob_rating = (
                            int(prob["rating"])
                            if isinstance(prob.get("rating"), (int, float))
                            else None
                        )
                        if date_str is not None:
                            daily_ac_problems.setdefault(date_str, set()).add(pkey)
                            if prob_rating is not None:
                                prev_d = daily_max_diff.get(date_str)
                                if prev_d is None or prob_rating > prev_d:
                                    daily_max_diff[date_str] = prob_rating

                        existing = solved_problems.get(pkey)
                        if existing is None:
                            solved_problems[pkey] = {
                                "first_ac": created,
                                "title": prob.get("name") or "",
                                "cid": str(cid), "idx": idx,
                                "tags": [
                                    str(t).strip()
                                    for t in (prob.get("tags") or [])
                                    if isinstance(t, str) and t.strip() and not t.strip().startswith("*")
                                ],
                                "rating": prob_rating,
                            }
                        elif created > 0 and (existing["first_ac"] == 0 or created < existing["first_ac"]):
                            existing["first_ac"] = created

                if len(rows) < CF_PAGE_SIZE:
                    break

            tags_count: dict[str, int] = {}
            diff_count: dict[str, int] = {}
            solved_7d = 0
            solved_30d = 0
            cut_7d = int((now_cn - timedelta(days=7)).timestamp())
            cut_30d = int((now_cn - timedelta(days=30)).timestamp())

            for meta in solved_problems.values():
                if meta["first_ac"] >= cut_7d:
                    solved_7d += 1
                if meta["first_ac"] >= cut_30d:
                    solved_30d += 1
                for tag in meta["tags"]:
                    tags_count[tag] = tags_count.get(tag, 0) + 1
                if meta["rating"] is not None:
                    b = str(_difficulty_bucket(meta["rating"]))
                    diff_count[b] = diff_count.get(b, 0) + 1

            return {
                "total_solved": len(solved_problems),
                "total_submissions": total_submissions,
                "ac_submissions": ac_submissions,
                "solved_7d": solved_7d,
                "solved_30d": solved_30d,
                "daily_ac": {d: len(pset) for d, pset in daily_ac_problems.items()},
                "daily_ac_problems": {d: sorted(pset) for d, pset in daily_ac_problems.items()},
                "daily_sub": daily_sub,
                "daily_max_diff": daily_max_diff,
                "tags": tags_count,
                "difficulties": diff_count,
                "solved_items": [
                    dict(problem_key=key.upper(), first_ac_at=m["first_ac"], title=m["title"],
                         contest_external_id=m["cid"], official_difficulty=m["rating"], tags=m["tags"],
                         url=(f"https://codeforces.com/gym/{m['cid']}/problem/{m['idx']}"
                              if int(m["cid"]) >= 100000
                              else f"https://codeforces.com/problemset/problem/{m['cid']}/{m['idx']}"))
                    for key, m in solved_problems.items() if m["cid"].isdigit() and m["idx"]
                ],
                "solved_problems": {
                    pkey: [meta["first_ac"], meta["rating"], meta["tags"]]
                    for pkey, meta in solved_problems.items()
                },
            }
        except Exception:
            return None

    def fetch_recent_ac_items(
        self, handle: str, *, count: int = 100, since_epoch: int | None = None
    ) -> list[dict[str, Any]]:
        """Fetch only the most recent CF/Gym submissions in a single API call and return AC items."""
        data = self._get_json(
            "user.status",
            {"handle": handle, "from": "1", "count": str(max(1, min(1000, count)))},
        )
        if not data or data.get("status") != "OK" or not isinstance(data.get("result"), list):
            raise RuntimeError("Codeforces user.status returned invalid response")
        solved: dict[str, dict[str, Any]] = {}
        for row in data["result"]:
            if not isinstance(row, dict):
                continue
            created = int(row.get("creationTimeSeconds") or 0)
            if since_epoch is not None and created > 0 and created < since_epoch:
                break
            if row.get("verdict") != "OK":
                continue
            prob = row.get("problem") or {}
            cid = prob.get("contestId")
            idx = prob.get("index")
            if cid is None or not idx or not str(cid).isdigit():
                continue
            cid_s = str(cid)
            idx_s = str(idx).upper()
            pkey = f"{cid_s}{idx_s}"
            rating = int(prob["rating"]) if isinstance(prob.get("rating"), (int, float)) else None
            tags = [
                str(t).strip()
                for t in (prob.get("tags") or [])
                if isinstance(t, str) and t.strip() and not t.strip().startswith("*")
            ]
            url = (
                f"https://codeforces.com/gym/{cid_s}/problem/{idx_s}"
                if int(cid_s) >= 100000
                else f"https://codeforces.com/problemset/problem/{cid_s}/{idx_s}"
            )
            prev = solved.get(pkey)
            if prev is None or (created > 0 and created < prev["first_ac_at"]):
                solved[pkey] = dict(
                    problem_key=pkey,
                    first_ac_at=created,
                    title=prob.get("name") or "",
                    contest_external_id=cid_s,
                    official_difficulty=rating,
                    tags=tags,
                    url=url,
                )
        return list(solved.values())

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
                        stats = self._fetch_training_stats(canonical) if include_history else None
                        results[orig_h] = PlatformRatingResult(
                            platform="codeforces",
                            handle=canonical,
                            canonical_handle=canonical,
                            status="ok",
                            current_rating=cur,
                            max_rating=mx,
                            rank_title=rank_title,
                            history=history,
                            stats=stats,
                        )
                    continue
            except Exception:
                pass

            for orig_h in chunk:
                results[orig_h] = self.fetch_one(orig_h, include_history=include_history)

        return results



@lru_cache(maxsize=1)
def _problem_catalog(day):
    data = httpx.get("https://codeforces.com/api/problemset.problems",
                     proxy=get_settings().outbound_proxy or None, timeout=10).raise_for_status().json()
    return {f"{p['contestId']}{p['index']}".upper(): dict(title=p["name"],
             official_difficulty=p.get("rating"), tags=p.get("tags", []))
            for p in data["result"]["problems"] if p.get("contestId")}


def lookup_codeforces_problem(key: str):
    return _problem_catalog(int(time.time() // 86400)).get(key)
