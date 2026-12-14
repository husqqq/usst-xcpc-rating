"""Sole super-admin management router: accounts, seasons/reset, contest import/edit/replay, sync."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.deps import require_admin
from app.importers import ImportOptions, get_importer, normalize_canonical_standings
from app.models import Contest, ContestEntry, ExternalRating, Season, User
from app.platforms.sync_service import sync_all_bound_users, sync_user_platform_handles
from app.rating import list_rating_algorithms
from app.rating.replay_worker import replay_manager
from app.schemas import (
    AdminBatchCreateUsersRequest,
    AdminBatchCreateUsersResponse,
    AdminCreatedUserOut,
    AdminCreateUserRequest,
    AdminMemberOut,
    AdminResetPasswordRequest,
    AdminResetPasswordResponse,
    AdminSkippedUser,
    AdminUpdateContestRequest,
    AdminUpdateUserRequest,
    CanonicalContestPayload,
    ContestImportPreviewResponse,
    ContestSummary,
    PreviewStandingRow,
    SeasonCreateRequest,
    SeasonOut,
    SeasonReplayStatusOut,
    UserSummary,
    valid_student_id,
)
from app.security import generate_initial_password, hash_password

router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_admin)])


# ============================================================
# 1. Member Account Management (Sole admin creates by student_id)
# ============================================================


@router.get("/users", response_model=list[AdminMemberOut])
def admin_list_users(
    include_inactive: bool = Query(default=True),
    db: Session = Depends(get_db),
) -> list[AdminMemberOut]:
    # A contest entry counts even if no rating change was produced.
    stmt = (
        select(User, func.count(ContestEntry.id))
        .outerjoin(ContestEntry, ContestEntry.user_id == User.id)
        .where(User.role == "member")
        .options(selectinload(User.external_ratings))
        .group_by(User.id)
        .order_by(User.student_id)
    )
    if not include_inactive:
        stmt = stmt.where(User.is_active.is_(True))
    return [
        AdminMemberOut(**UserSummary.model_validate(user).model_dump(), participation_count=count)
        for user, count in db.execute(stmt)
    ]


def _insert_member(db: Session, item: AdminCreateUserRequest) -> AdminCreatedUserOut | None:
    raw_pwd = item.password or generate_initial_password()
    # A concurrent submission of the same ID must never overwrite the original account.
    user = db.scalar(
        insert(User)
        .values(
            username=item.student_id,
            student_id=item.student_id,
            display_name=item.display_name,
            grade=item.grade.strip() if item.grade else None,
            password_hash=hash_password(raw_pwd),
            role="member",
            is_active=item.is_active,
        )
        .on_conflict_do_nothing()
        .returning(User)
    )
    if user is None:
        return None
    return AdminCreatedUserOut(user=UserSummary.model_validate(user), initial_password=raw_pwd)


@router.post("/users", response_model=AdminCreatedUserOut, status_code=status.HTTP_201_CREATED)
def admin_create_user(
    payload: AdminCreateUserRequest,
    db: Session = Depends(get_db),
) -> AdminCreatedUserOut:
    if error := payload.creation_error():
        raise HTTPException(status_code=422, detail=error)
    created = _insert_member(db, payload)
    if created is None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=f"学号 {payload.student_id} 已存在")
    db.commit()
    return created


@router.post(
    "/users/batch",
    response_model=AdminBatchCreateUsersResponse,
    status_code=status.HTTP_201_CREATED,
)
def admin_batch_create_users(
    payload: AdminBatchCreateUsersRequest,
    db: Session = Depends(get_db),
) -> AdminBatchCreateUsersResponse:
    sids = [item.student_id for item in payload.users]
    existing = set(db.scalars(select(User.username).where(User.username.in_(sids))))
    seen: set[str] = set()
    created: list[AdminCreatedUserOut] = []
    skipped: list[AdminSkippedUser] = []

    for row, item in enumerate(payload.users, start=1):
        sid = item.student_id
        reason = item.creation_error()
        if not reason and sid in seen:
            reason = "本批次学号重复"
        if not reason and sid in existing:
            reason = "学号已存在"
        member = None if reason else _insert_member(db, item)
        if member is None:
            skipped.append(AdminSkippedUser(row=row, student_id=sid, reason=reason or "学号已存在"))
            continue
        seen.add(sid)
        created.append(member)

    db.commit()
    return AdminBatchCreateUsersResponse(created=created, skipped=skipped)


@router.delete("/users/{student_id}", status_code=status.HTTP_204_NO_CONTENT)
def admin_delete_user(
    student_id: str,
    expected_user_id: int | None = None,
    db: Session = Depends(get_db),
) -> None:
    # Lock before checking all seasons. The RESTRICT foreign key also guards concurrent inserts.
    user = db.scalar(
        select(User).where(User.student_id == student_id, User.role == "member").with_for_update()
    )
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到该学号队员")
    if expected_user_id is not None and user.id != expected_user_id:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="该学号已重新建号，请刷新后核对")
    if db.scalar(select(ContestEntry.id).where(ContestEntry.user_id == user.id).limit(1)) is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"学号 {student_id} 已有参赛记录，不能删除。如已退队，请设为不活跃。",
        )
    db.delete(user)
    db.commit()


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
        sync_user_platform_handles(db, user, "codeforces", [], verify_online=False)
    elif payload.cf_handle is not None:
        cleaned = payload.cf_handle.strip()
        sync_user_platform_handles(
            db, user, "codeforces", [cleaned] if cleaned else [], verify_online=False
        )

    if payload.clear_atcoder_handle:
        sync_user_platform_handles(db, user, "atcoder", [], verify_online=False)
    elif payload.atcoder_handle is not None:
        cleaned = payload.atcoder_handle.strip()
        sync_user_platform_handles(
            db, user, "atcoder", [cleaned] if cleaned else [], verify_online=False
        )

    db.commit()
    refreshed = db.execute(
        select(User).where(User.id == user.id).options(selectinload(User.external_ratings))
    ).scalar_one()
    return UserSummary.model_validate(refreshed)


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
        replay_status=season.replay_status,
        replay_error=season.replay_error,
        replay_updated_at=season.replay_updated_at,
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
        replay_status=season.replay_status,
        replay_error=season.replay_error,
        replay_updated_at=season.replay_updated_at,
        created_at=season.created_at,
        contests_count=int(cnt),
    )


def _mark_seasons_queued(db: Session, season_ids: set[int] | list[int]) -> None:
    now = datetime.now(timezone.utc)
    db.execute(
        update(Season)
        .where(Season.id.in_(list(season_ids)))
        .values(replay_status="queued", replay_error=None, replay_updated_at=now)
    )


@router.post(
    "/seasons/{season_id}/recalculate",
    response_model=SeasonReplayStatusOut,
    status_code=status.HTTP_202_ACCEPTED,
)
def admin_recalculate_season(season_id: int, db: Session = Depends(get_db)) -> SeasonReplayStatusOut:
    season = db.get(Season, season_id)
    if season is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="赛季不存在")
    now = datetime.now(timezone.utc)
    season.replay_status = "queued"
    season.replay_error = None
    season.replay_updated_at = now
    db.commit()
    replay_manager.enqueue(season_id)
    return SeasonReplayStatusOut(
        season_id=season_id,
        status="queued",
        last_recalculated_records=replay_manager.get_last_records(season_id),
        last_error=None,
        updated_at=now,
    )


@router.get("/seasons/{season_id}/replay-status", response_model=SeasonReplayStatusOut)
def admin_get_season_replay_status(
    season_id: int, db: Session = Depends(get_db)
) -> SeasonReplayStatusOut:
    season = db.get(Season, season_id)
    if season is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="赛季不存在")
    return SeasonReplayStatusOut(
        season_id=season_id,
        status=season.replay_status,
        last_recalculated_records=replay_manager.get_last_records(season_id),
        last_error=season.replay_error,
        updated_at=season.replay_updated_at,
    )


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
                score=item.score,
                award=item.award,
                is_rated=item.is_rated,
            )
        )

    invalid = [sid for sid in unmatched if not valid_student_id(sid)]
    if invalid:
        warnings.append(f"有 {len(invalid)} 个未匹配的学号不符合 10 位数字格式，请核对原表及前导零")
    if len(unmatched) > len(invalid):
        warnings.append(f"有 {len(unmatched) - len(invalid)} 个学号尚未建号，请先建号或修正原表")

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


def _resolve_contest_users(db: Session, sids: list[str]) -> dict[str, User]:
    # Keep a concurrent account deletion from invalidating the match before entries are saved.
    users = db.scalars(
        select(User)
        .where(User.student_id.in_(sids), User.role == "member")
        .with_for_update(read=True, key_share=True)
    )
    user_by_sid = {u.student_id: u for u in users if u.student_id}
    missing = [sid for sid in sids if sid not in user_by_sid]
    if missing:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"以下学号未在系统中建号，禁止导入: {', '.join(missing[:20])}",
        )
    return user_by_sid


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
        normalized = normalize_canonical_standings(
            payload.standings,
            use_explicit_rank=(payload.scoring_mode == "award"),
            scoring_mode=payload.scoring_mode,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    user_by_sid = _resolve_contest_users(db, [s.student_id for s in normalized])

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
        extra={"scoring_mode": payload.scoring_mode},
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
            extra={
                k: v
                for k, v in (("score", item.score), ("award", item.award))
                if v is not None
            },
        )
        for item in normalized
    ]
    db.add_all(entries)
    _mark_seasons_queued(db, {season.id})
    db.commit()
    db.refresh(contest)

    # Trigger non-blocking background full-season replay after commit.
    replay_manager.enqueue(season.id)

    return ContestSummary(
        id=contest.id,
        season_id=contest.season_id,
        slug=contest.slug,
        title=contest.title,
        contest_time=contest.contest_time,
        source_type=contest.source_type,
        scoring_mode=payload.scoring_mode,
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
    needs_replay = False

    if payload.title is not None:
        contest.title = payload.title.strip()
    if payload.contest_time is not None:
        ct = payload.contest_time
        contest.contest_time = ct if ct.tzinfo is not None else ct.replace(tzinfo=timezone.utc)
        needs_replay = True
    if payload.weight is not None:
        contest.weight = payload.weight
        needs_replay = True
    if payload.is_rated is not None:
        contest.is_rated = payload.is_rated
        needs_replay = True
    if payload.season_id is not None and payload.season_id != contest.season_id:
        target = db.get(Season, payload.season_id)
        if target is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="目标赛季不存在")
        contest.season_id = target.id
        affected_seasons.add(target.id)
        needs_replay = True

    if payload.standings is not None:
        needs_replay = True
        scoring_mode = str((contest.extra or {}).get("scoring_mode") or "icpc")
        try:
            normalized = normalize_canonical_standings(
                payload.standings,
                use_explicit_rank=(scoring_mode == "award"),
                scoring_mode=scoring_mode,
            )
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        user_by_sid = _resolve_contest_users(db, [s.student_id for s in normalized])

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
                    extra={
                        k: v
                        for k, v in (("score", item.score), ("award", item.award))
                        if v is not None
                    },
                )
                for item in normalized
            ]
        )

    if needs_replay:
        _mark_seasons_queued(db, affected_seasons)
    db.commit()
    if needs_replay:
        replay_manager.enqueue_many(affected_seasons)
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
        scoring_mode=str((contest.extra or {}).get("scoring_mode") or "icpc"),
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
    _mark_seasons_queued(db, {season_id})
    db.commit()
    replay_manager.enqueue(season_id)


# ============================================================
# 4. External OJ Batch Sync
# ============================================================


@router.post("/sync-external")
def admin_sync_external(
    include_history: bool = Query(default=True),
    only_active: bool = Query(default=True),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    return sync_all_bound_users(db, include_history=include_history, only_active=only_active)
