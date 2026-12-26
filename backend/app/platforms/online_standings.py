"""Normalize platform standings without mixing post-contest solves into scores."""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import datetime
import html
import re
import time

import httpx

from app.models import ExternalContestResult, utcnow
from app.platforms.atcoder import ATCODER_PAGE_SIZE, iter_submissions
from app.platforms.atcoder_session import AtCoderSessionHandle, load_atcoder_session
from app.platforms.nowcoder import BASE, profile_nickname

KENKOOOO = "https://kenkoooo.com/atcoder"
ATCODER_BASE = "https://atcoder.jp"
ATCODER_SUBMISSIONS_MAX_PAGES = 10
NC_API = "https://ac.nowcoder.com/acm-heavy/acm/contest"
NC_UPSOLVE_PAGE_SIZE = 50
NC_UPSOLVE_MAX_PAGES = 5
CF_API = "https://codeforces.com/api"


def _get(client, url, **params):
    return client.get(url, params=params).raise_for_status().json()


def _optional(client, url, **params):
    try:
        return _get(client, url, **params)
    except (httpx.HTTPError, ValueError):
        return None


def _rating_fields(old, new, performance=None):
    return dict(old_rating=old, new_rating=new, performance=performance,
                rating_delta=new - old if new is not None and old is not None else None)


def retain_official_fields(row, old, *, keep_rank=True):
    """A submission feed doesn't necessarily include the official result metadata."""
    if (row.handle.lower() != old.handle.lower() or row.participation_type != "official"
            or old.participation_type != "official"):
        return
    if keep_rank and row.global_rank is None:
        row.global_rank = old.global_rank
    if row.performance is None:
        row.performance = old.performance
    if row.old_rating is None and row.new_rating is None:
        row.old_rating, row.new_rating, row.rating_delta = old.old_rating, old.new_rating, old.rating_delta


def missing_official_score(old, row):
    """An empty or lagging submissions feed can still produce a rating-only row."""
    return old.participation_type == "official" and (
        row is None or row.participation_type != "official" or (old.solved_count > 0 and not row.solved_count)
    )


def _history(account, cid):
    for row in reversed(account.history_json or []):
        screen = str(row.get("contest_screen") or "").split(".")[0]
        if str(row.get("contest_id")) == cid or screen == cid:
            return row
    return {}


def _cell(status="none", elapsed=None, wrong=0, points=None, ac_time: int | None = None):
    return dict(status=status, ac_time=ac_time, time_seconds=elapsed, wrong_count=wrong, points=points, first_blood=False)


def apply_team_first_blood(rows):
    """Normalize stored JSON cells during sync or independent response cells during reads."""
    fastest = {}
    candidates = []
    for row in rows:
        official = (row.participation_type or "official") == "official"
        cells = row.problems_json if isinstance(row, ExternalContestResult) else row.problems
        for index, cell in (cells or {}).items():
            if isinstance(cell, dict):
                cell["first_blood"] = False
                status, elapsed = cell.get("status"), cell.get("time_seconds")
            else:
                cell.first_blood = False
                status, elapsed = cell.status, cell.time_seconds
            if official and status == "ac" and elapsed is not None and elapsed >= 0:
                fastest[index] = min(fastest.get(index, elapsed), elapsed)
                candidates.append((index, elapsed, cell))
    for index, elapsed, cell in candidates:
        if elapsed == fastest[index]:
            if isinstance(cell, dict):
                cell["first_blood"] = True
            else:
                cell.first_blood = True


def _score_key(row, *, platform: str | None = None):
    if platform == "atcoder":
        return (-(row.points or 0), -(row.solved_count or 0), row.penalty_seconds or 0)
    return (-(row.solved_count or 0), -(row.points or 0), row.penalty_seconds or 0)


def _rank_key(row, *, platform: str | None = None, use_global_rank: bool = True):
    if use_global_rank and row.global_rank is not None:
        return (0, row.global_rank)
    return (1, *_score_key(row, platform=platform))


def _upsolved_count(row) -> int:
    cells = row.problems_json if isinstance(row, ExternalContestResult) else row.problems
    total = 0
    for cell in (cells or {}).values():
        status = cell.get("status") if isinstance(cell, dict) else cell.status
        if status == "upsolved":
            total += 1
    return total


def _virtual_beats_official(virtual, official, *, platform: str | None = None) -> bool:
    v_solved = virtual.solved_count or 0
    o_solved = official.solved_count or 0
    v_pts = virtual.points or 0
    o_pts = official.points or 0
    if platform == "atcoder":
        if v_pts != o_pts:
            return v_pts > o_pts
        if v_solved != o_solved:
            return v_solved > o_solved
    else:
        if v_solved != o_solved:
            return v_solved > o_solved
        if v_pts != o_pts:
            return v_pts > o_pts
    # On exact score tie, only let VP rank ahead when it has a real, strictly smaller penalty.
    v_pen = virtual.penalty_seconds or 0
    o_pen = official.penalty_seconds or 0
    return v_pen > 0 and o_pen > 0 and v_pen < o_pen


def order_contest_results(rows: list, *, platform: str | None = None) -> list:
    """Interleave virtual rows by score while preserving official rank order; keep upsolves last."""
    officials = [r for r in rows if (r.participation_type or "official") == "official"]
    virtuals = [r for r in rows if r.participation_type == "virtual"]
    upsolves = [r for r in rows if r.participation_type == "upsolve"]

    virtuals.sort(key=lambda r: (
        -(r.points or 0) if platform == "atcoder" else -(r.solved_count or 0),
        -(r.solved_count or 0) if platform == "atcoder" else -(r.points or 0),
        r.penalty_seconds or 0,
        r.handle,
    ))
    upsolves.sort(key=lambda r: (-_upsolved_count(r), getattr(r, "student_id", None) or r.handle))

    merged = []
    i = j = 0
    while i < len(officials) and j < len(virtuals):
        if _virtual_beats_official(virtuals[j], officials[i], platform=platform):
            merged.append(virtuals[j])
            j += 1
        else:
            merged.append(officials[i])
            i += 1
    merged.extend(officials[i:])
    merged.extend(virtuals[j:])
    merged.extend(upsolves)
    return merged


