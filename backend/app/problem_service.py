"""Materialize earliest solves from the currently bound accounts and standings."""
from datetime import datetime, timezone
import re

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert

from app.models import ExternalRating, ExternalContest, ExternalContestResult, Problem, UserProblemSolve, utcnow
from app.practice_rating_service import normalize_problem_key, contest_problem_key


def upsert_problems(db, platform, metadata):
    now = utcnow()
    rows = [dict(platform=platform, problem_key=k, title=(m.get("title") or "")[:512],
                 url=(m.get("url") or "")[:512], tags_json=m.get("tags") or [],
                 contest_external_id=m.get("contest_external_id"), official_score=m.get("official_score"),
                 official_difficulty=m.get("official_difficulty"), meta_synced_at=now)
            for k, m in sorted(metadata.items())]
    for offset in range(0, len(rows), 500):
        stmt = insert(Problem).values(rows[offset:offset + 500])
        incoming = stmt.excluded
        updates = {key: func.coalesce(incoming[key], Problem.__table__.c[key])
                   for key in ("contest_external_id", "official_score", "official_difficulty")}
        for key in ("title", "url", "tags_json"):
            updates[key] = func.coalesce(func.nullif(incoming[key], "" if key != "tags_json" else
                                                     func.jsonb_build_array()), Problem.__table__.c[key])
        db.execute(stmt.on_conflict_do_update(index_elements=["platform", "problem_key"],
                                             set_=dict(**updates, updated_at=now, meta_synced_at=now)))


def account_items(platform, stats):
    if "solved_items" in stats:
        yield from stats["solved_items"] or []
        return
    for key, data in (stats.get("solved_problems") or {}).items():
        if platform == "codeforces" and not re.fullmatch(r"\d+[a-zA-Z]+\d*", key):
            continue
        if isinstance(data, list) and data:
            data = dict(first_ac=data[0], rating=data[1] if len(data) > 1 else None,
                        tags=data[2] if len(data) > 2 else [])
        if isinstance(data, dict):
            yield dict(problem_key=key, first_ac_at=data.get("first_ac"),
                       official_difficulty=data.get("rating") if platform != "atcoder" else None,
                       tags=data.get("tags"))


def sync_user_problem_solves(db, user_id, platform, *, bound_only=False):
    db.flush()
    earliest, metadata = {}, {}

    def collect(handle, item):
        key = normalize_problem_key(platform, item.get("problem_key") or "")
        t = item.get("first_ac_at")
        if not key or len(key) > 128 or not t or t <= 0:
            return
        if key not in earliest or t < earliest[key][0]:
            earliest[key] = t, handle
        meta = metadata.setdefault(key, {})
        for name, value in item.items():
            if value is not None and value != "" and value != []:
                meta.setdefault(name, value)

    handles = set()
    for account in db.scalars(select(ExternalRating).where(
            ExternalRating.user_id == user_id, ExternalRating.platform == platform
    ).order_by(ExternalRating.synced_at.desc().nulls_last(), ExternalRating.id)):
        handles.add(account.handle.lower())
        for item in account_items(platform, account.stats_json or {}):
            collect(account.handle, item)

    if platform != "hydro":
        query = select(ExternalContest, ExternalContestResult).join(ExternalContestResult).where(
            ExternalContestResult.user_id == user_id, ExternalContest.platform == platform)
        for contest, result in db.execute(query):
            if (handles or bound_only) and result.handle.lower() not in handles:
                continue
            for p in contest.problems_json:
                cell = result.problems_json.get(p.get("index"), {})
                if cell.get("status") not in ("ac", "upsolved"):
                    continue
                elapsed = cell.get("time_seconds")
                stamp = cell.get("ac_time") or int(contest.start_time.timestamp()) + (
                    elapsed if elapsed is not None else contest.duration_seconds)
                key = contest_problem_key(contest, p)
                collect(result.handle, dict(problem_key=key, first_ac_at=stamp, title=p.get("title"),
                                            url=p.get("url"), contest_external_id=contest.external_id,
                                            official_difficulty=p.get("rating") if platform == "codeforces" else None,
                                            official_score=p.get("points") if platform == "atcoder" else None))

    upsert_problems(db, platform, metadata)
    db.execute(delete(UserProblemSolve).where(UserProblemSolve.user_id == user_id,
                                              UserProblemSolve.platform == platform))
    now = utcnow()
    if earliest:
        db.execute(insert(UserProblemSolve), [
            dict(user_id=user_id, platform=platform, problem_key=k, source_handle=h, synced_at=now,
                 first_ac_at=datetime.fromtimestamp(t, timezone.utc)) for k, (t, h) in earliest.items()
        ])
