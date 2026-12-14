"""Shared honor queries, award validation, CSV preview and transactional writes."""

from __future__ import annotations

import csv
import re
from collections import defaultdict

from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import and_, any_, func, or_, select, tuple_
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, contains_eager, selectinload

from app import schemas as dto
from app.models import HonorAward, HonorAwardMember, HonorContest, Season, SeasonRating, User

TIER = {level: i for levels in (dto.MEDALS, dto.NATIONAL, dto.PROVINCIAL)
        for i, level in enumerate(levels)}
CUTOFFS = tuple(dto.HonorCutoffs.model_fields)
IDENTITY = ("category", "subtype", "title", "contest_month")


def _count(summary: dto.UserHonorSummaryOut, category: str, subtype: str, level: str):
    summary.total += 1
    if category == "xcpc":
        group = summary.xcpc_regional if subtype == "regional" else summary.xcpc_inv_city
    elif category == "gplt":
        group = summary.gplt
    else:
        group = summary.lanqiao
        if subtype == "national":
            group.national_total += 1
        else:
            group.provincial_total += 1
    group.total += 1
    setattr(group, level, getattr(group, level) + 1)


def build_honor_summary(contests: list[dto.HonorContestOut]) -> dto.HonorSummaryOut:
    summary = dto.HonorSummaryOut(contests_count=len(contests))
    members = set()
    for contest in contests:
        for award in contest.awards:
            _count(summary, contest.category, contest.subtype, award.award_level)
            members.update(m.student_id for m in award.members)
    summary.members_count = len(members)
    return summary


def build_user_honor_summary(user_honors: list[dto.UserHonorOut]) -> dto.UserHonorSummaryOut:
    summary = dto.UserHonorSummaryOut()
    for award in user_honors:
        _count(summary, award.category, award.subtype, award.award_level)
    return summary


def _fields(obj, names):
    return {name: getattr(obj, name) for name in names}


def _contest_info(c: HonorContest):
    return dict(**_fields(c, IDENTITY + CUTOFFS), year=c.year,
                subtype_label=dto.HONOR_SUBTYPES[c.category][c.subtype])


def contest_options(db: Session) -> list[dto.HonorContestOption]:
    stmt = (select(HonorContest, func.count(HonorAward.id)).join(HonorContest.awards)
            .group_by(HonorContest.id).order_by(HonorContest.contest_month.desc(), HonorContest.id.desc()))
    return [dto.HonorContestOption(id=c.id, awards_count=n, **_contest_info(c)) for c, n in db.execute(stmt)]


def _ratings(db: Session, users) -> dict[int, int]:
    ids = {u.id for u in users}
    if not ids:
        return {}
    stmt = (select(User.id, func.coalesce(SeasonRating.current_rating, Season.initial_rating))
            .select_from(User).join(Season, Season.is_current.is_(True))
            .outerjoin(SeasonRating, and_(SeasonRating.season_id == Season.id, SeasonRating.user_id == User.id))
            .where(User.id == any_(list(ids))))
    return dict(db.execute(stmt).all())


def _member(user: User, ratings: dict[int, int]) -> dto.HonorMemberRef:
    return dto.HonorMemberRef(
        student_id=user.student_id,
        display_name=user.display_name,
        grade=user.grade,
        is_active=user.is_active,
        avatar_url=user.avatar_url,
        current_rating=ratings.get(user.id) if user.is_active else None,
    )


def _result(a: HonorAward, ratings: dict[int, int]):
    return dict(**_fields(a, dto.HonorResult.model_fields), award_label=dto.HONOR_LEVELS[a.award_level],
                members=[_member(m.user, ratings) for m in a.members])


def award_out(db: Session, a: HonorAward) -> dto.HonorAwardOut:
    return dto.HonorAwardOut(id=a.id, honor_contest_id=a.honor_contest_id,
                             **_result(a, _ratings(db, (m.user for m in a.members))))


def _awards(db: Session, *filters):
    stmt = (select(HonorAward).join(HonorAward.contest).where(*filters)
            .options(contains_eager(HonorAward.contest),
                     selectinload(HonorAward.members).joinedload(HonorAwardMember.user))
            .order_by(HonorContest.contest_month.desc(), HonorContest.id.desc()))
    awards = db.scalars(stmt).all()
    return awards, _ratings(db, (m.user for a in awards for m in a.members))


def user_honors(db: Session, user_id: int) -> list[dto.UserHonorOut]:
    awards, ratings = _awards(db, HonorAward.members.any(HonorAwardMember.user_id == user_id))
    return [dto.UserHonorOut(award_id=a.id, contest_id=a.honor_contest_id,
                             **_contest_info(a.contest), **_result(a, ratings))
            for a in sorted(awards, key=lambda a: (-int(a.contest.contest_month.replace("-", "")),
                                                    TIER[a.award_level], -a.id))]


