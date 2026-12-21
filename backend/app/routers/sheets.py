"""Public problem sheets and admin editing endpoints."""
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, HttpUrl
from sqlalchemy import delete, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_optional_current_user, require_admin
from app.models import Problem, ProblemSheet, ProblemSheetItem, User, UserProblemSolve, utcnow
from app.practice_rating_service import get_practice_config, normalize_problem_key, recalculate_season_practice_ratings
from app.problem_service import upsert_problems
from app.sheets_service import (
    create_sheet_tag,
    delete_sheet_tag,
    ensure_sheet_tags,
    list_sheet_tags,
    normalize_tags,
    override,
    preview,
    problem_data,
    rename_sheet_tag,
    sheet_detail,
    sheet_summary,
    solve_match,
)

router = APIRouter(prefix="/api", tags=["sheets"])
DB = Annotated[Session, Depends(get_db)]
Admin = Annotated[User, Depends(require_admin)]
Viewer = Annotated[User | None, Depends(get_optional_current_user)]
Platform = Literal["codeforces", "atcoder", "nowcoder", "hydro"]
Slug = Annotated[str, Field(pattern=r"^[\w-]+$", max_length=128)]
Title = Annotated[str, Field(min_length=1, max_length=256)]
Difficulty = Annotated[int, Field(ge=100, le=4000)]


class SheetPatch(BaseModel):
    slug: Slug | None = None
    title: Title | None = None
    summary: str | None = Field(None, max_length=512)
    description_md: str | None = None
    tags: list[str] | None = None
    sort_order: int | None = None
    is_published: bool | None = None


class SheetCreate(SheetPatch):
    slug: Slug
    title: Title


class Paste(BaseModel):
    text: str


class Item(BaseModel):
    problem_id: int | None = None
    platform: Platform | None = None
    problem_key: str | None = Field(None, max_length=128)
    title: str = Field("", max_length=512)
    url: HttpUrl | Literal[""] = ""
    contest_external_id: str | None = Field(None, max_length=128)
    official_difficulty: int | None = None
    official_score: int | None = None
    tags: list[str] = Field(default_factory=list)
    manual_difficulty: Difficulty | None = None
    section_name: str = Field("", max_length=128)
    note: str = Field("", max_length=512)


class Items(BaseModel):
    items: list[Item]
    recalculate: bool = True


class DifficultyPatch(BaseModel):
    manual_difficulty: Difficulty | None
    recalculate: bool = True


class TagCreate(BaseModel):
    name: str = Field(min_length=1, max_length=64)


class TagRename(BaseModel):
    new_name: str = Field(min_length=1, max_length=64)


def required(db, model, key):
    row = db.get(model, key, with_for_update=True)
    if not row:
        raise HTTPException(404, "Not found")
    return row


@router.get("/sheets")
def list_sheets(db: DB, user: Viewer, include_unpublished: bool = False):
    s, i, u = ProblemSheet, ProblemSheetItem, UserProblemSolve
    query = (select(s, func.count(i.id), func.count(u.user_id))
             .outerjoin(i, i.sheet_id == s.id).outerjoin(Problem, Problem.id == i.problem_id)
             .outerjoin(u, solve_match() & (u.user_id == (user.id if user else -1)))
             .group_by(s.id).order_by(s.sort_order, s.id))
    if not (include_unpublished and user and user.role == "admin"):
        query = query.where(s.is_published)
    return [sheet_summary(*row) for row in db.execute(query)]


@router.get("/sheets/{slug}")
def detail(slug: str, db: DB, user: Viewer):
    sheet = db.scalar(select(ProblemSheet).filter_by(slug=slug))
    if not sheet or not sheet.is_published and not (user and user.role == "admin"):
        raise HTTPException(404, "Not found")
    return sheet_detail(db, sheet, user)


def save(db, sheet, payload, actor):
    was_published = bool(sheet.is_published) if sheet.id is not None else False
    for name, value in payload.model_dump(exclude_none=True).items():
        if name == "tags":
            cleaned = normalize_tags(value)
            setattr(sheet, "tags_json", cleaned)
            ensure_sheet_tags(db, cleaned)
        else:
            setattr(sheet, name, value)
    db.add(sheet)
    try:
        db.flush()
        if sheet.id is not None and bool(sheet.is_published) != was_published:
            recalculate_season_practice_ratings(db)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "Sheet slug already exists") from exc
    return sheet_detail(db, sheet, actor)


@router.get("/admin/sheet-tags")
def admin_list_tags(db: DB, actor: Admin):
    return list_sheet_tags(db)


@router.post("/admin/sheet-tags")
def admin_create_tag(payload: TagCreate, db: DB, actor: Admin):
    try:
        tags = create_sheet_tag(db, payload.name)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    db.commit()
    return tags


