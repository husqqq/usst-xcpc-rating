"""Normalize platform standings without mixing post-contest solves into scores."""

from __future__ import annotations

import httpx

from app.models import ExternalContestResult, utcnow
from app.platforms.atcoder import ATCODER_MAX_PAGES, ATCODER_PAGE_SIZE, CN_TZ
from app.platforms.nowcoder import BASE, profile_nickname

KENKOOOO = "https://kenkoooo.com/atcoder"
NC_API = "https://ac.nowcoder.com/acm-heavy/acm/contest"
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


def _history(account, cid):
    for row in reversed(account.history_json or []):
        screen = str(row.get("contest_screen") or "").split(".")[0]
        if str(row.get("contest_id")) == cid or screen == cid:
            return row
    return {}


def _cell(status="none", elapsed=None, wrong=0, points=None, first=False):
    return dict(status=status, time_seconds=elapsed, wrong_count=wrong, points=points, first_blood=first)


def _rank_key(row):
    if row.global_rank is not None:
        return (0, row.global_rank)
    return (1, -row.solved_count, -(row.points or 0), row.penalty_seconds)


def rank_results(rows: list[ExternalContestResult]) -> list[ExternalContestResult]:
    """Choose the best account before assigning shared competition ranks."""
    best = {}
    for row in sorted(rows, key=lambda r: (_rank_key(r), -r.solved_count, -(r.points or 0), r.penalty_seconds)):
        best.setdefault(row.user_id, row)
    results = list(best.values())
    previous = None
    rank = 0
    for position, row in enumerate(results, 1):
        key = _rank_key(row)
        if key != previous:
            rank = position
        row.team_rank = rank
        previous = key
    return results


def _cf_cells(account, problems, row, end):
    solved = (account.stats_json or {}).get("solved_problems") or {}
    cells = {}
    attempts = row.get("problemResults") or []
    for i, problem in enumerate(problems):
        data = attempts[i] if i < len(attempts) else {}
        points, wrong = data.get("points") or 0, data.get("rejectedAttemptCount") or 0
        status = "ac" if points > 0 else "wa" if wrong else "none"
        meta = solved.get(problem["problem_id"])
        first = meta.get("first_ac") if isinstance(meta, dict) else None
        if isinstance(meta, list) and meta:
            first = meta[0]
        if status != "ac" and first and first >= end:
            status = "upsolved"
        cells[problem["index"]] = _cell(status, data.get("bestSubmissionTimeSeconds"), wrong, points)
    return cells


def _codeforces(client, contest, accounts):
    cid = contest.external_id
    standings = _get(client, f"{CF_API}/contest.standings", contestId=cid)["result"]
    problems = [
        dict(index=p["index"], problem_id=f"{cid}{p['index']}", title=p["name"],
             url=f"https://codeforces.com/contest/{cid}/problem/{p['index']}",
             rating=p.get("rating"), points=p.get("points"))
        for p in standings["problems"]
    ]
    changes = _optional(client, f"{CF_API}/contest.ratingChanges", contestId=cid) or {}
    ratings = {r["handle"].lower(): r for r in changes.get("result") or []}
    handles = {a.handle.lower(): a for a in accounts}
    end = int(contest.start_time.timestamp()) + contest.duration_seconds
    results = []
    for row in standings["rows"]:
        for member in row["party"]["members"]:
            key = member.get("handle", "").lower()
            if key not in handles:
                continue
            account = handles[key]
            cells = _cf_cells(account, problems, row, end)
            rating = ratings.get(key, {})
            cached = _history(account, cid)
            results.append(ExternalContestResult(
                contest_id=contest.id, user_id=account.user_id, handle=account.handle,
                global_rank=row.get("rank"), points=row.get("points"), penalty_seconds=(row.get("penalty") or 0) * 60,
                solved_count=sum(c["status"] == "ac" for c in cells.values()), problems_json=cells,
                **_rating_fields(rating.get("oldRating", cached.get("old_rating")),
                                 rating.get("newRating", cached.get("new_rating"))),
            ))
    return problems, results


def _atcoder_problems(client, cid):
    rows = _get(client, f"{KENKOOOO}/resources/contest-problem.json")
    models = _optional(client, f"{KENKOOOO}/resources/problem-models.json") or {}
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


def _submissions(client, handle, cid, start):
    cursor = start
    seen = set()
    submissions = []
    for _ in range(ATCODER_MAX_PAGES):
        page = _get(client, f"{KENKOOOO}/atcoder-api/v3/user/submissions", user=handle, from_second=cursor)
        for row in page:
            if row.get("contest_id") != cid or row["epoch_second"] < start:
                continue
            if "id" in row:
                if row["id"] in seen:
                    continue
                seen.add(row["id"])
            submissions.append(row)
        if len(page) < ATCODER_PAGE_SIZE:
            break
        latest = max(r["epoch_second"] for r in page)
        if latest <= cursor:
            break
        cursor = latest
    return sorted(submissions, key=lambda row: row["epoch_second"])


