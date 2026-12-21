"""Parse mixed-platform problem lists and present sheet progress."""
from collections import defaultdict
import re

import httpx
from sqlalchemy import and_, select

from app.config import get_settings
from app.models import Problem, ProblemSheetItem, User, UserProblemSolve, utcnow
from app.practice_rating_service import get_practice_config, problem_points
from app.platforms.atcoder import lookup_atcoder_problem
from app.platforms.codeforces import lookup_codeforces_problem
from app.platforms.hydro import hydro_meta, lookup_hydro_problem
from app.platforms.nowcoder import fetch_nowcoder_problem_meta


def parse_reference(raw):
    raw = re.split("[?#]", raw)[0].rstrip("/")
    raw = re.sub(r"^https?://(?:www\.)?", "", raw, flags=re.I)
    match = re.fullmatch(r"(?:codeforces\.com/(?:problemset/problem/|contest/)|CF)?(\d+)(?:/problem/|/)?([a-z]+\d*)", raw, re.I)
    if match:
        cid, index = match[1], match[2].upper()
        return dict(platform="codeforces", problem_key=cid + index, contest_external_id=cid,
                    url=f"https://codeforces.com/problemset/problem/{cid}/{index}")
    match = re.fullmatch(r"(?:atcoder\.jp/contests/([\w-]+)/tasks/)?([a-z][\w-]*_[\w-]+)", raw.lower())
    if match:
        key = match[2]
        cid = match[1] or key.rsplit("_", 1)[0].replace("_", "-")
        return dict(platform="atcoder", problem_key=key, contest_external_id=cid,
                    url=f"https://atcoder.jp/contests/{cid}/tasks/{key}")
    match = re.fullmatch(r"(?:ac\.nowcoder\.com/acm/problem/|NC)(\d+)", raw, re.I)
    if match:
        return dict(platform="nowcoder", problem_key=match[1], url=f"https://ac.nowcoder.com/acm/problem/{match[1]}")
    match = re.fullmatch(r"(?:[^/\s]+/(?:d/([\w-]+)/)?p/|(?:hydro|usstoj):)?(P\d+)", raw, re.I)
    if match:
        domain = match[1] or get_settings().hydro_default_domain
        return dict(platform="hydro", **hydro_meta(domain, {"pid": match[2].upper()}))
    return None


def problem_data(p, config):
    return dict(problem_id=p.id, platform=p.platform, problem_key=p.problem_key, title=p.title, url=p.url,
                contest_external_id=p.contest_external_id, official_difficulty=p.official_difficulty,
                official_score=p.official_score, manual_difficulty=p.manual_difficulty,
                effective_points=problem_points(p, config)[0] / 10)


def preview(db, text):
    config = get_practice_config(db)
    section = ""
    rows = []
    lookups = dict(hydro=lookup_hydro_problem, atcoder=lookup_atcoder_problem,
                   codeforces=lookup_codeforces_problem, nowcoder=fetch_nowcoder_problem_meta)
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        if line.startswith("#"):
            section = line.lstrip("#").strip()
            continue
        raw, *fields = [s.strip() for s in line.split("|")]
        manual = None
        if fields and re.fullmatch(r"\d{3,4}", fields[0]) and 100 <= int(fields[0]) <= 4000:
            manual = int(fields.pop(0))
        note = " | ".join(fields)
        ref = parse_reference(raw)
        valid = bool(ref and len(ref["problem_key"]) <= 128 and len(section) <= 128 and len(note) <= 512)
        row = dict(valid=valid, error=None if valid else "无法识别题目或字段过长", section_name=section,
                   platform=None, problem_key=None, title="", url="", official_difficulty=None,
                   official_score=None, manual_difficulty=manual, suggested_points=0, note=note)
        rows.append(row)
        if not valid:
            continue
        platform, key = ref["platform"], ref["problem_key"]
        existing = db.scalar(select(Problem).filter_by(platform=platform, problem_key=key))
        if existing:
            ref.update(problem_data(existing, config))
            ref["url"] = existing.url or parse_reference(raw)["url"]
        elif platform in lookups:
            try:
                ref.update(lookups[platform](key) or {})
            except (httpx.HTTPError, KeyError, TypeError, ValueError):
                # Keep valid references importable if a catalog is offline.
                lookups.pop(platform)
        row.update(ref)
        if manual is not None:
            row["manual_difficulty"] = manual
        problem = Problem(**{k: row.get(k) for k in ("platform", "problem_key", "contest_external_id",
                                                    "manual_difficulty", "official_difficulty", "official_score")})
        row["suggested_points"] = problem_points(problem, config)[0] / 10
    return rows


def override(problem, value, actor):
    problem.manual_difficulty = value
    problem.manual_difficulty_by = actor.id
    problem.manual_difficulty_at = utcnow()


def sheet_summary(sheet, total, solved):
    return dict(id=sheet.id, slug=sheet.slug, title=sheet.title, summary=sheet.summary, tags=sheet.tags_json,
                sort_order=sheet.sort_order, is_published=sheet.is_published, total_count=total,
                solved_count=solved, created_at=sheet.created_at, updated_at=sheet.updated_at)


def solve_match():
    return and_(Problem.platform == UserProblemSolve.platform, Problem.problem_key == UserProblemSolve.problem_key)


def sheet_detail(db, sheet, user):
    config = get_practice_config(db)
    item = ProblemSheetItem
    solve = UserProblemSolve
    rows = db.execute(
        select(item, Problem)
        .join(Problem, item.problem_id == Problem.id)
        .where(item.sheet_id == sheet.id)
        .order_by(item.sort_order, item.id)
    ).all()
    problem_ids = [p.id for _, p in rows]
    solvers_by_pid: dict[int, list[dict]] = defaultdict(list)
    viewer_ac_by_pid: dict[int, object] = {}
    if problem_ids:
        solve_rows = db.execute(
            select(Problem.id, User, solve.first_ac_at)
            .join(solve, solve_match())
            .join(User, User.id == solve.user_id)
            .where(Problem.id.in_(problem_ids))
            .order_by(solve.first_ac_at.asc(), User.student_id.asc(), User.id.asc())
        ).all()
        for pid, solver, first_ac_at in solve_rows:
            if user and solver.id == user.id:
                prev = viewer_ac_by_pid.get(pid)
                if prev is None or first_ac_at < prev:
                    viewer_ac_by_pid[pid] = first_ac_at
            if solver.student_id:
                solvers_by_pid[pid].append(dict(
                    student_id=solver.student_id,
                    display_name=solver.display_name,
                    grade=solver.grade,
                    is_active=solver.is_active,
                    avatar_url=solver.avatar_url,
                    first_ac_at=first_ac_at,
                ))
    items = [
        dict(
            **problem_data(p, config),
            id=i.id,
            section_name=i.section_name,
            sort_order=i.sort_order,
            note=i.note,
            team_solved_count=len(solvers_by_pid[p.id]),
            solvers=solvers_by_pid[p.id],
            solved=p.id in viewer_ac_by_pid,
            first_ac_at=viewer_ac_by_pid.get(p.id),
        )
        for i, p in rows
    ]
    return dict(**sheet_summary(sheet, len(items), sum(i["solved"] for i in items)),
                description_md=sheet.description_md, items=items)