def list_contests(db: Session, category=None, contest_id=None, award_level=None, year=None, search=None):
    filters = []
    if category in ("xcpc_regional", "regional", "invitational", "city", "xcpc_inv_city"):
        types = ("invitational", "city") if category == "xcpc_inv_city" else (category.removeprefix("xcpc_"),)
        filters.append(HonorContest.subtype.in_(types))
    elif category in dto.HONOR_SUBTYPES:
        filters.append(HonorContest.category == category)
    elif category:
        raise HTTPException(400, "未知赛事类别")
    if contest_id is not None:
        filters.append(HonorContest.id == contest_id)
    if year is not None:
        filters.append(HonorContest.year == year)
    if award_level:
        filters.append(HonorAward.award_level == award_level)
    if search and (term := search.strip()):
        filters.append(or_(
            HonorContest.title.icontains(term, autoescape=True),
            HonorAward.team_name.icontains(term, autoescape=True),
            HonorAward.division.icontains(term, autoescape=True),
            HonorAward.members.any(HonorAwardMember.user.has(or_(
                User.student_id.icontains(term, autoescape=True), User.display_name.icontains(term, autoescape=True)
            ))),
        ))
    awards, ratings = _awards(db, *filters)
    contests = {}
    for a in awards:
        cid = a.honor_contest_id
        if cid not in contests:
            contests[cid] = dto.HonorContestOut(id=cid, awards=[], **_contest_info(a.contest))
        contests[cid].awards.append(dto.HonorAwardOut(id=a.id, honor_contest_id=cid, **_result(a, ratings)))
    for contest in contests.values():
        contest.awards.sort(key=lambda a: (TIER[a.award_level], a.official_rank or 0, -(a.score or 0), a.id))
    return list(contests.values())


def _users(db: Session, items, *, lock=False):
    ids = {sid for item in items for sid in item.member_student_ids}
    stmt = select(User).where(User.role == "member", User.student_id == any_(list(ids)))
    if lock:
        stmt = stmt.order_by(User.id).with_for_update(read=True, key_share=True)
    return {u.student_id: u for u in db.scalars(stmt)}


def _identity(item):
    return tuple(getattr(item, name) for name in IDENTITY)


def insert_awards(db: Session, items: list[dto.AdminHonorAwardCreate]) -> list[HonorAward]:
    users = _users(db, items, lock=True)
    groups = defaultdict(list)
    for item in items:
        for sid in item.member_student_ids:
            if sid not in users:
                raise HTTPException(400, f"未找到队员学号 {sid}")
        groups[_identity(item)].append(item)

    # Acquire parent locks in a stable order, including when concurrent imports create the same contest.
    parents = {}
    for key, group in sorted(groups.items()):
        cutoffs = _fields(group[0], CUTOFFS)
        if any(_fields(item, CUTOFFS) != cutoffs for item in group):
            raise HTTPException(400, f"{key[2]} 同一赛事分数线不一致")
        stmt = insert(HonorContest).values(**dict(zip(IDENTITY, key)), **cutoffs, year=int(key[3][:4]))
        stmt = stmt.on_conflict_do_update(
            constraint="uq_honor_contest_identity", set_={"year": stmt.excluded.year},
            where=and_(*(getattr(HonorContest, name).is_not_distinct_from(value)
                         for name, value in cutoffs.items())),
        ).returning(HonorContest.id)
        parents[key] = db.scalar(stmt)
        if parents[key] is None:
            raise HTTPException(400, f"{key[2]} 与已有赛事分数线不一致，请先修改赛事")

    awards = [
        HonorAward(honor_contest_id=parents[_identity(item)], **_fields(item, dto.HonorResult.model_fields),
                   members=[HonorAwardMember(user=users[sid], seat_order=i)
                            for i, sid in enumerate(item.member_student_ids)])
        for item in items
    ]
    db.add_all(awards)
    db.flush()
    return awards


def create_honor_awards_batch(db: Session, items: list[dto.AdminHonorAwardCreate]) -> tuple[int, int]:
    awards = insert_awards(db, items)
    return len(awards), len({a.honor_contest_id for a in awards})