def _atcoder(client, contest, accounts):
    cid = contest.external_id
    start = int(contest.start_time.timestamp())
    problems = _atcoder_problems(client, cid)
    by_pid = {p["problem_id"]: p for p in problems}
    data = _optional(client, f"https://atcoder.jp/contests/{cid}/results/json")
    if not isinstance(data, list):
        data = []
    ratings = {r["UserScreenName"].lower(): r for r in data if r.get("UserScreenName")}
    start_day = contest.start_time.astimezone(CN_TZ).date().isoformat()
    results = []
    for account in accounts:
        rating = ratings.get(account.handle.lower(), {})
        cached = _history(account, cid)
        stats = account.stats_json or {}
        if not (rating or cached) and account.synced_at and "daily_sub" in stats:
            # An older cache cannot rule out a new contest appearance.
            complete = account.synced_at.timestamp() >= start + contest.duration_seconds
            if complete and max(stats["daily_sub"], default="") < start_day:
                continue
        cells = {p["index"]: _cell() for p in problems}
        participated = bool(rating or cached)
        for sub in _submissions(client, account.handle, cid, start):
            elapsed = sub["epoch_second"] - start
            problem = by_pid.get(sub["problem_id"])
            if not problem:
                continue
            cell = cells[problem["index"]]
            if cell["status"] in ("ac", "upsolved"):
                continue
            if elapsed >= contest.duration_seconds:
                if sub["result"] == "AC":
                    cell.update(status="upsolved", time_seconds=elapsed)
                continue
            participated = True
            if sub["result"] == "AC":
                cell.update(status="ac", time_seconds=elapsed, points=sub.get("point", problem["points"]))
            elif sub["result"] not in ("CE", "WJ", "WR"):
                cell["status"] = "wa"
                cell["wrong_count"] += 1
        if not participated:
            continue
        ac = [c for c in cells.values() if c["status"] == "ac"]
        penalty = max((c["time_seconds"] for c in ac), default=0) + 300 * sum(c["wrong_count"] for c in ac)
        results.append(ExternalContestResult(
            contest_id=contest.id, user_id=account.user_id, handle=account.handle, problems_json=cells,
            global_rank=rating.get("Place", cached.get("rank")), solved_count=len(ac),
            points=sum(c["points"] or 0 for c in ac), penalty_seconds=penalty,
            **_rating_fields(rating.get("OldRating", cached.get("old_rating")),
                             rating.get("NewRating", cached.get("new_rating")),
                             rating.get("Performance", cached.get("performance"))),
        ))
    return problems, results


def _nowcoder_cells(problems, scores):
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
        cells[problem["index"]] = _cell(status, elapsed, wrong, score.get("score"), bool(score.get("firstBlood")))
    return cells


def _upsolves(client, cid, uid, nickname, end, problems, cells):
    data = _optional(client, f"{NC_API}/status-list", id=cid, searchUserName=nickname) or {}
    rows = data.get("data") or []
    if isinstance(rows, dict):
        rows = rows.get("data") or rows.get("list") or []
    indices = {p["problem_id"]: p["index"] for p in problems}
    for row in rows:
        if str(row.get("userId", row.get("uid"))) != uid:
            continue
        stamp = int(row.get("submitTime") or 0) // 1000
        verdict = row.get("statusMessage") or row.get("result") or row.get("status")
        if stamp < end or not (row.get("accepted") or verdict in ("答案正确", "Accepted", "AC")):
            continue
        index = row.get("index") or row.get("problemIndex") or indices.get(str(row.get("problemId")))
        if index in cells and cells[index]["status"] != "ac":
            cells[index]["status"] = "upsolved"


def _nowcoder(client, contest, accounts):
    cid = contest.external_id
    url = f"{NC_API}/real-time-rank-data"
    params = dict(id=cid, page=1, limit=50)
    data = _get(client, url, **params)["data"]
    problems = [
        dict(index=p["name"], problem_id=str(p["problemId"]), title=p["name"],
             url=f"{BASE}/{cid}/{p['name']}", points=p.get("score"), rating=None)
        for p in data["problemData"]
    ]
    end = int(contest.start_time.timestamp()) + contest.duration_seconds
    results = []
    for account in accounts:
        uid = account.handle
        nickname = (account.stats_json or {}).get("nickname")
        if not nickname:
            profile = client.get(f"{BASE}/profile/{uid}")
            if profile.status_code == 404:
                continue
            nickname = profile_nickname(profile.raise_for_status().text)
            if not nickname:
                continue
        matches = _get(client, url, **params, searchUserName=nickname)["data"]["rankData"]
        row = next((r for r in matches if str(r.get("uid")) == uid), None)
        if not row:
            continue
        cells = _nowcoder_cells(problems, row["scoreList"])
        if end <= utcnow().timestamp():
            _upsolves(client, cid, uid, nickname, end, problems, cells)
        rating = _history(account, cid)
        results.append(ExternalContestResult(
            contest_id=contest.id, user_id=account.user_id, handle=uid, handle_display=nickname[:128],
            global_rank=row.get("ranking"), solved_count=row["acceptedCount"], points=row.get("totalScore"),
            penalty_seconds=int(row.get("penaltyTime") or 0) // 1000, problems_json=cells,
            **_rating_fields(rating.get("old_rating"), rating.get("new_rating")),
        ))
    return problems, results


FETCH_STANDINGS = {"codeforces": _codeforces, "atcoder": _atcoder, "nowcoder": _nowcoder}