@router.patch("/admin/sheet-tags/{tag_name}")
def admin_rename_tag(tag_name: str, payload: TagRename, db: DB, actor: Admin):
    try:
        tags, updated = rename_sheet_tag(db, tag_name, payload.new_name)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    db.commit()
    return {"tags": tags, "updated_sheets": updated}


@router.delete("/admin/sheet-tags/{tag_name}")
def admin_delete_tag(tag_name: str, db: DB, actor: Admin):
    try:
        tags, updated = delete_sheet_tag(db, tag_name)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    db.commit()
    return {"tags": tags, "updated_sheets": updated}


@router.post("/admin/sheets")
def create(payload: SheetCreate, db: DB, actor: Admin):
    return save(db, ProblemSheet(created_by=actor.id), payload, actor)


@router.patch("/admin/sheets/{sheet_id}")
def update(sheet_id: int, payload: SheetPatch, db: DB, actor: Admin):
    return save(db, required(db, ProblemSheet, sheet_id), payload, actor)


@router.delete("/admin/sheets/{sheet_id}")
def remove(sheet_id: int, db: DB, actor: Admin):
    sheet = required(db, ProblemSheet, sheet_id)
    was_published = bool(sheet.is_published)
    db.delete(sheet)
    if was_published:
        recalculate_season_practice_ratings(db)
    db.commit()
    return {"ok": True}


@router.post("/admin/sheets/parse-import")
def parse(payload: Paste, db: DB, actor: Admin):
    return {"items": preview(db, payload.text)}


def write_items(db, sheet_id, payload, actor, append):
    sheet = required(db, ProblemSheet, sheet_id)
    item = ProblemSheetItem
    if not append:
        db.execute(delete(item).where(item.sheet_id == sheet_id))
    existing = dict(db.execute(select(item.problem_id, item.sort_order).where(item.sheet_id == sheet_id)).all())
    order = max(existing.values(), default=-1) + 1
    for row in payload.items:
        if row.problem_id is not None:
            problem = required(db, Problem, row.problem_id)
        elif row.platform and row.problem_key and row.problem_key.strip():
            key = normalize_problem_key(row.platform, row.problem_key)
            upsert_problems(db, row.platform, {key: row.model_dump(mode="json")})
            problem = db.scalar(select(Problem).filter_by(platform=row.platform, problem_key=key)
                                .execution_options(populate_existing=True))
        else:
            raise HTTPException(422, "Expected problem_id or platform and problem_key")
        if row.manual_difficulty is not None:
            override(problem, row.manual_difficulty, actor)
            db.flush()
        if problem.id in existing:
            continue
        db.add(item(sheet_id=sheet_id, problem_id=problem.id, sort_order=order,
                    section_name=row.section_name, note=row.note))
        existing[problem.id] = order
        order += 1
    sheet.updated_at = utcnow()
    count = recalculate_season_practice_ratings(db) if payload.recalculate else 0
    db.commit()
    return dict(**sheet_detail(db, sheet, actor), recalculated_users=count)


@router.put("/admin/sheets/{sheet_id}/items")
def replace(sheet_id: int, payload: Items, db: DB, actor: Admin):
    return write_items(db, sheet_id, payload, actor, False)


@router.post("/admin/sheets/{sheet_id}/items/append")
def append_items(sheet_id: int, payload: Items, db: DB, actor: Admin):
    return write_items(db, sheet_id, payload, actor, True)


@router.patch("/admin/problems/{problem_id}/difficulty")
def difficulty(problem_id: int, payload: DifficultyPatch, db: DB, actor: Admin):
    problem = required(db, Problem, problem_id)
    override(problem, payload.manual_difficulty, actor)
    count = recalculate_season_practice_ratings(db) if payload.recalculate else 0
    db.commit()
    return dict(**problem_data(problem, get_practice_config(db)), id=problem.id, recalculated_users=count)


@router.get("/admin/problems")
def problems(db: DB, actor: Admin, platform: Platform | None = None, q: str = "", unrated_only: bool = False,
             offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=500)):
    query = select(Problem)
    if platform:
        query = query.where(Problem.platform == platform)
    if q:
        query = query.where(or_(Problem.problem_key.ilike(f"%{q}%"), Problem.title.ilike(f"%{q}%")))
    if unrated_only:
        query = query.where(Problem.manual_difficulty.is_(None),
                            or_((Problem.platform == "atcoder") & Problem.official_score.is_(None),
                                (Problem.platform != "atcoder") & Problem.official_difficulty.is_(None)))
    total = db.scalar(select(func.count()).select_from(query.subquery()))
    config = get_practice_config(db)
    return dict(total=total, items=[dict(**problem_data(p, config), id=p.id)
                                  for p in db.scalars(query.order_by(Problem.id).offset(offset).limit(limit))])
