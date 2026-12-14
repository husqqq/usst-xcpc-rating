"""Sole super-admin management router: accounts, seasons/reset, contest import/edit/replay, sync."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import require_admin
from app.importers import ImportOptions, get_importer, normalize_canonical_standings
from app.models import Contest, ContestEntry, ExternalRating, Season, User
from app.platforms.sync_service import sync_all_bound_users
from app.rating import list_rating_algorithms
from app.rating.replay import recalculate_season
from app.schemas import (
    AdminBatchCreateUsersRequest,
    AdminBatchCreateUsersResponse,
    AdminCreatedUserOut,
    AdminCreateUserRequest,
    AdminResetPasswordRequest,
    AdminResetPasswordResponse,
    AdminUpdateContestRequest,
    AdminUpdateUserRequest,
    CanonicalContestPayload,
    ContestImportPreviewResponse,
    ContestSummary,
    PreviewStandingRow,
    SeasonCreateRequest,
    SeasonOut,
    UserSummary,
)
from app.security import generate_initial_password, hash_password

router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_admin)])


# ============================================================
# 1. Member Account Management (Sole admin creates by student_id)
# ============================================================


@router.get("/users", response_model=list[UserSummary])
def admin_list_users(
    include_inactive: bool = Query(default=True),
    db: Session = Depends(get_db),
) -> list[UserSummary]:
    stmt = select(User).where(User.role == "member").order_by(User.student_id.asc())
    if not include_inactive:
        stmt = stmt.where(User.is_active.is_(True))
    users = db.execute(stmt).scalars().all()
    return [UserSummary.model_validate(u) for u in users]


@router.post("/users", response_model=AdminCreatedUserOut, status_code=status.HTTP_201_CREATED)
def admin_create_user(
    payload: AdminCreateUserRequest,
    db: Session = Depends(get_db),
) -> AdminCreatedUserOut:
    sid = payload.student_id.strip()
    if sid.lower() == "admin":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="不能使用保留字 admin 作为学号")

    exists = db.execute(
        select(User.id).where((User.student_id == sid) | (User.username == sid))
    ).scalar_one_or_none()
    if exists is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"学号 {sid} 已存在")

    raw_pwd = payload.password or generate_initial_password()
    user = User(
        username=sid,
        student_id=sid,
        display_name=payload.display_name.strip(),
        grade=payload.grade.strip() if payload.grade else None,
        password_hash=hash_password(raw_pwd),
        role="member",
        is_active=payload.is_active,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return AdminCreatedUserOut(user=UserSummary.model_validate(user), initial_password=raw_pwd)


@router.post(
    "/users/batch",
    response_model=AdminBatchCreateUsersResponse,
    status_code=status.HTTP_201_CREATED,
)
def admin_batch_create_users(
    payload: AdminBatchCreateUsersRequest,
    db: Session = Depends(get_db),
) -> AdminBatchCreateUsersResponse:
    existing_sids = set(
        db.execute(select(User.student_id).where(User.student_id.is_not(None))).scalars().all()
    )
    existing_usernames = set(db.execute(select(User.username)).scalars().all())

    created_pairs: list[tuple[User, str]] = []
    skipped: list[dict[str, str]] = []

    for item in payload.users:
        sid = item.student_id.strip()
        if not sid or sid.lower() == "admin":
            skipped.append({"student_id": sid, "reason": "无效学号或保留字"})
            continue
        if sid in existing_sids or sid in existing_usernames:
            skipped.append({"student_id": sid, "reason": "学号已存在"})
            continue

        raw_pwd = item.password or generate_initial_password()
        u = User(
            username=sid,
            student_id=sid,
            display_name=item.display_name.strip(),
            grade=item.grade.strip() if item.grade else None,
            password_hash=hash_password(raw_pwd),
            role="member",
            is_active=item.is_active,
        )
        db.add(u)
        existing_sids.add(sid)
        existing_usernames.add(sid)
        created_pairs.append((u, raw_pwd))

    db.commit()
    created_out: list[AdminCreatedUserOut] = []
    for u, pwd in created_pairs:
        db.refresh(u)
        created_out.append(AdminCreatedUserOut(user=UserSummary.model_validate(u), initial_password=pwd))

    return AdminBatchCreateUsersResponse(created=created_out, skipped=skipped)


@router.patch("/users/{student_id}", response_model=UserSummary)
def admin_update_user(
    student_id: str,
    payload: AdminUpdateUserRequest,
    db: Session = Depends(get_db),
) -> UserSummary:
    user = db.execute(
        select(User).where(User.student_id == student_id, User.role == "member")
    ).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到该学号队员")

    if payload.display_name is not None:
        user.display_name = payload.display_name.strip()
    if payload.grade is not None:
        user.grade = payload.grade.strip() or None
    if payload.is_active is not None:
        user.is_active = payload.is_active

    if payload.clear_cf_handle:
        user.cf_handle = None
        db.execute(
            delete(ExternalRating).where(
                ExternalRating.user_id == user.id, ExternalRating.platform == "codeforces"
            )
        )
    elif payload.cf_handle is not None:
        user.cf_handle = payload.cf_handle.strip() or None

    if payload.clear_atcoder_handle:
        user.atcoder_handle = None
        db.execute(
            delete(ExternalRating).where(
                ExternalRating.user_id == user.id, ExternalRating.platform == "atcoder"
            )
        )
    elif payload.atcoder_handle is not None:
        user.atcoder_handle = payload.atcoder_handle.strip() or None

    db.commit()
    db.refresh(user)
    return UserSummary.model_validate(user)


@router.post("/users/{student_id}/reset-password", response_model=AdminResetPasswordResponse)
def admin_reset_password(
    student_id: str,
    payload: AdminResetPasswordRequest,
    db: Session = Depends(get_db),
) -> AdminResetPasswordResponse:
    user = db.execute(
        select(User).where(User.student_id == student_id, User.role == "member")
    ).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到该学号队员")
    new_pwd = payload.new_password or generate_initial_password()
    user.password_hash = hash_password(new_pwd)
    db.commit()
    return AdminResetPasswordResponse(student_id=student_id, new_password=new_pwd)


# ============================================================
# 2. Season Management & Season Reset (back to 1400)
# ============================================================


@router.post("/seasons", response_model=SeasonOut, status_code=status.HTTP_201_CREATED)
@router.post("/seasons/reset", response_model=SeasonOut, status_code=status.HTTP_201_CREATED)
def admin_create_or_reset_season(
    payload: SeasonCreateRequest,
    db: Session = Depends(get_db),
) -> SeasonOut:
    """Create a new season (Season Reset: everyone starts back at 1400; previous seasons stay archived)."""
    if payload.algorithm not in list_rating_algorithms():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"不支持的算法 '{payload.algorithm}'，可用: {list_rating_algorithms()}",
        )
    dup = db.execute(select(Season.id).where(Season.name == payload.name.strip())).scalar_one_or_none()
    if dup is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="赛季名称已存在")

    if payload.set_as_current:
        db.execute(update(Season).values(is_current=False))

    season = Season(
        name=payload.name.strip(),
        is_current=payload.set_as_current,
        initial_rating=payload.initial_rating,
        algorithm=payload.algorithm,
        algorithm_config=payload.algorithm_config,
    )
    db.add(season)
    db.commit()
    db.refresh(season)
    return SeasonOut(
        id=season.id,
        name=season.name,
        is_current=season.is_current,
        initial_rating=season.initial_rating,
        algorithm=season.algorithm,
        algorithm_config=season.algorithm_config or {},
        created_at=season.created_at,
        contests_count=0,
    )


@router.post("/seasons/{season_id}/activate", response_model=SeasonOut)
def admin_activate_season(season_id: int, db: Session = Depends(get_db)) -> SeasonOut:
    season = db.get(Season, season_id)
    if season is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="赛季不存在")
    db.execute(update(Season).values(is_current=False))
    season.is_current = True
    db.commit()
    db.refresh(season)
    cnt = db.execute(select(func.count(Contest.id)).where(Contest.season_id == season.id)).scalar_one()
    return SeasonOut(
        id=season.id,
        name=season.name,
        is_current=season.is_current,
        initial_rating=season.initial_rating,
        algorithm=season.algorithm,
        algorithm_config=season.algorithm_config or {},
        created_at=season.created_at,
        contests_count=int(cnt),
    )


@router.post("/seasons/{season_id}/recalculate")
def admin_recalculate_season(season_id: int, db: Session = Depends(get_db)) -> dict[str, Any]:
    season = db.get(Season, season_id)
    if season is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="赛季不存在")
    count = recalculate_season(db, season_id)
    db.commit()
    return {"season_id": season_id, "recalculated_records": count}


# ============================================================
# 3. Contest Preview, Import, Edit, Delete (All trigger Full Replay)
# ============================================================


@router.post("/contests/preview", response_model=ContestImportPreviewResponse)
async def admin_preview_contest_import(
    file: UploadFile = File(...),
    format: str = Form("canonical_json"),
    contest_id: str | None = Form(None),
    title: str | None = Form(None),
    contest_time: str | None = Form(None),
    weight: float = Form(1.0),
    season_id: int | None = Form(None),
    use_explicit_rank: bool = Form(False),
    exclude_zero_submissions: bool = Form(True),
    exclude_groups: str = Form(""),
    teams_file: UploadFile | None = File(None),
    groups_file: UploadFile | None = File(None),
    db: Session = Depends(get_db),
) -> ContestImportPreviewResponse:
    raw_bytes = await file.read()
    teams_bytes = await teams_file.read() if teams_file is not None else None
    groups_bytes = await groups_file.read() if groups_file is not None else None

    parsed_time: datetime | None = None
    if contest_time and contest_time.strip():
        try:
            parsed_time = datetime.fromisoformat(contest_time.strip())
            if parsed_time.tzinfo is None:
                parsed_time = parsed_time.replace(tzinfo=timezone.utc)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"无效的比赛时间格式（需要 ISO-8601）: {exc}",
            ) from exc

    options = ImportOptions(
        contest_id=contest_id.strip() if contest_id and contest_id.strip() else None,
        title=title.strip() if title and title.strip() else None,
        contest_time=parsed_time,
        weight=weight,
        season_id=season_id,
        use_explicit_rank=use_explicit_rank,
        exclude_zero_submissions=exclude_zero_submissions,
        exclude_groups={g.strip() for g in exclude_groups.split(",") if g.strip()},
        teams_bytes=teams_bytes,
        groups_bytes=groups_bytes,
    )

    try:
        importer = get_importer(format)
        canonical = importer.parse(raw_bytes, file.filename or "upload", options)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    # Cross-check student_ids against users table
    sids = [s.student_id for s in canonical.standings]
    matched_users = (
        db.execute(select(User).where(User.student_id.in_(sids), User.role == "member"))
        .scalars()
        .all()
    )
    user_by_sid = {u.student_id: u for u in matched_users if u.student_id}

    preview_rows: list[PreviewStandingRow] = []
    unmatched: list[str] = []
    warnings: list[str] = []

    for item in canonical.standings:
        u = user_by_sid.get(item.student_id)
        if u is None:
            unmatched.append(item.student_id)
        preview_rows.append(
            PreviewStandingRow(
                student_id=item.student_id,
                raw_name=item.name,
                matched_user=u is not None,
                matched_display_name=u.display_name if u else None,
                user_is_active=u.is_active if u else None,
                rank=item.rank or 1,
                solved=item.solved,
                penalty=item.penalty,
                is_rated=item.is_rated,
            )
        )

    if unmatched:
        warnings.append(f"有 {len(unmatched)} 个学号尚未在系统中建号，提交前请先建号或剔除")

    rated_cnt = sum(1 for item in canonical.standings if item.is_rated)
    if rated_cnt < 2:
        warnings.append("计分人数少于 2 人，该场比赛将不会触发 Rating 变动")

    return ContestImportPreviewResponse(
        canonical=canonical,
        rows=preview_rows,
        unmatched_student_ids=unmatched,
        warnings=warnings,
    )


def _resolve_target_season(db: Session, season_id: int | None) -> Season:
    if season_id is not None:
        s = db.get(Season, season_id)
        if s is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="目标赛季不存在")
        return s
    s = db.execute(select(Season).where(Season.is_current.is_(True))).scalar_one_or_none()
    if s is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="当前没有激活赛季，请先创建赛季")
    return s


@router.post("/contests", response_model=ContestSummary, status_code=status.HTTP_201_CREATED)
def admin_import_contest(
    payload: CanonicalContestPayload,
    db: Session = Depends(get_db),
) -> ContestSummary:
    season = _resolve_target_season(db, payload.season_id)

    dup = db.execute(select(Contest.id).where(Contest.slug == payload.contest_id)).scalar_one_or_none()
    if dup is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"比赛 ID '{payload.contest_id}' 已存在",
        )

    try:
        normalized = normalize_canonical_standings(payload.standings, use_explicit_rank=False)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    sids = [s.student_id for s in normalized]
    users = (
        db.execute(select(User).where(User.student_id.in_(sids), User.role == "member"))
        .scalars()
        .all()
    )
    user_by_sid = {u.student_id: u for u in users if u.student_id}
    missing = [sid for sid in sids if sid not in user_by_sid]
    if missing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"以下学号未在系统中建号，禁止导入: {', '.join(missing[:20])}",
        )

    contest_time = payload.contest_time
    if contest_time.tzinfo is None:
        contest_time = contest_time.replace(tzinfo=timezone.utc)

    contest = Contest(
        season_id=season.id,
        slug=payload.contest_id,
        title=payload.title,
        contest_time=contest_time,
        source_type=payload.source,
        weight=payload.weight,
        is_rated=payload.is_rated,
        raw_import_json=payload.model_dump(mode="json"),
    )
    db.add(contest)
    db.flush()

    entries = [
        ContestEntry(
            contest_id=contest.id,
            user_id=user_by_sid[item.student_id].id,
            rank=item.rank or 1,
            solved=item.solved,
            penalty=item.penalty,
            is_rated=item.is_rated,
        )
        for item in normalized
    ]
    db.add_all(entries)
    db.flush()

    # Non-incremental full-season replay inside the same transaction!
    recalculate_season(db, season.id)
    db.commit()
    db.refresh(contest)

    return ContestSummary(
        id=contest.id,
        season_id=contest.season_id,
        slug=contest.slug,
        title=contest.title,
        contest_time=contest.contest_time,
        source_type=contest.source_type,
        weight=contest.weight,
        is_rated=contest.is_rated,
        participants_count=len(entries),
    )


@router.patch("/contests/{contest_id}", response_model=ContestSummary)
def admin_update_contest(
    contest_id: int,
    payload: AdminUpdateContestRequest,
    db: Session = Depends(get_db),
) -> ContestSummary:
    contest = db.get(Contest, contest_id)
    if contest is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="比赛不存在")

    affected_seasons = {contest.season_id}

    if payload.title is not None:
        contest.title = payload.title.strip()
    if payload.contest_time is not None:
        ct = payload.contest_time
        contest.contest_time = ct if ct.tzinfo is not None else ct.replace(tzinfo=timezone.utc)
    if payload.weight is not None:
        contest.weight = payload.weight
    if payload.is_rated is not None:
        contest.is_rated = payload.is_rated
    if payload.season_id is not None and payload.season_id != contest.season_id:
        target = db.get(Season, payload.season_id)
        if target is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="目标赛季不存在")
        contest.season_id = target.id
        affected_seasons.add(target.id)

    if payload.standings is not None:
        try:
            normalized = normalize_canonical_standings(payload.standings, use_explicit_rank=False)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        sids = [s.student_id for s in normalized]
        users = (
            db.execute(select(User).where(User.student_id.in_(sids), User.role == "member"))
            .scalars()
            .all()
        )
        user_by_sid = {u.student_id: u for u in users if u.student_id}
        missing = [sid for sid in sids if sid not in user_by_sid]
        if missing:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"以下学号未建号: {', '.join(missing[:20])}",
            )

        db.execute(delete(ContestEntry).where(ContestEntry.contest_id == contest.id))
        db.flush()
        db.add_all(
            [
                ContestEntry(
                    contest_id=contest.id,
                    user_id=user_by_sid[item.student_id].id,
                    rank=item.rank or 1,
                    solved=item.solved,
                    penalty=item.penalty,
                    is_rated=item.is_rated,
                )
                for item in normalized
            ]
        )
        db.flush()

    for sid in affected_seasons:
        recalculate_season(db, sid)

    db.commit()
    db.refresh(contest)
    cnt = db.execute(
        select(func.count(ContestEntry.id)).where(ContestEntry.contest_id == contest.id)
    ).scalar_one()
    return ContestSummary(
        id=contest.id,
        season_id=contest.season_id,
        slug=contest.slug,
        title=contest.title,
        contest_time=contest.contest_time,
        source_type=contest.source_type,
        weight=contest.weight,
        is_rated=contest.is_rated,
        participants_count=int(cnt),
    )


@router.delete("/contests/{contest_id}", status_code=status.HTTP_204_NO_CONTENT)
def admin_delete_contest(contest_id: int, db: Session = Depends(get_db)) -> None:
    contest = db.get(Contest, contest_id)
    if contest is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="比赛不存在")
    season_id = contest.season_id
    db.delete(contest)
    db.flush()
    recalculate_season(db, season_id)
    db.commit()


# ============================================================
# 4. External OJ Batch Sync
# ============================================================


@router.post("/sync-external")
def admin_sync_external(
    include_history: bool = Query(default=False),
    only_active: bool = Query(default=True),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return sync_all_bound_users(db, include_history=include_history, only_active=only_active)
