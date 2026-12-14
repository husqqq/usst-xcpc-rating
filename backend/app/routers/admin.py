"""Sole super-admin management router: accounts, seasons/reset, contest import/edit/replay, sync."""

from __future__ import annotations

import csv
from datetime import datetime, timezone
from typing import Any
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload
from starlette.concurrency import run_in_threadpool

from app.avatar_service import delete_user_avatar, read_validated_avatar, save_user_avatar
from app.database import get_db
from app.deps import require_admin
from app.importers import ImportOptions, get_importer, normalize_canonical_standings
from app.models import Contest, ContestEntry, ExternalRating, HonorAwardMember, RatingHistory, Season, SeasonRating, User
from app.platforms.sync_service import HandleConflict, sync_all_bound_users, sync_user_platform_handles
from app.rating import get_rating_algorithm, list_rating_algorithms
from app.rating.replay_worker import replay_manager
from app.season_snapshot_service import freeze_season_leaderboard
from app.schemas import (
    MAX_EXTERNAL_HANDLES_PER_PLATFORM,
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
    if db.scalar(select(HonorAwardMember.award_id).where(HonorAwardMember.user_id == user.id).limit(1)):
        raise HTTPException(
            status_code=409, detail=f"学号 {student_id} 已有获奖记录，不能删除。如已退队，请设为不活跃。"
        )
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
        .options(selectinload(User.external_ratings)).with_for_update()
    ).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到该学号队员")

    if payload.display_name is not None:
        user.display_name = payload.display_name.strip()
    if payload.grade is not None:
        user.grade = payload.grade.strip() or None
    if payload.is_active is not None:
        user.is_active = payload.is_active

    try:
        for platform, clear, handles, single, existing in (
            ("codeforces", payload.clear_cf_handle, payload.cf_handles, payload.cf_handle, user.cf_handles),
            ("atcoder", payload.clear_atcoder_handle, payload.atcoder_handles, payload.atcoder_handle, user.atcoder_handles),
        ):
            if clear:
                handles = []
            elif handles is None:
                if single is None:
                    continue
                cleaned = single.strip()
                handles = []
                if cleaned:
                    handles = [cleaned] + [h for h in existing if h.lower() != cleaned.lower()]
                    handles = handles[:MAX_EXTERNAL_HANDLES_PER_PLATFORM]
            sync_user_platform_handles(db, user, platform, handles, verify_online=False)
        db.commit()
    except (IntegrityError, HandleConflict) as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="该平台账号已被其他队员绑定或发生并发冲突，请重试") from exc

    db.refresh(user, ["external_ratings"])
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


@router.post("/users/{student_id}/avatar", response_model=UserSummary)
async def admin_upload_user_avatar(
    student_id: str,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> UserSummary:
    user_id = db.scalar(
        select(User.id).where(User.student_id == student_id, User.role == "member")
    )
    if user_id is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到该学号队员")
    data, content_type = await read_validated_avatar(file)
    user = save_user_avatar(db, user_id, data, content_type)
    return UserSummary.model_validate(user)


@router.delete("/users/{student_id}/avatar", response_model=UserSummary)
def admin_delete_user_avatar(
    student_id: str,
    db: Session = Depends(get_db),
) -> UserSummary:
    user_id = db.scalar(
        select(User.id).where(User.student_id == student_id, User.role == "member")
    )
    if user_id is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到该学号队员")
    user = delete_user_avatar(db, user_id)
    return UserSummary.model_validate(user)


# ============================================================
# 2. Season Management & Season Reset (back to 1400)
# ============================================================


def _clear_current_season(db: Session, target_id: int | None = None) -> None:
    # Serialize even when bootstrapping an empty seasons table.
    db.execute(select(func.pg_advisory_xact_lock(78292, 0)))
    seasons = db.scalars(
        select(Season).order_by(Season.id).with_for_update().execution_options(populate_existing=True)
    ).all()
    for current in seasons:
        if not current.is_current or current.id == target_id:
            continue
        if current.replay_status in ("queued", "running"):
            raise HTTPException(status_code=409, detail="请等待当前赛季后台重算完成后再开启新赛季")
        # Preserve a reactivated season's original roster. Only manual freeze replaces it.
        if current.frozen_at is None:
            freeze_season_leaderboard(db, current)
        current.is_current = False
    db.flush()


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
    try:
        get_rating_algorithm(
            name=payload.algorithm, initial_rating=payload.initial_rating, config=payload.algorithm_config
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    dup = db.execute(select(Season.id).where(Season.name == payload.name.strip())).scalar_one_or_none()
    if dup is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="赛季名称已存在")

    if payload.set_as_current:
        _clear_current_season(db)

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
    return SeasonOut.model_validate(season)


def _season_with_count(db: Session, season: Season) -> SeasonOut:
    count = db.scalar(select(func.count(Contest.id)).where(Contest.season_id == season.id))
    return SeasonOut.model_validate(season).model_copy(update={"contests_count": count})


@router.post("/seasons/{season_id}/freeze", response_model=SeasonOut)
def admin_freeze_season(season_id: int, db: Session = Depends(get_db)) -> SeasonOut:
    """Explicitly rebuild an archive from today's active membership."""
    season = db.get(Season, season_id, with_for_update=True)
    if season is None:
        raise HTTPException(status_code=404, detail="赛季不存在")
    if season.is_current:
        raise HTTPException(status_code=409, detail="只能定格非当前赛季")
    if season.replay_status in ("queued", "running"):
        raise HTTPException(status_code=409, detail="请等待赛季后台重算完成后再定格")
    freeze_season_leaderboard(db, season)
    db.refresh(season)
    result = _season_with_count(db, season)
    db.commit()
    return result


@router.post("/seasons/{season_id}/activate", response_model=SeasonOut)
def admin_activate_season(season_id: int, db: Session = Depends(get_db)) -> SeasonOut:
    season = db.get(Season, season_id)
    if season is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="赛季不存在")
    _clear_current_season(db, season_id)
    season.is_current = True
    db.commit()
    db.refresh(season)
    return _season_with_count(db, season)