_HEADERS = {
    "xcpc": {"赛事类型", "比赛类型", "类型", "subtype", "type", "contest_type", "category"},
    "gplt": {"比赛名称", "赛事名称", "名称", "title", "contest", "contest_title", "contest_name"},
    "lanqiao": {"赛段", "赛事类型", "比赛类型", "类型", "stage", "type", "subtype", "contest_type"},
}
_COLUMNS = {
    "xcpc": ("subtype", "title", "contest_month", "award_level", "member_student_ids", "team_name",
             "solved_count", "total_problems", "overall_rank", "total_teams", "official_rank", "official_teams"),
    "gplt": ("title", "contest_month", *CUTOFFS, "award_level", "member_student_ids", "score"),
    "lanqiao": ("subtype", "title", "contest_month", "award_level", "member_student_ids", "division"),
}


_PODIUM_ALIASES = {
    "": None, "无": None, "-": None, "none": None,
    "冠军": "冠军", "1": "冠军", "champion": "冠军",
    "亚军": "亚军", "2": "亚军", "runner-up": "亚军", "runnerup": "亚军",
    "季军": "季军", "3": "季军", "second runner-up": "季军",
}


def _csv_item(category, cells):
    columns = _COLUMNS[category]
    if category == "xcpc" and len(cells) == len(columns) + 1:
        columns = (*columns, "podium_title")
    elif category == "xcpc" and len(cells) != len(columns):
        raise ValueError(f"应有 12 或 13 列，实际 {len(cells)} 列")
    elif len(cells) != len(columns):
        raise ValueError(f"应有 {len(columns)} 列，实际 {len(cells)} 列")
    data = dict(zip(columns, cells))
    if "podium_title" in data:
        title = data["podium_title"].lower()
        if title not in _PODIUM_ALIASES:
            raise ValueError("冠亚季军仅支持留空、无、冠军、亚军、季军")
        data["podium_title"] = _PODIUM_ALIASES[title]
    data["category"] = category
    data["member_student_ids"] = data["member_student_ids"].split("|")
    data.setdefault("subtype", "national")
    for field, labels in (("subtype", dto.HONOR_SUBTYPES[category]), ("award_level", dto.HONOR_LEVELS)):
        data[field] = {v: k for k, v in labels.items()}.get(data[field], data[field])
    for field in (*CUTOFFS, *_COLUMNS["xcpc"][6:], "score"):
        if field in data:
            if not re.fullmatch("[0-9]{1,10}", data[field]):
                raise ValueError(f"{field} 必须为非负整数")
            data[field] = int(data[field])
    return dto.AdminHonorAwardCreate.model_validate(data)


def parse_honors_csv(category: str, csv_text: str, db: Session) -> dto.AdminHonorImportPreviewResponse:
    if category not in _COLUMNS:
        raise HTTPException(400, "未知赛事类别")
    rows = []
    first = True
    for n, line in enumerate(csv_text.lstrip("\ufeff").splitlines(), 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        row = dto.AdminHonorImportPreviewRow(row=n, ok=False)
        try:
            cells = [c.strip() for c in next(csv.reader([line], strict=True, skipinitialspace=True))]
            if first and re.split(r"[(（]", cells[0])[0].strip().lower() in _HEADERS[category]:
                first = False
                continue
            row.item = _csv_item(category, cells)
            row.podium_title = row.item.podium_title
        except ValidationError as exc:
            row.error = "；".join(".".join(map(str, e["loc"])) + " " + e["msg"] for e in exc.errors()).strip()
        except (ValueError, csv.Error) as exc:
            row.error = str(exc)
        rows.append(row)
        first = False

    items = [r.item for r in rows if r.item]
    users = _users(db, items)
    ratings = _ratings(db, users.values())
    expected = {}
    if category == "gplt" and items:
        keys = sorted({(i.title, i.contest_month) for i in items})
        # Bound the number of SQL parameters even for large previews.
        for start in range(0, len(keys), 5000):
            stmt = select(HonorContest).where(
                HonorContest.category == "gplt",
                tuple_(HonorContest.title, HonorContest.contest_month).in_(keys[start:start + 5000]),
            )
            expected.update({_identity(c): _fields(c, CUTOFFS) for c in db.scalars(stmt)})
    for row in rows:
        item = row.item
        if not item:
            continue
        row.matched_members = [_member(users[s], ratings) for s in item.member_student_ids if s in users]
        missing = [s for s in item.member_student_ids if s not in users]
        if missing:
            row.error = "未找到队员学号 " + "、".join(missing)
        elif category == "gplt":
            cutoffs = _fields(item, CUTOFFS)
            if expected.setdefault(_identity(item), cutoffs) != cutoffs:
                row.error = "同一赛事分数线不一致"
        row.ok = row.error is None
    return dto.AdminHonorImportPreviewResponse(
        category=category, rows=rows, valid_items=[r.item for r in rows if r.ok],
        errors=[f"第 {r.row} 行：{r.error}" for r in rows if r.error],
    )
