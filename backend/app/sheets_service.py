"""Parse mixed-platform problem lists and present sheet progress."""
import re

import httpx
from sqlalchemy import and_, func, select

from app.config import get_settings
from app.models import Problem, ProblemSheetItem, UserProblemSolve, utcnow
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
    query = (select(item, Problem, func.count(solve.user_id),
                    func.min(solve.first_ac_at).filter(solve.user_id == (user.id if user else -1)))
             .join(Problem, item.problem_id == Problem.id).outerjoin(solve, solve_match())
             .where(item.sheet_id == sheet.id).group_by(item.id, Problem.id).order_by(item.sort_order, item.id))
    items = [dict(**problem_data(p, config), id=i.id, section_name=i.section_name, sort_order=i.sort_order,
                  note=i.note, team_solved_count=count, solved=stamp is not None, first_ac_at=stamp)
             for i, p, count, stamp in db.execute(query)]
    return dict(**sheet_summary(sheet, len(items), sum(i["solved"] for i in items)),
                description_md=sheet.description_md, items=items)