def _result_key(row, *, platform: str | None = None, use_global_rank: bool = True):
    handle = row.handle or ""
    if row.participation_type == "upsolve":
        return (2, -_upsolved_count(row), handle)
    score = _score_key(row, platform=platform)
    if row.participation_type == "virtual":
        return (1, score, handle)
    return (
        0,
        _rank_key(row, platform=platform, use_global_rank=use_global_rank),
        (0, row.global_rank) if row.global_rank is not None else (1, 0),
        score,
        handle,
    )


def rank_results(rows: list[ExternalContestResult], *, platform: str | None = None) -> list[ExternalContestResult]:
    """Choose the best account before assigning shared official ranks and interleaving VP rows."""
    best = {}
    for row in rows:
        row.participation_type = row.participation_type or "official"
        if row.participation_type != "official":
            row.team_rank = row.global_rank = None
    # Only rank official rows by global_rank when every official contestant has one;
    # otherwise (e.g., CF Div.3 before ratingChanges omits probationary contestants)
    # compare everyone by score and penalty so unranked newcomers aren't pushed behind lower scores.
    use_global_rank = all(r.global_rank is not None for r in rows if r.participation_type == "official")
    for row in sorted(rows, key=lambda r: _result_key(r, platform=platform, use_global_rank=use_global_rank)):
        best.setdefault(row.user_id, row)
    for row in rows:
        chosen = best[row.user_id]
        if row is chosen:
            continue
        for index, cell in (row.problems_json or {}).items():
            if cell.get("status") not in ("ac", "upsolved"):
                continue
            old = chosen.problems_json.get(index, {})
            stamp = cell.get("ac_time")
            if old.get("status") in ("ac", "upsolved") and (
                stamp is None or (old.get("ac_time") is not None and old["ac_time"] <= stamp)
            ):
                continue
            merged = cell.copy()
            # A virtual solve must never earn official first blood.
            if chosen.participation_type == "official" and row.participation_type != "official":
                merged.update(status="upsolved", time_seconds=None)
            chosen.problems_json[index] = merged
    deduped = list(best.values())
    use_global_rank = all(r.global_rank is not None for r in deduped if r.participation_type == "official")
    deduped.sort(key=lambda r: _result_key(r, platform=platform, use_global_rank=use_global_rank))
    previous = None
    rank = 0
    for position, row in enumerate(deduped, 1):
        if row.participation_type != "official":
            break
        key = _rank_key(row, platform=platform, use_global_rank=use_global_rank)
        if key != previous:
            rank = position
        row.team_rank = rank
        previous = key
    results = order_contest_results(deduped, platform=platform)
    apply_team_first_blood(results)
    return results


def _cf_api(client, method, **params):
    """CF can report rate limits as HTTP 429 or as a FAILED JSON response."""
    for attempt in range(3):
        response = client.get(f"{CF_API}/{method}", params=params)
        if response.status_code != 429:
            try:
                data = response.json()
            except ValueError:
                response.raise_for_status()
                raise
            comment = str(data.get("comment", "")).lower()
            if "limit exceeded" not in comment and "too many requests" not in comment:
                if method == "contest.ratingChanges" and data.get("status") == "FAILED" and (
                    "unavailable" in comment or "not available" in comment or "not rated" in comment
                ):
                    return []
                if data.get("status", "OK") != "OK":
                    raise ValueError(f"Codeforces {method} failed: {comment}")
                response.raise_for_status()
                return data["result"]
        retry = response.headers.get("Retry-After", "")
        delay = int(retry) if retry.isdigit() else 2 ** (attempt + 1)
        if attempt == 2 or delay > 30:
            raise ValueError(f"Codeforces {method} rate limit exceeded")
        time.sleep(max(delay, 1))