def _mark_seasons_queued(db: Session, season_ids: set[int] | list[int]) -> datetime:
    db.scalars(
        select(Season.id).where(Season.id.in_(season_ids)).order_by(Season.id).with_for_update()
    ).all()
    now = datetime.now(timezone.utc)
    db.execute(
        update(Season)
        .where(Season.id.in_(list(season_ids)))
        .values(
            replay_requested_version=Season.replay_requested_version + 1,
            replay_status="queued", replay_error=None, replay_updated_at=now,
        )
    )
    return now


def _last_records(season: Season) -> int | None:
    if season.replay_last_records is not None:
        return season.replay_last_records
    return replay_manager.get_last_records(season.id)


@router.post(
    "/seasons/{season_id}/recalculate",
    response_model=SeasonReplayStatusOut,
    status_code=status.HTTP_202_ACCEPTED,
)
def admin_recalculate_season(season_id: int, db: Session = Depends(get_db)) -> SeasonReplayStatusOut:
    season = db.get(Season, season_id)
    if season is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="赛季不存在")
    now = _mark_seasons_queued(db, {season_id})
    db.commit()
    replay_manager.enqueue(season_id)
    return SeasonReplayStatusOut(
        season_id=season_id,
        status="queued",
        last_recalculated_records=_last_records(season),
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
        last_recalculated_records=_last_records(season),
        last_error=season.replay_error,
        updated_at=season.replay_updated_at,
    )


# ============================================================
# 3. Contest Preview, Import, Edit, Delete (All trigger Full Replay)
# ============================================================


MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024


async def _read_import_file(file: UploadFile) -> bytes:
    data = await file.read(MAX_IMPORT_FILE_BYTES + 1)
    if len(data) > MAX_IMPORT_FILE_BYTES:
        raise HTTPException(status_code=413, detail=f"文件 {file.filename} 超过单文件 10 MB 限制")
    return data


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
    raw_bytes = await _read_import_file(file)
    teams_bytes = await _read_import_file(teams_file) if teams_file is not None else None
    groups_bytes = await _read_import_file(groups_file) if groups_file is not None else None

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
        canonical = await run_in_threadpool(importer.parse, raw_bytes, file.filename or "upload", options)
    # UnicodeDecodeError is a ValueError. CSV and XLSX readers also raise format-specific errors.
    except (ValueError, KeyError, TypeError, OverflowError, csv.Error, BadZipFile, ParseError, OSError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=f"无法解析导入文件，请检查格式和内容：{exc}"
        ) from exc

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
            use_explicit_rank=(payload.scoring_mode == "award" or payload.rank_mode == "explicit"),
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
        extra={"scoring_mode": payload.scoring_mode, "rank_mode": payload.rank_mode},
    )
    # Lock before inserting the FK, avoiding concurrent KEY SHARE lock upgrades.
    if contest.is_rated:
        _mark_seasons_queued(db, {season.id})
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
    db.commit()
    if contest.is_rated:
        replay_manager.enqueue(season.id)
    db.refresh(contest)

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
    contest = db.scalar(select(Contest).where(Contest.id == contest_id).with_for_update())
    if contest is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="比赛不存在")

    old_season_id, old_is_rated = contest.season_id, contest.is_rated
    old_time, old_weight = contest.contest_time, contest.weight
    standings_changed = False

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
        db.execute(delete(RatingHistory).where(RatingHistory.contest_id == contest.id))
        db.execute(
            update(SeasonRating).where(SeasonRating.last_contest_id == contest.id)
            .values(last_contest_id=None)
        )

    if payload.standings is not None:
        rank_mode = str((contest.extra or {}).get("rank_mode") or "auto")
        scoring_mode = str((contest.extra or {}).get("scoring_mode") or "icpc")
        try:
            normalized = normalize_canonical_standings(
                payload.standings,
                use_explicit_rank=(scoring_mode == "award" or rank_mode == "explicit"),
                scoring_mode=scoring_mode,
            )
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        user_by_sid = _resolve_contest_users(db, [s.student_id for s in normalized])

        previous = db.execute(
            select(ContestEntry.user_id, ContestEntry.rank).where(
                ContestEntry.contest_id == contest.id, ContestEntry.is_rated
            )
        ).all()
        standings_changed = set(previous) != {
            (user_by_sid[item.student_id].id, item.rank or 1)
            for item in normalized if item.is_rated
        }
        db.execute(delete(ContestEntry).where(ContestEntry.contest_id == contest.id))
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

    affected_seasons = {old_season_id, contest.season_id}
    needs_replay = (old_is_rated or contest.is_rated) and (
        old_season_id != contest.season_id or old_is_rated != contest.is_rated
        or old_time != contest.contest_time or old_weight != contest.weight or standings_changed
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
    contest = db.scalar(select(Contest).where(Contest.id == contest_id).with_for_update())
    if contest is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="比赛不存在")
    season_id = contest.season_id
    is_rated = contest.is_rated
    db.execute(delete(RatingHistory).where(RatingHistory.contest_id == contest_id))
    db.delete(contest)
    db.flush()
    if is_rated:
        _mark_seasons_queued(db, {season_id})
    db.commit()
    if is_rated:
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
