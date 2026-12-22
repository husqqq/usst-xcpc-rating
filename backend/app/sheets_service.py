"""Parse mixed-platform problem lists and present sheet progress."""
from collections import defaultdict
import re

import httpx
from sqlalchemy import and_, select

from app.config import get_settings
from app.models import Problem, ProblemSheet, ProblemSheetItem, SystemSetting, User, UserProblemSolve, utcnow
from app.practice_rating_service import get_practice_config, problem_points

SHEET_TAGS_KEY = "sheet_tags_catalog"
from app.platforms.atcoder import lookup_atcoder_problem
from app.platforms.codeforces import lookup_codeforces_problem
from app.platforms.hydro import hydro_meta, lookup_hydro_problem
from app.platforms.nowcoder import fetch_nowcoder_problem_meta


def parse_reference(raw):
    raw = re.split("[?#]", raw)[0].rstrip("/")
    raw = re.sub(r"^https?://(?:www\.)?", "", raw, flags=re.I)
    match = re.fullmatch(r"(?:codeforces\.com/(?:problemset/problem/|contest/|gym/)|CF|GYM)?(\d+)(?:/problem/|/)?([a-z]+\d*)", raw, re.I)
    if match:
        cid, index = match[1], match[2].upper()
        kind = "gym" if int(cid) >= 100000 else "problemset/problem"
        return dict(platform="codeforces", problem_key=cid + index, contest_external_id=cid,
                    url=f"https://codeforces.com/{kind}/{cid}/{index}" if kind == "problemset/problem"
                    else f"https://codeforces.com/gym/{cid}/problem/{index}")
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


def problem_data(p, config, *, in_published_sheet: bool = False):
    return dict(problem_id=p.id, platform=p.platform, problem_key=p.problem_key, title=p.title, url=p.url,
                contest_external_id=p.contest_external_id, official_difficulty=p.official_difficulty,
                official_score=p.official_score, manual_difficulty=p.manual_difficulty,
                effective_points=problem_points(p, config, in_published_sheet=in_published_sheet)[0] / 10)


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
        row["suggested_points"] = problem_points(problem, config, in_published_sheet=True)[0] / 10
    return rows


def override(problem, value, actor):
    problem.manual_difficulty = value
    problem.manual_difficulty_by = actor.id
    problem.manual_difficulty_at = utcnow()


def _tag_sort_key(tag: str) -> tuple[str, str]:
    return (tag.casefold(), tag)


def sheet_summary(sheet, total, solved, total_points=0.0, earned_points=0.0):
    return dict(id=sheet.id, slug=sheet.slug, title=sheet.title, summary=sheet.summary,
                tags=normalize_tags(sheet.tags_json or []),
                is_published=sheet.is_published, total_count=total,
                solved_count=solved, total_points=total_points, earned_points=earned_points,
                created_at=sheet.created_at, updated_at=sheet.updated_at)


def _sheet_sort_key(sheet: ProblemSheet, acc: list[int]) -> tuple:
    tags = normalize_tags(sheet.tags_json or [])
    return (
        len(tags) == 0,
        tuple(_tag_sort_key(t) for t in tags),
        acc[2],
        acc[0],
        sheet.id,
    )


def list_sheet_summaries(db, user, include_unpublished=False):
    config = get_practice_config(db)
    s, i, u = ProblemSheet, ProblemSheetItem, UserProblemSolve
    stmt = select(s)
    if not (include_unpublished and user and user.role == "admin"):
        stmt = stmt.where(s.is_published)
    sheets = list(db.scalars(stmt))
    if not sheets:
        return []
    sheet_ids = [sheet.id for sheet in sheets]
    rows = db.execute(
        select(i.sheet_id, Problem, u.user_id)
        .join(Problem, Problem.id == i.problem_id)
        .outerjoin(u, solve_match() & (u.user_id == (user.id if user else -1)))
        .where(i.sheet_id.in_(sheet_ids))
    ).all()
    pub_by_id = {sheet.id: bool(sheet.is_published) for sheet in sheets}
    stats: dict[int, list[int]] = {sid: [0, 0, 0, 0] for sid in sheet_ids}
    for sid, prob, solved_uid in rows:
        deci = problem_points(prob, config, in_published_sheet=pub_by_id[sid])[0]
        acc = stats[sid]
        acc[0] += 1
        acc[2] += deci
        if solved_uid is not None:
            acc[1] += 1
            acc[3] += deci
    sheets.sort(key=lambda sheet: _sheet_sort_key(sheet, stats[sheet.id]))
    return [
        sheet_summary(sheet, acc[0], acc[1], acc[2] / 10, acc[3] / 10)
        for sheet in sheets
        for acc in (stats[sheet.id],)
    ]


def solve_match():
    return and_(Problem.platform == UserProblemSolve.platform, Problem.problem_key == UserProblemSolve.problem_key)