def _cf_penalty_seconds(contest, standings=None):
    # ICPC-style CF rounds use different wrong-answer costs. Infer the rule
    # from official rows with solved problems and a nonzero rejection count.
    if standings and standings.get("contest", {}).get("type") == "ICPC":
        costs = Counter()
        for row in standings.get("rows", []):
            ac = [p for p in row.get("problemResults", []) if (p.get("points") or 0) > 0]
            wrong = sum(p.get("rejectedAttemptCount", 0) for p in ac)
            if not wrong or row.get("penalty") is None or any(p.get("bestSubmissionTimeSeconds") is None for p in ac):
                continue
            minutes = row["penalty"] - sum(p["bestSubmissionTimeSeconds"] // 60 for p in ac)
            if minutes > 0 and minutes % wrong == 0:
                costs[minutes // wrong] += 1
        if costs:
            return costs.most_common(1)[0][0] * 60
    cached = (contest.extra or {}).get("cf_wrong_penalty_seconds")
    if cached is not None:
        return cached
    return 600 if re.search(r"Div\.\s*[34]\b|Educational Codeforces", contest.title or "", re.I) else 1200


def _cf_cached_problem_stamps(account, problems):
    solved = (account.stats_json or {}).get("solved_problems") or {}
    stamps = {}
    for problem in problems:
        meta = solved.get(problem["problem_id"])
        first = meta.get("first_ac") if isinstance(meta, dict) else None
        if isinstance(meta, list) and meta:
            first = meta[0]
        if first is not None:
            stamps[problem["index"]] = first
    return stamps


def _cf_upsolved_indices(account, problems, end):
    return {index: first for index, first in _cf_cached_problem_stamps(account, problems).items() if first >= end}


def _cf_cached_in_contest_indices(account, problems, start, end):
    return {index: first for index, first in _cf_cached_problem_stamps(account, problems).items() if start <= first < end}


def _cf_cells(account, problems, row, end, start):
    upsolved = _cf_upsolved_indices(account, problems, end)
    cells = {}
    attempts = row.get("problemResults") or []
    for i, problem in enumerate(problems):
        data = attempts[i] if i < len(attempts) else {}
        points, wrong = data.get("points") or 0, data.get("rejectedAttemptCount") or 0
        status = "ac" if points > 0 else "wa" if wrong else "none"
        if status != "ac" and problem["index"] in upsolved:
            status = "upsolved"
        elapsed = data.get("bestSubmissionTimeSeconds")
        stamp = start + elapsed if status == "ac" and elapsed is not None else upsolved.get(problem["index"])
        cells[problem["index"]] = _cell(status, elapsed, wrong, points, stamp)
    return cells


def _unranked_result(contest, account, cells, *, virtual=False, points=None, penalty=0, display=None):
    return ExternalContestResult(
        contest_id=contest.id, user_id=account.user_id, handle=account.handle, handle_display=display,
        participation_type="virtual" if virtual else "upsolve", global_rank=None, team_rank=None,
        solved_count=sum(c["status"] == "ac" for c in cells.values()), points=points,
        penalty_seconds=penalty, problems_json=cells,
    )


def _record_attempt(cell, accepted, elapsed, points, stamp):
    if cell["status"] == "ac":
        return
    if accepted:
        cell.update(status="ac", time_seconds=elapsed, points=points, ac_time=stamp)
    else:
        cell["status"] = "wa"
        cell["wrong_count"] += 1


def _mark_upsolves(cells, solved):
    for index, stamp in solved.items():
        if index not in cells:
            continue
        cell = cells[index]
        if cell["status"] != "ac":
            cells[index] = _cell("upsolved", ac_time=stamp)
            continue
        if stamp is not None and (cell.get("ac_time") is None or stamp < cell["ac_time"]):
            cell["ac_time"] = stamp


def _cf_session(start, submissions, by_index, wrong_penalty):
    cells = {index: _cell() for index in by_index}
    for sub in sorted(submissions, key=lambda s: (
        s.get("relativeTimeSeconds") or 0, s.get("creationTimeSeconds") or 0, s.get("id") or 0,
    )):
        index = sub["problem"]["index"]
        verdict = sub.get("verdict")
        if verdict in ("COMPILATION_ERROR", "TESTING", "SKIPPED"):
            continue
        elapsed = sub.get("relativeTimeSeconds")
        if elapsed is not None and elapsed < 0:
            elapsed = None
        _record_attempt(cells[index], verdict == "OK", elapsed, by_index[index]["points"], sub.get("creationTimeSeconds"))
    ac = [c for c in cells.values() if c["status"] == "ac"]
    penalty = sum((c["time_seconds"] or 0) // 60 * 60 + wrong_penalty * c["wrong_count"] for c in ac)
    return (-len(ac), penalty, start), cells


def _cf_post_contest(contest, account, problems, end, submissions, official=None, *, wrong_penalty=None):
    by_index = {p["index"]: p for p in problems}
    solved = _cf_upsolved_indices(account, problems, end)
    sessions = defaultdict(list)
    for sub in submissions:
        index = sub["problem"]["index"]
        if index not in by_index:
            continue
        if sub.get("verdict") == "OK":
            stamp = sub.get("creationTimeSeconds")
            if stamp is None or stamp >= end:
                if index not in solved or (stamp is not None and (solved[index] is None or stamp < solved[index])):
                    solved[index] = stamp
        author = sub.get("author") or {}
        if author.get("participantType") == "VIRTUAL":
            sessions[author.get("startTimeSeconds") or 0].append(sub)
    if official is not None:
        _mark_upsolves(official, {i: t for i, t in solved.items() if official[i]["status"] != "ac"})
        return
    if sessions:
        (_, penalty, _), cells = min(
            _cf_session(start, subs, by_index, wrong_penalty or _cf_penalty_seconds(contest))
            for start, subs in sessions.items()
        )
        _mark_upsolves(cells, solved)
        points = None
        if any(p["points"] is not None for p in problems):
            points = sum(c["points"] or 0 for c in cells.values() if c["status"] == "ac")
        return _unranked_result(contest, account, cells, virtual=True, points=points, penalty=penalty)
    if solved:
        cells = {index: _cell() for index in by_index}
        _mark_upsolves(cells, solved)
        return _unranked_result(contest, account, cells)


def _cf_problems(cid, standings):
    return [
        dict(index=p["index"], problem_id=f"{cid}{p['index']}", title=p["name"],
             url=f"https://codeforces.com/contest/{cid}/problem/{p['index']}",
             rating=p.get("rating"), points=p.get("points"))
        for p in standings["problems"]
    ]


def _codeforces(client, contest, accounts):
    cid = contest.external_id
    standings = _cf_api(client, "contest.standings", contestId=cid)
    problems = _cf_problems(cid, standings)
    if not problems:
        raise ValueError("Missing Codeforces problems")
    by_index = {p["index"]: p for p in problems}
    wrong_penalty = _cf_penalty_seconds(contest, standings)
    changes = _cf_api(client, "contest.ratingChanges", contestId=cid)
    ratings = {r["handle"].lower(): r for r in changes}
    # Public standings may exclude probationary contestants. Use a single
    # rank population whenever rating ranks are available.
    rated_ranks = any(r.get("rank") is not None for r in changes) or any(
        _history(a, cid).get("rank") is not None for a in accounts
    )
    handles = {a.handle.lower(): a for a in accounts}
    has_points = any(p["points"] is not None for p in problems)
    start = int(contest.start_time.timestamp())
    end = start + contest.duration_seconds
    results = []
    official_handles = {}
    for row in standings["rows"]:
        for member in row["party"]["members"]:
            key = member.get("handle", "").lower()
            if key not in handles:
                continue
            account = handles[key]
            cells = _cf_cells(account, problems, row, end, start)
            official_handles[key] = cells
            rating = ratings.get(key, {})
            cached = _history(account, cid)
            results.append(ExternalContestResult(
                contest_id=contest.id, user_id=account.user_id, handle=account.handle,
                participation_type="official",
                global_rank=rating.get("rank", cached.get("rank")) if rated_ranks else row.get("rank"),
                points=row.get("points") if has_points else None,
                penalty_seconds=(row.get("penalty") or 0) * 60,
                solved_count=sum(c["status"] == "ac" for c in cells.values()), problems_json=cells,
                **_rating_fields(rating.get("oldRating", cached.get("old_rating")),
                                 rating.get("newRating", cached.get("new_rating"))),
            ))
    if end <= utcnow().timestamp():
        # Anonymous contest.standings omits newcomer/probationary contestants and
        # out-of-competition live entries. Prioritize accounts present in ratingChanges
        # or cached history so they are fetched before any CF rate limit can trigger.
        missing_official = {
            a.handle.lower()
            for a in accounts
            if a.handle.lower() not in official_handles and (a.handle.lower() in ratings or _history(a, cid))
        }
        ordered_accounts = [a for a in accounts if a.handle.lower() in missing_official] + [
            a for a in accounts if a.handle.lower() not in missing_official
        ]
        for account in ordered_accounts:
            submissions = _cf_api(client, "contest.status", contestId=cid, handle=account.handle)
            if not isinstance(submissions, list):
                raise ValueError("Invalid Codeforces contest submissions")
            key = account.handle.lower()
            if key in official_handles:
                _cf_post_contest(contest, account, problems, end, submissions, official_handles[key])
                continue
            rating = ratings.get(key, {})
            cached = _history(account, cid)
            official_subs = [
                sub for sub in submissions
                if (sub.get("author") or {}).get("participantType") in ("CONTESTANT", "OUT_OF_COMPETITION")
                and sub.get("verdict") != "SKIPPED"
                and sub["problem"]["index"] in by_index
            ]
            if official_subs or rating or cached:
                (negative_count, penalty, _), cells = _cf_session(start, official_subs, by_index, wrong_penalty)
                if not official_subs:
                    for index, stamp in _cf_cached_in_contest_indices(account, problems, start, end).items():
                        if cells[index]["status"] != "ac":
                            cells[index] = _cell("ac", stamp - start, 0, by_index[index]["points"], stamp)
                    ac = [c for c in cells.values() if c["status"] == "ac"]
                    solved_count = len(ac)
                    penalty = sum((c["time_seconds"] or 0) // 60 * 60 + wrong_penalty * c["wrong_count"] for c in ac)
                else:
                    solved_count = -negative_count
                _cf_post_contest(contest, account, problems, end, submissions, cells)
                official_handles[key] = cells
                points = sum(c["points"] or 0 for c in cells.values() if c["status"] == "ac") if has_points else None
                results.append(ExternalContestResult(
                    contest_id=contest.id, user_id=account.user_id, handle=account.handle,
                    participation_type="official", global_rank=rating.get("rank", cached.get("rank")),
                    points=points, penalty_seconds=penalty, solved_count=solved_count, problems_json=cells,
                    **_rating_fields(rating.get("oldRating", cached.get("old_rating")),
                                     rating.get("newRating", cached.get("new_rating"))),
                ))
                continue
            result = _cf_post_contest(contest, account, problems, end, submissions, wrong_penalty=wrong_penalty)
            if result:
                results.append(result)
    contest.extra = {**(contest.extra or {}), "cf_wrong_penalty_seconds": wrong_penalty}
    return problems, results


def _atcoder_problem_rows(cid, rows, models):
    problems = []
    for row in rows:
        if row["contest_id"] != cid:
            continue
        pid = row["problem_id"]
        index = row.get("problem_index") or pid.rsplit("_", 1)[-1].upper()
        difficulty = (models.get(pid) or {}).get("difficulty")
        problems.append(dict(
            index=index, problem_id=pid, title=row.get("title") or row.get("name") or index,
            url=f"https://atcoder.jp/contests/{cid}/tasks/{pid}",
            rating=round(difficulty) if difficulty is not None else None, points=row.get("points"),
        ))
    return sorted(problems, key=lambda p: p["index"])


def _atcoder_problems_from_task_info(cid, task_info, models=None):
    models = models or {}
    problems = []
    for row in task_info or []:
        if not isinstance(row, dict):
            continue
        pid = str(row.get("TaskScreenName") or "").strip()
        if not pid:
            continue
        index = str(row.get("Assignment") or "").strip() or pid.rsplit("_", 1)[-1].upper()
        title = html.unescape(str(row.get("TaskName") or "")).strip() or index
        difficulty = (models.get(pid) or {}).get("difficulty")
        problems.append(dict(
            index=index, problem_id=pid, title=title,
            url=f"{ATCODER_BASE}/contests/{cid}/tasks/{pid}",
            rating=round(difficulty) if difficulty is not None else None, points=None,
        ))
    return problems


def _atcoder_problems_from_tasks_html(client, cid, models=None):
    models = models or {}
    try:
        page = client.get(f"{ATCODER_BASE}/contests/{cid}/tasks").raise_for_status().text
    except httpx.HTTPError:
        return []
    tbody = re.search(r"<tbody\b[^>]*>(.*?)</tbody>", page, re.S | re.I)
    if not tbody:
        return []
    problems = []
    seen = set()
    link_re = re.compile(
        rf"""<a\b[^>]*href=["']/contests/{re.escape(cid)}/tasks/([^/"'?#]+)["'][^>]*>(.*?)</a>""",
        re.S | re.I,
    )
    for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", tbody[1], re.S | re.I):
        links = link_re.findall(tr)
        if not links:
            continue
        pid = links[0][0].strip()
        if not pid or pid in seen:
            continue
        seen.add(pid)
        index = html.unescape(re.sub(r"<[^>]*>", "", links[0][1])).strip() or pid.rsplit("_", 1)[-1].upper()
        title = html.unescape(re.sub(r"<[^>]*>", "", links[1][1])).strip() if len(links) >= 2 else index
        difficulty = (models.get(pid) or {}).get("difficulty")
        problems.append(dict(
            index=index, problem_id=pid, title=title or index,
            url=f"{ATCODER_BASE}/contests/{cid}/tasks/{pid}",
            rating=round(difficulty) if difficulty is not None else None, points=None,
        ))
    return problems


def _atcoder_problems(client, cid, *, task_info=None, fetch_kenkoooo: bool = True):
    if not fetch_kenkoooo:
        return _atcoder_problems_from_task_info(cid, task_info, {}) if task_info is not None else []
    models = _optional(client, f"{KENKOOOO}/resources/problem-models.json") or {}
    if task_info is not None:
        rows = _optional(client, f"{KENKOOOO}/resources/contest-problem.json")
        kenkoooo_problems = _atcoder_problem_rows(cid, rows, models) if isinstance(rows, list) else []
        info_problems = _atcoder_problems_from_task_info(cid, task_info, models)
        if not kenkoooo_problems:
            return info_problems
        by_pid = {p["problem_id"]: p for p in kenkoooo_problems}
        merged = []
        for item in info_problems:
            existing = by_pid.pop(item["problem_id"], None)
            if existing:
                if existing.get("title") in (None, "", existing["index"]) and item.get("title"):
                    existing = {**existing, "title": item["title"]}
                merged.append(existing)
            else:
                merged.append(item)
        merged.extend(by_pid.values())
        return merged or kenkoooo_problems
    rows = _get(client, f"{KENKOOOO}/resources/contest-problem.json")
    return _atcoder_problem_rows(cid, rows, models)


def _atcoder_auth_get(client, url, session: AtCoderSessionHandle, **params):
    if not session or not session.active:
        return None
    response = client.get(url, params=params or None, headers=session.headers(), follow_redirects=False)
    if not session.handle_response(response):
        return None
    response.raise_for_status()
    return response


def _atcoder_standings(client, cid, session: AtCoderSessionHandle):
    response = _atcoder_auth_get(client, f"{ATCODER_BASE}/contests/{cid}/standings/json", session)
    if response is None:
        return None
    data = response.json()
    if not isinstance(data, dict) or not isinstance(data.get("StandingsData"), list):
        raise ValueError("Invalid AtCoder standings JSON")
    return data


_ATCODER_TIME_RE = re.compile(r"<time\b[^>]*>\s*(\d{4}-\d\d-\d\d\s+\d\d:\d\d:\d\d[+-]\d\d:?\d\d)\s*</time>", re.I)
_ATCODER_USER_RE = re.compile(r"""href=["']/users/([^/"'?#]+)["']""", re.I)
_ATCODER_SCORE_RE = re.compile(
    r"""class=["'][^"']*submission-score[^"']*["'][^>]*?(?:data-id=["'](\d+)["'][^>]*)?>\s*([0-9]+(?:\.[0-9]+)?)\s*<""",
    re.S | re.I,
)
_ATCODER_DATA_ID_RE = re.compile(r"""data-id=["'](\d+)["']""", re.I)
_ATCODER_LABEL_RE = re.compile(r"""<span\b[^>]*class=["'][^"']*\blabel\b[^"']*["'][^>]*>\s*([^<]+?)\s*</span>""", re.S | re.I)


def _parse_atcoder_submissions_html(page: str, cid: str, handle: str) -> list[dict]:
    tbody = re.search(r"<tbody\b[^>]*>(.*?)</tbody>", page, re.S | re.I)
    if not tbody:
        return []
    task_re = re.compile(rf"""href=["']/contests/{re.escape(cid)}/tasks/([^/"'?#]+)["']""", re.I)
    sub_id_re = re.compile(rf"""href=["']/contests/{re.escape(cid)}/submissions/(\d+)["']""", re.I)
    target_lower = handle.lower()
    parsed = []
    for tr in re.findall(r"<tr\b[^>]*>(.*?)</tr>", tbody[1], re.S | re.I):
        user_match = _ATCODER_USER_RE.search(tr)
        if not user_match or user_match[1].strip().lower() != target_lower:
            continue
        time_match = _ATCODER_TIME_RE.search(tr)
        task_match = task_re.search(tr)
        if not (time_match and task_match):
            continue
        try:
            epoch = int(datetime.strptime(time_match[1].strip(), "%Y-%m-%d %H:%M:%S%z").timestamp())
        except ValueError:
            continue
        pid = task_match[1].strip()
        sid_match = _ATCODER_DATA_ID_RE.search(tr) or sub_id_re.search(tr)
        sid = int(sid_match[1]) if sid_match else None
        score_match = _ATCODER_SCORE_RE.search(tr)
        point = float(score_match[2]) if score_match else None
        verdict = ""
        for label in _ATCODER_LABEL_RE.findall(tr):
            token = html.unescape(label).strip()
            if not token:
                continue
            if "/" in token or token[0].isdigit():
                verdict = "WJ"
                break
            verdict = token
            break
        if not verdict:
            continue
        row = {
            "id": sid,
            "epoch_second": epoch,
            "problem_id": pid,
            "contest_id": cid,
            "result": verdict,
        }
        anchor = re.match(r"[^>]*>(.*?)</a>", tr[task_match.end():], re.S | re.I)
        if anchor:
            row["title"] = html.unescape(re.sub(r"<[^>]+>", "", anchor[1])).strip()
        if point is not None:
            row["point"] = point
        parsed.append(row)
    return parsed


def _atcoder_direct_submissions(client, handle: str, cid: str, session: AtCoderSessionHandle, *, status=None) -> list[dict] | None:
    """Fetch all submissions for one handle in one AtCoder contest directly using REVEL_SESSION."""
    if not session or not session.active:
        return None
    collected = []
    seen_ids = set()
    previous_page = None
    for page_num in range(1, ATCODER_SUBMISSIONS_MAX_PAGES + 1):
        params = {"f.User": handle}
        if status:
            params["f.Status"] = status
        if page_num > 1:
            params["page"] = str(page_num)
        response = _atcoder_auth_get(client, f"{ATCODER_BASE}/contests/{cid}/submissions", session, **params)
        if response is None:
            return None
        body = response.text
        rows = _parse_atcoder_submissions_html(body, cid, handle)
        if not rows or rows == previous_page:
            break
        previous_page = rows
        for row in rows:
            sid = row.get("id")
            if sid is not None:
                if sid in seen_ids:
                    continue
                seen_ids.add(sid)
            collected.append(row)
        if not re.search(rf"""href=["'][^"']*[?&]page={page_num + 1}(?:[&"'])""", html.unescape(body)):
            break
    collected.sort(key=lambda r: (r["epoch_second"], r.get("id") or 0))
    return collected


def _submissions(client, handle, cid, start):
    def fetch_page(cursor):
        return _get(client, f"{KENKOOOO}/atcoder-api/v3/user/submissions", user=handle, from_second=cursor)

    rows = iter_submissions(fetch_page, start, ATCODER_PAGE_SIZE)
    return sorted((r for r in rows if cid is None or r["contest_id"] == cid), key=lambda r: r["epoch_second"])


def _atcoder_window(submissions, duration):
    """Find the earliest inclusive window with the most distinct accepted tasks."""
    counts = Counter()
    right = best = 0
    window = None
    for left, sub in enumerate(submissions):
        end = sub["epoch_second"] + duration
        while right < len(submissions) and submissions[right]["epoch_second"] <= end:
            candidate = submissions[right]
            if candidate["result"] == "AC":
                counts[candidate["problem_id"]] += 1
            right += 1
        if len(counts) > best:
            best = len(counts)
            window = slice(left, right)
        if sub["result"] == "AC":
            pid = sub["problem_id"]
            counts[pid] -= 1
            if not counts[pid]:
                del counts[pid]
    return window if best >= 2 else None


def _atcoder_attempt(sub, problem, cells, elapsed):
    if sub["result"] not in ("CE", "WJ", "WR"):
        _record_attempt(cells[problem["index"]], sub["result"] == "AC", elapsed,
                        sub.get("point", problem["points"]), sub["epoch_second"])


def _atcoder_standing_official_result(
    contest, account, problems, standing_row, rating, cached, post_submissions, *, standings_fixed: bool = True,
):
    """Build an official AtCoder result directly from standings/json and overlay post-contest upsolves."""
    start = int(contest.start_time.timestamp())
    end = start + contest.duration_seconds
    by_pid = {p["problem_id"]: p for p in problems}
    cells = {p["index"]: _cell() for p in problems}
    task_results = standing_row.get("TaskResults") or {}
    for pid, tr in task_results.items():
        if pid not in by_pid or not isinstance(tr, dict):
            continue
        index = by_pid[pid]["index"]
        raw_score = tr.get("Score") or 0
        score = raw_score / 100 if raw_score % 100 else raw_score // 100
        status_code = tr.get("Status")
        if status_code == 1 and raw_score > 0:
            raw_elapsed = tr.get("Elapsed")
            elapsed = int(raw_elapsed) // 1_000_000_000 if raw_elapsed is not None else None
            ac_time = start + elapsed if elapsed is not None else None
            wrong = int(tr.get("Penalty") or 0)
            cells[index] = _cell("ac", elapsed, wrong, score, ac_time)
        else:
            wrong = int(tr.get("Failure") or tr.get("Penalty") or 0)
            if raw_score > 0:
                cells[index] = _cell("wa", None, wrong, score, None)
            elif wrong > 0:
                cells[index] = _cell("wa", None, wrong, None, None)

    for sub in post_submissions or ():
        pid = sub.get("problem_id")
        if pid not in by_pid:
            continue
        epoch = sub["epoch_second"]
        if epoch < end or sub.get("result") != "AC":
            continue
        cell = cells[by_pid[pid]["index"]]
        if cell["status"] not in ("ac", "upsolved"):
            cell.update(status="upsolved", time_seconds=epoch - start, ac_time=epoch)

    ac = [c for c in cells.values() if c["status"] == "ac"]
    total = standing_row.get("TotalResult") or {}
    raw_total_score = total.get("Score")
    if raw_total_score is not None:
        points = raw_total_score / 100 if raw_total_score % 100 else raw_total_score // 100
    else:
        points = sum(c["points"] or 0 for c in ac)
    raw_total_elapsed = total.get("Elapsed")
    if raw_total_elapsed is not None:
        penalty = int(raw_total_elapsed) // 1_000_000_000
    else:
        penalty = max((c["time_seconds"] for c in ac if c["time_seconds"] is not None), default=0) + 300 * sum(
            c["wrong_count"] for c in ac
        )

    global_rank = rating.get("Place")
    if global_rank is None:
        global_rank = standing_row.get("Rank")
    if global_rank is None:
        global_rank = cached.get("rank")

    old_rating = rating.get("OldRating", cached.get("old_rating"))
    new_rating = rating.get("NewRating", cached.get("new_rating"))
    if standings_fixed and old_rating is None and new_rating is None and standing_row.get("IsRated"):
        old_rating = standing_row.get("OldRating")
        new_rating = standing_row.get("Rating")

    return ExternalContestResult(
        contest_id=contest.id, user_id=account.user_id, handle=account.handle, problems_json=cells,
        participation_type="official", global_rank=global_rank, solved_count=len(ac),
        points=points, penalty_seconds=penalty,
        **_rating_fields(old_rating, new_rating, rating.get("Performance", cached.get("performance"))),
    )


def _atcoder_results(
    contest, accounts, problems, ratings, submissions_for, *, standings_by_handle=None, standings_fixed: bool = True,
):
    cid = contest.external_id
    start = int(contest.start_time.timestamp())
    by_pid = {p["problem_id"]: p for p in problems}
    end = start + contest.duration_seconds
    standings_by_handle = standings_by_handle or {}
    results = []
    for account in accounts:
        key = account.handle.lower()
        rating = ratings.get(key, {})
        cached = _history(account, cid)
        standing_row = standings_by_handle.get(key)
        submissions = [sub for sub in submissions_for(account)
                       if sub["problem_id"] in by_pid]
        if standing_row is not None and (
            standing_row.get("TaskResults")
            or (standing_row.get("TotalResult") or {}).get("Count")
            or rating
            or cached
        ):
            results.append(_atcoder_standing_official_result(
                contest, account, problems, standing_row, rating, cached, submissions,
                standings_fixed=standings_fixed,
            ))
            continue
        # Even an account synced after the contest may have started a VP since that sync.
        cells = {p["index"]: _cell() for p in problems}
        participated = bool(rating or cached or (submissions and submissions[0]["epoch_second"] < end))
        if not participated:
            solved = {by_pid[sub["problem_id"]]["index"]: sub["epoch_second"]
                      for sub in reversed(submissions) if sub["result"] == "AC"}
            if not solved:
                continue
            window = _atcoder_window(submissions, contest.duration_seconds)
            points = None
            if window:
                for sub in submissions[window]:
                    _atcoder_attempt(sub, by_pid[sub["problem_id"]], cells, None)
                points = sum(c["points"] or 0 for c in cells.values() if c["status"] == "ac")
            _mark_upsolves(cells, solved)
            results.append(_unranked_result(contest, account, cells, virtual=bool(window), points=points))
            continue
        for sub in submissions:
            elapsed = sub["epoch_second"] - start
            problem = by_pid[sub["problem_id"]]
            cell = cells[problem["index"]]
            if elapsed < contest.duration_seconds:
                _atcoder_attempt(sub, problem, cells, elapsed)
            elif sub["result"] == "AC" and cell["status"] not in ("ac", "upsolved"):
                cell.update(status="upsolved", time_seconds=elapsed, ac_time=sub["epoch_second"])
        ac = [c for c in cells.values() if c["status"] == "ac"]
        penalty = max((c["time_seconds"] for c in ac), default=0) + 300 * sum(c["wrong_count"] for c in ac)
        results.append(ExternalContestResult(
            contest_id=contest.id, user_id=account.user_id, handle=account.handle, problems_json=cells,
            participation_type="official", global_rank=rating.get("Place", cached.get("rank")), solved_count=len(ac),
            points=sum(c["points"] or 0 for c in ac), penalty_seconds=penalty,
            **_rating_fields(rating.get("OldRating", cached.get("old_rating")),
                             rating.get("NewRating", cached.get("new_rating")),
                             rating.get("Performance", cached.get("performance"))),
        ))
    return problems, results


def _atcoder(client, contest, accounts, *, session: AtCoderSessionHandle | None = None):
    cid = contest.external_id
    start = int(contest.start_time.timestamp())
    end = start + contest.duration_seconds
    is_finished = end <= utcnow().timestamp()
    if session is None:
        session = load_atcoder_session(None)
    standings_data = _atcoder_standings(client, cid, session) if session.active else None
    task_info = standings_data.get("TaskInfo") if standings_data else None
    problems = _atcoder_problems(client, cid, task_info=task_info, fetch_kenkoooo=is_finished)
    previous_ids = {p["problem_id"] for p in contest.problems_json or []}
    if not problems or not previous_ids.issubset(p["problem_id"] for p in problems):
        raise ValueError("Incomplete AtCoder contest problems")
    data = _optional(client, f"{ATCODER_BASE}/contests/{cid}/results/json") if is_finished else []
    if not isinstance(data, list):
        data = []
    ratings = {r["UserScreenName"].lower(): r for r in data if r.get("UserScreenName")}
    standings_by_handle = (
        {
            r["UserScreenName"].lower(): r
            for r in standings_data.get("StandingsData", [])
            if isinstance(r, dict) and r.get("UserScreenName")
        }
        if standings_data
        else {}
    )
    standings_fixed = (
        bool(standings_data.get("Fixed"))
        if standings_data and "Fixed" in standings_data
        else is_finished
    )
    submissions_unavailable = False

    def fetch_submissions(account):
        nonlocal submissions_unavailable
        # AtCoder disables /contests/{cid}/submissions during live contests (HTTP 404);
        # standings/json already contains live per-task progress, and no upsolves/VPs exist yet.
        if not is_finished:
            return []
        if session.active and not submissions_unavailable:
            try:
                direct = _atcoder_direct_submissions(client, account.handle, cid, session)
            except httpx.HTTPStatusError as exc:
                if exc.response is not None and exc.response.status_code in (403, 404) and standings_data is not None:
                    submissions_unavailable = True
                    return []
                raise
            if direct is not None:
                return [s for s in direct if s["epoch_second"] >= start]
        if standings_data is not None and submissions_unavailable:
            return []
        return _submissions(client, account.handle, cid, start)

    return _atcoder_results(
        contest, accounts, problems, ratings, fetch_submissions,
        standings_by_handle=standings_by_handle,
        standings_fixed=standings_fixed,
    )


def _nowcoder_cells(problems, scores, start):
    by_id = {str(s["problemId"]): s for s in scores if s.get("problemId") is not None}
    cells = {}
    for i, problem in enumerate(problems):
        score = by_id.get(problem["problem_id"], {})
        if not by_id and i < len(scores):
            score = scores[i]
        wrong = score.get("failedCount") or 0
        accepted = score.get("accepted", (score.get("score") or 0) > 0)
        status = "ac" if accepted else "wa" if wrong else "none"
        reach = score.get("reachTime")
        elapsed = int(reach) // 1000 if reach is not None and reach >= 0 else None
        if accepted and elapsed is None and score.get("acceptedTime") is not None:
            # Some ICPC standings provide only an absolute millisecond timestamp.
            stamp = int(score["acceptedTime"]) // 1000
            if stamp >= start:
                elapsed = stamp - start
        cells[problem["index"]] = _cell(status, elapsed, wrong, score.get("score"),
                                       start + elapsed if accepted and elapsed is not None else None)
    return cells


def _nowcoder_page_count(payload):
    info = payload.get("basicInfo")
    info = info if isinstance(info, dict) else {}

    def positive(*values):
        for value in values:
            try:
                number = int(value)
            except (TypeError, ValueError, OverflowError):
                continue
            if number > 0:
                return number
        return None

    pages = positive(info.get("pageCount"), payload.get("pageCount"),
                     payload.get("totalPage"), payload.get("totalPages"))
    if pages:
        return pages
    count = positive(info.get("totalCount"), payload.get("totalCount"))
    size = positive(payload.get("pageSize"), info.get("pageSize")) or NC_UPSOLVE_PAGE_SIZE
    return (count + size - 1) // size if count else None


def _nowcoder_status(client, cid, uid, end, *, strict=False):
    """Query by UID once for both the contest nickname and post-contest solves."""
    fetch = _get if strict else _optional
    previous = total_pages = None
    for page in range(1, NC_UPSOLVE_MAX_PAGES + 1):
        data = fetch(client, f"{NC_API}/status-list", id=cid, searchUserName=uid,
                     page=page, pageSize=NC_UPSOLVE_PAGE_SIZE)
        payload = data.get("data") if isinstance(data, dict) else None
        rows = payload
        if isinstance(payload, dict):
            total_pages = _nowcoder_page_count(payload) or total_pages
            rows = payload.get("data")
            if rows is None:
                rows = payload.get("list")
        if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
            if strict:
                raise ValueError("Missing NowCoder status data")
            break
        if not rows:
            break

        if rows == previous:
            break
        previous = rows
        stamps = []
        for row in rows:
            raw_time = row.get("submitTime")
            stamp = None
            if raw_time is not None:
                try:
                    stamp = int(raw_time) // 1000
                    stamps.append(stamp)
                except (ValueError, TypeError, OverflowError) as exc:
                    if strict:
                        raise ValueError("Invalid NowCoder submitTime") from exc
            if str(row.get("userId", row.get("uid"))) == uid:
                yield row, stamp

        if total_pages is not None:
            if page >= total_pages:
                break
        elif len(rows) < NC_UPSOLVE_PAGE_SIZE:
            break
        # Only infer the next page is older when the whole page is ordered.
        if len(stamps) == len(rows) and stamps[-1] < end and all(a >= b for a, b in zip(stamps, stamps[1:])):
            break


def _upsolves(submissions, end, problems, cells):
    indices = {p["problem_id"]: p["index"] for p in problems}
    for row, stamp in submissions:
        if stamp is None or stamp < end:
            continue
        index = row.get("index") or row.get("problemIndex") or indices.get(str(row.get("problemId")))
        verdict = row.get("statusMessage") or row.get("result") or row.get("status")
        if not row.get("accepted") and verdict not in ("答案正确", "Accepted", "AC"):
            continue
        if index in cells and cells[index]["status"] != "ac":
            cell = cells[index]
            cell.update(status="upsolved", ac_time=min(stamp, cell.get("ac_time") or stamp))


def _nowcoder_rank_data(client, cid, nickname=None):
    # limit truncates the global standings before name filtering. pageSize
    # controls the response size. Post-contest solves come from status-list.
    params = dict(id=cid, page=1, pageSize=50 if nickname else 1, limit=0, onlyContestRank=True)
    if nickname:
        params["searchUserName"] = nickname
    return _get(client, f"{NC_API}/real-time-rank-data", **params)["data"]


def _nowcoder_problems(cid, data):
    return [
        dict(index=p["name"], problem_id=str(p["problemId"]), title=p["name"],
             url=f"{BASE}/{cid}/{p['name']}", points=p.get("score"), rating=None)
        for p in data["problemData"]
    ]


def _nowcoder_names(client, account, submissions, end, nicknames, *, strict):
    # Contest records can retain an earlier name. Do not write it to the profile cache.
    seen = set()
    for sub, _ in sorted(submissions, key=lambda item: item[1] is None or item[1] >= end):
        name = (sub.get("userName") or "").strip()
        if name and name not in seen:
            seen.add(name)
            yield name

    name = nicknames.get(account.id) or (account.stats_json or {}).get("nickname")
    if not name:
        profile = client.get(f"{BASE}/profile/{account.handle}")
        if profile.status_code == 404 and not strict:
            return
        name = profile_nickname(profile.raise_for_status().text)
        if not name:
            if strict:
                raise ValueError("Missing NowCoder nickname")
            return
        nicknames[account.id] = name
    if name not in seen:
        yield name


def _nowcoder_result(contest, account, problems, nickname, row, submissions):
    cid, uid = contest.external_id, account.handle
    start = int(contest.start_time.timestamp())
    cells = _nowcoder_cells(problems, row["scoreList"] if row else [], start)
    _upsolves(submissions, start + contest.duration_seconds, problems, cells)
    if not row:
        if any(c["status"] == "upsolved" for c in cells.values()):
            return _unranked_result(contest, account, cells, display=nickname[:128])
        return None
    rating = _history(account, cid)
    return ExternalContestResult(
        contest_id=contest.id, user_id=account.user_id, handle=uid, handle_display=nickname[:128],
        participation_type="official", global_rank=row.get("ranking"),
        solved_count=row["acceptedCount"], points=row.get("totalScore"),
        penalty_seconds=int(row.get("penaltyTime") or 0) // 1000, problems_json=cells,
        **_rating_fields(rating.get("old_rating"), rating.get("new_rating")),
    )


def _nowcoder(client, contest, accounts, *, nicknames=None, strict=False):
    cid = contest.external_id
    end = int(contest.start_time.timestamp()) + contest.duration_seconds
    nicknames = {} if nicknames is None else nicknames
    problems = contest.problems_json if strict else _nowcoder_problems(cid, _nowcoder_rank_data(client, cid))
    results = []
    for account in accounts:
        uid = account.handle
        submissions = list(_nowcoder_status(client, cid, uid, end, strict=strict))
        row = display = None
        for name in _nowcoder_names(client, account, submissions, end, nicknames, strict=strict):
            data = _nowcoder_rank_data(client, cid, name)
            if not problems:
                problems = _nowcoder_problems(cid, data)
            if not problems:
                raise ValueError("Missing NowCoder problems")
            display = display or name
            row = next((r for r in data["rankData"] if str(r.get("uid")) == uid), None)
            if row:
                display = row.get("userName") or name
                break
        if display:
            result = _nowcoder_result(contest, account, problems, display, row, submissions)
            if result:
                results.append(result)
    return problems, results


FETCH_STANDINGS = {"codeforces": _codeforces, "atcoder": _atcoder, "nowcoder": _nowcoder}