def normalize_tags(tags: list[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for raw in tags:
        name = raw.strip()
        if not name or name in seen:
            continue
        seen.add(name)
        out.append(name[:64])
    out.sort(key=_tag_sort_key)
    return out


def _get_catalog_tags(db) -> list[str]:
    row = db.get(SystemSetting, SHEET_TAGS_KEY)
    raw = (row.value_json or {}).get("tags", []) if row else []
    return normalize_tags([str(t) for t in raw if isinstance(t, str)])


def _save_catalog_tags(db, tags: list[str]) -> list[str]:
    cleaned = normalize_tags(tags)
    db.merge(SystemSetting(key=SHEET_TAGS_KEY, value_json={"tags": cleaned}))
    return cleaned


def list_sheet_tags(db) -> list[dict]:
    catalog = _get_catalog_tags(db)
    counts: dict[str, int] = {}
    order: list[str] = list(catalog)
    seen = set(catalog)
    for (sheet_tags,) in db.execute(select(ProblemSheet.tags_json)).all():
        for tag in normalize_tags(sheet_tags or []):
            counts[tag] = counts.get(tag, 0) + 1
            if tag not in seen:
                seen.add(tag)
                order.append(tag)
    return [{"name": name, "count": counts.get(name, 0)} for name in sorted(order, key=_tag_sort_key)]


def ensure_sheet_tags(db, tags: list[str]) -> list[str]:
    catalog = _get_catalog_tags(db)
    added = False
    for raw in normalize_tags(tags):
        if raw not in catalog:
            catalog.append(raw)
            added = True
    if added:
        _save_catalog_tags(db, catalog)
        db.flush()
    return catalog


def create_sheet_tag(db, name: str) -> list[dict]:
    cleaned = name.strip()[:64]
    if not cleaned:
        raise ValueError("标签名称不能为空")
    ensure_sheet_tags(db, [cleaned])
    return list_sheet_tags(db)


def rename_sheet_tag(db, old_name: str, new_name: str) -> tuple[list[dict], int]:
    old_clean = old_name.strip()
    new_clean = new_name.strip()[:64]
    if not old_clean or not new_clean:
        raise ValueError("标签名称不能为空")
    catalog = [new_clean if t == old_clean else t for t in _get_catalog_tags(db)]
    if new_clean not in catalog:
        catalog.append(new_clean)
    _save_catalog_tags(db, catalog)
    updated = 0
    for sheet in db.scalars(select(ProblemSheet)).all():
        tags = list(sheet.tags_json or [])
        if old_clean in tags:
            sheet.tags_json = normalize_tags([new_clean if t == old_clean else t for t in tags])
            sheet.updated_at = utcnow()
            updated += 1
    db.flush()
    return list_sheet_tags(db), updated


def delete_sheet_tag(db, name: str) -> tuple[list[dict], int]:
    target = name.strip()
    if not target:
        raise ValueError("标签名称不能为空")
    catalog = [t for t in _get_catalog_tags(db) if t != target]
    _save_catalog_tags(db, catalog)
    updated = 0
    for sheet in db.scalars(select(ProblemSheet)).all():
        tags = list(sheet.tags_json or [])
        if target in tags:
            sheet.tags_json = [t for t in tags if t != target]
            sheet.updated_at = utcnow()
            updated += 1
    db.flush()
    return list_sheet_tags(db), updated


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
    active_solvers_by_pid: dict[int, list[dict]] = defaultdict(list)
    inactive_solvers_by_pid: dict[int, list[dict]] = defaultdict(list)
    viewer_ac_by_pid: dict[int, object] = {}
    is_admin = bool(user and user.role == "admin")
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
                entry = dict(
                    student_id=solver.student_id,
                    display_name=solver.display_name,
                    grade=solver.grade,
                    is_active=solver.is_active,
                    avatar_url=solver.avatar_url,
                    first_ac_at=first_ac_at,
                )
                if solver.is_active:
                    active_solvers_by_pid[pid].append(entry)
                elif is_admin:
                    inactive_solvers_by_pid[pid].append(entry)
    items = [
        dict(
            **problem_data(p, config, in_published_sheet=bool(sheet.is_published)),
            id=i.id,
            section_name=i.section_name,
            sort_order=i.sort_order,
            note=i.note,
            team_solved_count=len(active_solvers_by_pid[p.id]),
            solvers=active_solvers_by_pid[p.id],
            **({"inactive_solvers": inactive_solvers_by_pid[p.id]} if is_admin else {}),
            solved=p.id in viewer_ac_by_pid,
            first_ac_at=viewer_ac_by_pid.get(p.id),
        )
        for i, p in rows
    ]
    total_deci = sum(round(it["effective_points"] * 10) for it in items)
    earned_deci = sum(round(it["effective_points"] * 10) for it in items if it["solved"])
    return dict(**sheet_summary(sheet, len(items), sum(it["solved"] for it in items),
                                total_deci / 10, earned_deci / 10),
                description_md=sheet.description_md, items=items)
