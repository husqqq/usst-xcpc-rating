"""Sole super-admin management router: accounts, seasons/reset, contest import/edit/replay, sync."""

from __future__ import annotations

import csv
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Literal
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, Query, UploadFile, status
from loguru import logger
from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload
from starlette.concurrency import run_in_threadpool

from app import practice_rating_service as practice
from app.avatar_service import delete_user_avatar, read_validated_avatar, save_user_avatar
from app.config import get_settings
from app.database import get_db
from app.logging_config import read_log_tail
from app.deps import require_admin
from app.importers import ImportOptions, get_importer, normalize_canonical_standings
from app.models import (
    Contest, ContestEntry, ExternalContest, ExternalRating, HonorAwardMember, RatingHistory, Season, SeasonRating,
    SystemSetting, UpcomingOfflineContest, User, utcnow,
)
from app.platforms.atcoder_session import (
    get_atcoder_session_status,
    is_authenticated_revel_session,
    normalize_revel_session,
    save_atcoder_session,
    verify_atcoder_session,
)
from app.platforms.online_contests_service import sync_online_contest_list
from app.platforms.season_practice_backfill import BackfillAlreadyRunningError, season_backfill_manager
from app.platforms.user_practice_backfill import handle_snapshot, handles_committed
from app.platforms.sync_service import HandleConflict, sync_all_bound_users, sync_user_platform_handles
from app.rating import get_rating_algorithm, list_rating_algorithms
from app.rating.replay_worker import replay_manager
from app.season_snapshot_service import freeze_season_leaderboard, refresh_frozen_season_ratings
from app.schemas import (
    AdminAtCoderSessionUpdate,
    AdminSeasonBackfillJobOut, AdminSeasonPracticeBackfillRequest,
    AtCoderSessionStatusOut,
    PracticeRatingConfig, SeasonUpdateRequest,
    AdminOnlineContestSettingsUpdate,
    AdminOnlineContestUpdate,
    AdminOnlineContestVisibilityOut,
    OfflineContestCreate,
    OfflineContestOut,
    OfflineContestUpdate,
    OnlineContestSettingsOut,
    MAX_EXTERNAL_HANDLES_PER_PLATFORM,
    AdminBatchCreateUsersRequest,
    AdminBatchCreateUsersResponse,
    AdminContestRosterResponse,
    AdminContestRosterRow,
    AdminPendingBackfillContestRef,
    AdminPendingBackfillMember,
    AdminSeasonBackfillRequest,
    AdminSeasonBackfillResponse,
    AdminSeasonBackfillsResponse,
    AdminUpdateContestRosterRequest,
    CanonicalStandingItem,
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
    MatchCandidate,
    MatchStatus,
    PreviewStandingRow,
    SeasonCreateRequest,
    SeasonOut,
    SeasonReplayStatusOut,
    UserSummary,
    valid_student_id,
)
from app.security import generate_initial_password, hash_password

router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_admin)])


@router.get("/logs")
def admin_logs(
    channel: Literal["app", "error"] = "app",
    limit: int = Query(default=200, ge=1, le=1000),
    level: str | None = Query(default=None),
    search: str | None = Query(default=None),
    exclude: list[str] | None = Query(default=None),
) -> dict:
    return read_log_tail(get_settings(), channel, limit, level, search, exclude)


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
    logger.info("User created user_id={user_id}", user_id=created.user.id)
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
    logger.info("Users created count={count} skipped={skipped}", count=len(created), skipped=len(skipped))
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
    logger.info("User deleted user_id={user_id}", user_id=user.id)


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
        before = handle_snapshot(db, user.id)
        for platform, clear, handles, single, existing in (
            ("codeforces", payload.clear_cf_handle, payload.cf_handles, payload.cf_handle, user.cf_handles),
            ("atcoder", payload.clear_atcoder_handle, payload.atcoder_handles, payload.atcoder_handle, user.atcoder_handles),
            ("hydro", payload.clear_hydro_handle, payload.hydro_handles, payload.hydro_handle, user.hydro_handles),
            ("nowcoder", payload.clear_nowcoder_handle, payload.nowcoder_handles, payload.nowcoder_handle, user.nowcoder_handles),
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
        after = handle_snapshot(db, user.id)
        if before != after:
            practice.recalculate_season_practice_ratings(db)
        db.commit()
    except (IntegrityError, HandleConflict) as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="该平台账号已被其他队员绑定或发生并发冲突，请重试") from exc

    handles_committed(db, user, before, after, "admin")

    db.refresh(user, ["external_ratings"])
    return UserSummary.model_validate(user)


@router.post("/users/{student_id}/reset-password", response_model=AdminResetPasswordResponse)
def admin_reset_password(
    student_id: str,
    payload: AdminResetPasswordRequest,
    db: Session = Depends(get_db),
) -> AdminResetPasswordResponse:
    user = db.execute(
        select(User).where(User.student_id == student_id, User.role == "member").with_for_update()
    ).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到该学号队员")
    new_pwd = payload.new_password or generate_initial_password()
    user.password_hash = hash_password(new_pwd)
    user.token_version += 1
    db.commit()
    logger.info("Password reset user_id={user_id}", user_id=user.id)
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
        current.end_at = utcnow()
        practice.recalculate_season_practice_ratings(db)
        # Preserve a reactivated season's original roster. Only manual freeze replaces it.
        if current.frozen_at is None:
            freeze_season_leaderboard(db, current)
        else:
            refresh_frozen_season_ratings(db, current.id, closing_reactivated=True)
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
        start_at=practice.season_time(payload.start_at) if payload.start_at else utcnow(),
        initial_rating=payload.initial_rating,
        algorithm=payload.algorithm,
        algorithm_config=payload.algorithm_config,
    )
    db.add(season)
    if payload.set_as_current:
        practice.recalculate_season_practice_ratings(db)
    db.commit()
    logger.info("Season reset season_id={season_id} current={current}", season_id=season.id, current=season.is_current)
    db.refresh(season)
    return SeasonOut.model_validate(season)


def _season_with_count(db: Session, season: Season) -> SeasonOut:
    count = db.scalar(select(func.count(Contest.id)).where(Contest.season_id == season.id))
    return SeasonOut.model_validate(season).model_copy(update={"contests_count": count})


@router.patch("/seasons/{season_id}")
def update_season(season_id: int, payload: SeasonUpdateRequest, db: Session = Depends(get_db)) -> SeasonOut:
    season = db.get(Season, season_id, with_for_update=True)
    if not season:
        raise HTTPException(404, "赛季不存在")
    if payload.start_at:
        season.start_at = practice.season_time(payload.start_at)
    if "end_at" in payload.model_fields_set:
        if season.is_current:
            raise HTTPException(422, "当前赛季不能设置结束时间")
        season.end_at = practice.season_time(payload.end_at) if payload.end_at else None
    if season.end_at and season.end_at < season.start_at:
        raise HTTPException(422, "结束时间不能早于开始时间")
    if season.is_current:
        practice.recalculate_season_practice_ratings(db)
    db.commit()
    logger.info("Season updated season_id={season_id}", season_id=season_id)
    return _season_with_count(db, season)


@router.get("/practice-rating/config")
def read_practice_config(db: Session = Depends(get_db)) -> PracticeRatingConfig:
    return practice.get_practice_config(db)


@router.put("/practice-rating/config")
def save_practice_config(payload: PracticeRatingConfig, db: Session = Depends(get_db)) -> PracticeRatingConfig:
    practice.update_practice_config(db, payload)
    return practice.get_practice_config(db)


@router.get("/practice-rating/backfill")
def get_season_backfill() -> AdminSeasonBackfillJobOut:
    return season_backfill_manager.get_status()


@router.post("/practice-rating/backfill", status_code=202, response_model=AdminSeasonBackfillJobOut)
def start_season_backfill(
    payload: AdminSeasonPracticeBackfillRequest = Body(default_factory=AdminSeasonPracticeBackfillRequest),
) -> AdminSeasonBackfillJobOut:
    try:
        job = season_backfill_manager.start_job(payload)
        logger.info("Season practice backfill requested")
        return job
    except BackfillAlreadyRunningError as exc:
        raise HTTPException(409, "全赛季重拉任务正在后台运行中，请等待本次任务完成后再发起新的请求") from exc
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc


@router.post("/practice-rating/recalculate")
def recalculate_practice(db: Session = Depends(get_db)) -> dict[str, int]:
    count = practice.recalculate_season_practice_ratings(db)
    db.commit()
    return {"users_count": count}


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
    logger.info("Season frozen season_id={season_id}", season_id=season_id)
    return result


@router.post("/seasons/{season_id}/activate", response_model=SeasonOut)
def admin_activate_season(season_id: int, db: Session = Depends(get_db)) -> SeasonOut:
    season = db.get(Season, season_id)
    if season is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="赛季不存在")
    _clear_current_season(db, season_id)
    season.is_current = True
    season.end_at = None
    practice.recalculate_season_practice_ratings(db)
    db.commit()
    logger.info("Season activated season_id={season_id}", season_id=season_id)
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


@dataclass
class _RowMatch:
    item: CanonicalStandingItem
    status: MatchStatus = "unmatched"
    user: User | None = None
    candidates: tuple[User, ...] = ()

    def candidate_details(self) -> list[MatchCandidate]:
        return [MatchCandidate.model_validate(u, from_attributes=True) for u in self.candidates]

    def bound_item(self) -> CanonicalStandingItem:
        assert self.user is not None
        return self.item.model_copy(update={"student_id": self.user.student_id})


class _MemberIndex:
    def __init__(self, db: Session):
        self.by_id: dict[str, User] = {}
        self.by_name: dict[str, list[User]] = {}
        for user in db.scalars(select(User).where(User.role == "member").order_by(
            User.is_active.desc(), User.student_id
        )):
            if user.student_id:
                self.by_id[user.student_id] = user
                self.by_name.setdefault(user.display_name.strip().casefold(), []).append(user)

    def match(
        self, items: list[CanonicalStandingItem], bindings: dict[str, str | None],
        *, strict: bool = False, existing: dict[str, str] | None = None,
    ) -> list[_RowMatch]:
        if strict and bindings.keys() - {item.row_key for item in items}:
            raise HTTPException(400, "绑定的榜单行不存在")
        matches = [_RowMatch(item) for item in items]
        claimed: set[int] = set()

        # Reserve manual choices and previously imported name matches before ID and name lookup.
        def priority(match: _RowMatch) -> int:
            if match.item.row_key in bindings:
                return 0
            if existing and match.item.row_key in existing:
                return 1
            return 2 if match.item.student_id else 3

        for match in sorted(matches, key=priority):
            item = match.item
            key = item.row_key
            if key in bindings:
                sid = bindings[key]
                if sid is None:
                    continue
                user = self.by_id.get(sid)
                if strict and (not user or user.id in claimed):
                    raise HTTPException(400, f"绑定学号 {sid} 不存在或重复")
                status = "manual"
            elif existing and key in existing:
                user = self.by_id.get(existing[key])
                status = "matched_name"
            elif item.student_id:
                user = self.by_id.get(item.student_id)
                status = "matched_id"
            else:
                name = (item.name or "").lstrip("* \t\n\r").strip().casefold()
                candidates = self.by_name.get(name, [])
                if len(candidates) > 1:
                    match.status = "ambiguous_name"
                    match.candidates = tuple(candidates)
                    continue
                user = candidates[0] if candidates else None
                status = "matched_name"
            if user is None:
                continue
            if user.id in claimed:
                match.status = "ambiguous_name"
                match.candidates = (user,)
                continue
            claimed.add(user.id)
            match.status = status
            match.user = user
        return matches


@router.post("/contests/preview", response_model=ContestImportPreviewResponse)
async def admin_preview_contest_import(
    file: UploadFile = File(...),
    format: str = Form("canonical_json"),
    contest_id: str | None = Form(None),
    title: str | None = Form(None),
    contest_time: str | None = Form(None),
    weight: float = Form(1.0),
    is_rated: bool | None = Form(None),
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
        is_rated=is_rated if is_rated is not None else True,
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

    if is_rated is not None:
        canonical.is_rated = is_rated

    matches = _MemberIndex(db).match(canonical.standings, canonical.row_bindings, strict=True)
    preview_rows: list[PreviewStandingRow] = []
    warnings: list[str] = []
    for match in matches:
        item, u = match.item, match.user
        preview_rows.append(
            PreviewStandingRow(
                row_key=item.row_key, student_id=item.student_id,
                matched_student_id=u.student_id if u else None,
                matched_grade=u.grade if u else None,
                match_status=match.status, candidates=match.candidate_details(),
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

    inactive = [f"{m.user.display_name}（{m.user.student_id}）" for m in matches if m.user and not m.user.is_active]
    if inactive:
        warnings.append("⚠ 已匹配到停用成员，请核对是否纳入比赛：" + "、".join(inactive))
    ambiguous = [m.item.name or m.item.student_id for m in matches if m.status == "ambiguous_name"]
    if ambiguous:
        warnings.append("存在重名或重复匹配，请手动绑定：" + "、".join(dict.fromkeys(ambiguous)))
    by_name = sum(m.status == "matched_name" for m in matches)
    if by_name:
        warnings.append(f"已按姓名自动匹配 {by_name} 人，请核对学号")
    missing = [m.item for m in matches if m.status == "unmatched" and m.item.row_key not in canonical.row_bindings]
    unmatched = [item.student_id for item in missing if item.student_id]
    invalid = [sid for sid in unmatched if not valid_student_id(sid)]
    if invalid:
        warnings.append(f"有 {len(invalid)} 个未匹配的学号不符合 10 位数字格式，请核对原表及前导零")
    if missing:
        warnings.append(f"有 {len(missing)} 行未匹配，导入时将跳过并保留在原始榜单中，可稍后补录")

    matched_rated_cnt = sum(m.item.is_rated for m in matches if m.user)
    if not canonical.is_rated:
        warnings.append("本场比赛已设为 Unrated（不计分），导入后仅记录成绩，不会触发 Rating 变动")
    elif matched_rated_cnt < 2:
        warnings.append("当前已匹配的计分人数少于 2 人，该场比赛暂不会触发 Rating 变动（后续补录人员后重算即可生效）")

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


def _normalize_for_contest(
    contest: Contest, items: list[CanonicalStandingItem],
) -> list[CanonicalStandingItem]:
    mode = contest.extra.get("scoring_mode", "icpc")
    return normalize_canonical_standings(
        items, use_explicit_rank=mode == "award" or contest.extra.get("rank_mode") == "explicit",
        scoring_mode=mode,
    )


def _build_entries(
    contest: Contest, items: list[CanonicalStandingItem], user_by_sid: dict[str, User],
) -> list[ContestEntry]:
    if not items:
        return []
    normalized = _normalize_for_contest(contest, items)
    return [
        ContestEntry(
            contest_id=contest.id,
            user_id=user_by_sid[item.student_id].id,
            rank=item.rank or 1,
            solved=item.solved,
            penalty=item.penalty,
            is_rated=item.is_rated,
            extra={
                k: v
                for k, v in (("score", item.score), ("award", item.award), ("row_key", item.row_key))
                if v is not None
            },
        )
        for item in normalized
    ]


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

    matches = _MemberIndex(db).match(normalized, payload.row_bindings, strict=True)
    matched_items = [m.bound_item() for m in matches if m.user]
    user_by_sid = _resolve_contest_users(db, [item.student_id for item in matched_items])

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
        raw_import_json=payload.model_copy(update={"standings": normalized}).model_dump(mode="json"),
        extra={"scoring_mode": payload.scoring_mode, "rank_mode": payload.rank_mode},
    )
    # Lock before inserting the FK, avoiding concurrent KEY SHARE lock upgrades.
    if contest.is_rated:
        _mark_seasons_queued(db, {season.id})
    db.add(contest)
    db.flush()

    entries = _build_entries(contest, matched_items, user_by_sid)
    db.add_all(entries)
    db.commit()
    logger.info(
        "Contest imported contest_id={contest_id} season_id={season_id} entries={entries}",
        contest_id=contest.id, season_id=season.id, entries=len(entries),
    )
    if contest.is_rated:
        replay_manager.enqueue(season.id)
    db.refresh(contest)

    return _contest_summary(contest, len(entries))


def _contest_summary(contest: Contest, count: int) -> ContestSummary:
    return ContestSummary(
        id=contest.id,
        season_id=contest.season_id,
        slug=contest.slug,
        title=contest.title,
        contest_time=contest.contest_time,
        source_type=contest.source_type,
        scoring_mode=contest.extra.get("scoring_mode", "icpc"),
        weight=contest.weight,
        is_rated=contest.is_rated,
        participants_count=count,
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
        if any(not item.student_id for item in normalized):
            raise HTTPException(400, "编辑成绩需提供学号，姓名绑定请使用比赛名单")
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


def _raw_standings(contest: Contest) -> dict[str, CanonicalStandingItem]:
    rows = (contest.raw_import_json or {}).get("standings") or []
    items = [CanonicalStandingItem.model_validate(row) for row in rows]
    # Older imports stored the submitted payload before ranks were computed.
    if any(item.rank is None or not item.row_key for item in items):
        items = _normalize_for_contest(contest, items)
    return {item.row_key: item for item in items}


def _entry_item(entry: ContestEntry) -> CanonicalStandingItem:
    return CanonicalStandingItem(
        row_key=entry.extra.get("row_key") or f"sid:{entry.user.student_id}",
        student_id=entry.user.student_id, name=entry.user.display_name, rank=entry.rank,
        solved=entry.solved, penalty=entry.penalty, is_rated=entry.is_rated,
        score=entry.extra.get("score"), award=entry.extra.get("award"),
    )


def _roster_contest(db: Session, contest_id: int, *, lock: bool = False) -> Contest:
    query = select(Contest).where(Contest.id == contest_id).options(
        selectinload(Contest.entries).joinedload(ContestEntry.user)
    )
    contest = db.scalar(query.with_for_update() if lock else query)
    if contest is None:
        raise HTTPException(404, "比赛不存在")
    return contest


def _contest_matches(
    contest: Contest, index: _MemberIndex, *, include_legacy: bool = False,
) -> list[_RowMatch]:
    source = _raw_standings(contest)
    bindings = (contest.raw_import_json or {}).get("row_bindings", {})
    # A later rename or a second account with the same name must not move an existing result.
    existing = {
        entry.extra["row_key"]: entry.user.student_id
        for entry in contest.entries if entry.extra.get("row_key") in source
        and not source[entry.extra["row_key"]].student_id
    }
    matches = index.match(list(source.values()), bindings, existing=existing)
    if include_legacy:
        matched_ids = {m.user.id for m in matches if m.user}
        for entry in sorted(contest.entries, key=lambda e: (e.rank, e.id)):
            if entry.user_id not in matched_ids:
                item = _entry_item(entry)
                if item.row_key in source:
                    item.row_key = f"entry:{entry.id}"
                matches.append(_RowMatch(item, "matched_id", entry.user))
    return matches


def _replace_entries(db: Session, contest: Contest, entries: list[ContestEntry]) -> None:
    db.execute(delete(ContestEntry).where(ContestEntry.contest_id == contest.id))
    db.flush()
    db.add_all(entries)
    db.expire(contest, ["entries"])


@router.get("/contests/{contest_id}/roster", response_model=AdminContestRosterResponse)
def admin_contest_roster(contest_id: int, db: Session = Depends(get_db)) -> AdminContestRosterResponse:
    contest = _roster_contest(db, contest_id)
    matches = _contest_matches(contest, _MemberIndex(db), include_legacy=True)
    entries = {entry.user_id: entry for entry in contest.entries}
    rows = []
    for match in matches:
        item, user = match.item, match.user
        entry = entries.get(user.id) if user else None
        rows.append(AdminContestRosterRow(
            row_key=item.row_key, student_id=item.student_id, raw_name=item.name,
            bound_student_id=user.student_id if user else None,
            match_status=match.status, candidates=match.candidate_details(),
            matched_user=user is not None,
            matched_display_name=user.display_name if user else None,
            grade=user.grade if user else None, user_is_active=user.is_active if user else None,
            included=entry is not None, raw_rank=item.rank or 1, solved=item.solved,
            penalty=item.penalty, score=item.score, award=item.award,
            is_rated=entry.is_rated if entry else item.is_rated,
        ))
    return AdminContestRosterResponse(
        contest_id=contest.id, season_id=contest.season_id, title=contest.title,
        scoring_mode=contest.extra.get("scoring_mode", "icpc"), is_rated=contest.is_rated,
        has_raw_import=isinstance((contest.raw_import_json or {}).get("standings"), list), rows=rows,
    )


@router.put("/contests/{contest_id}/roster", response_model=ContestSummary)
def admin_update_contest_roster(
    contest_id: int, payload: AdminUpdateContestRosterRequest, db: Session = Depends(get_db),
) -> ContestSummary:
    contest = _roster_contest(db, contest_id, lock=True)
    index = _MemberIndex(db)
    matches = _contest_matches(contest, index, include_legacy=True)
    source = {m.item.row_key: m.item for m in matches}
    selected = []
    if payload.assignments is not None:
        users = _resolve_contest_users(db, [a.student_id for a in payload.assignments])
        raw = contest.raw_import_json or {}
        bindings = dict(raw.get("row_bindings", {}))
        for match in matches:
            # A unique candidate blocked by another row could otherwise reappear after exclusion.
            if match.user or len(match.candidates) == 1:
                bindings[match.item.row_key] = None
        for assignment in payload.assignments:
            if assignment.row_key not in source:
                raise HTTPException(400, "绑定的榜单行不存在")
            bindings[assignment.row_key] = assignment.student_id
            selected.append(source[assignment.row_key].model_copy(update={
                "student_id": assignment.student_id, "is_rated": assignment.is_rated,
            }))
        contest.raw_import_json = {
            **raw, "row_bindings": bindings,
            "standings": [item.model_dump(mode="json") for item in source.values()],
        }
    else:
        ids = payload.included_student_ids or []
        users = _resolve_contest_users(db, ids)
        by_sid = {m.user.student_id: m.bound_item() for m in matches if m.user}
        for sid in ids:
            if sid not in by_sid:
                raise HTTPException(400, f"学号 {sid} 不在本场比赛榜单中")
            item = by_sid[sid]
            selected.append(item.model_copy(update={
                "is_rated": payload.entry_rated_overrides.get(sid, item.is_rated),
            }))
    entries = _build_entries(contest, selected, users)
    _replace_entries(db, contest, entries)
    _mark_seasons_queued(db, {contest.season_id})
    db.commit()
    replay_manager.enqueue(contest.season_id)
    return _contest_summary(contest, len(entries))


@router.get("/seasons/{season_id}/pending-backfills", response_model=AdminSeasonBackfillsResponse)
def admin_pending_backfills(season_id: int, db: Session = Depends(get_db)) -> AdminSeasonBackfillsResponse:
    _resolve_target_season(db, season_id)
    contests = db.scalars(
        select(Contest).where(Contest.season_id == season_id)
        .order_by(Contest.contest_time, Contest.id)
        .options(selectinload(Contest.entries).joinedload(ContestEntry.user))
    )
    index = _MemberIndex(db)
    members: dict[str, AdminPendingBackfillMember] = {}
    counts: dict[int, int] = {}
    ambiguous: dict[int, int] = {}
    for contest in contests:
        included = {entry.user_id for entry in contest.entries}
        for match in _contest_matches(contest, index):
            item, user = match.item, match.user
            if match.status == "ambiguous_name":
                ambiguous[contest.id] = ambiguous.get(contest.id, 0) + 1
            if user is None or user.id in included:
                continue
            sid = user.student_id
            counts[contest.id] = counts.get(contest.id, 0) + 1
            if sid not in members:
                members[sid] = AdminPendingBackfillMember(
                    student_id=sid, display_name=user.display_name, grade=user.grade,
                    is_active=user.is_active, contests=[],
                )
            members[sid].contests.append(AdminPendingBackfillContestRef(
                contest_id=contest.id, slug=contest.slug, title=contest.title,
                contest_time=contest.contest_time, is_rated=contest.is_rated,
                scoring_mode=contest.extra.get("scoring_mode", "icpc"),
                solved=item.solved, penalty=item.penalty, score=item.score, award=item.award,
                entry_is_rated=item.is_rated,
            ))
    return AdminSeasonBackfillsResponse(
        contest_ambiguous_counts=ambiguous,
        season_id=season_id, contest_pending_counts=counts, members=[members[s] for s in sorted(members)],
    )


@router.post("/seasons/{season_id}/backfill-members", response_model=AdminSeasonBackfillResponse)
def admin_backfill_members(
    season_id: int, payload: AdminSeasonBackfillRequest, db: Session = Depends(get_db),
) -> AdminSeasonBackfillResponse:
    _resolve_target_season(db, season_id)
    requested = _resolve_contest_users(db, payload.student_ids)
    contests = db.scalars(
        select(Contest).where(Contest.season_id == season_id).order_by(Contest.id).with_for_update()
        .options(selectinload(Contest.entries).joinedload(ContestEntry.user))
    )
    index = _MemberIndex(db)
    updated = added = 0
    for contest in contests:
        included = {entry.user_id for entry in contest.entries}
        matches = _contest_matches(contest, index)
        items = [m.bound_item() for m in matches
                 if m.user and m.user.student_id in requested and m.user.id not in included]
        if not items:
            continue
        added += len(items)
        updated += 1
        raw = contest.raw_import_json
        bindings = dict(raw.get("row_bindings", {}))
        bindings.update({item.row_key: item.student_id for item in items})
        contest.raw_import_json = {**raw, "row_bindings": bindings}
        raw_by_user = {m.user.id: m.item for m in matches if m.user}
        users = requested.copy()
        for entry in contest.entries:
            item = _entry_item(entry)
            users[item.student_id] = entry.user
            # Restore explicit ranks compressed when unmatched rows were skipped.
            if entry.user_id in raw_by_user:
                original = raw_by_user[entry.user_id]
                item.rank, item.row_key = original.rank, original.row_key
            items.append(item)
        _replace_entries(db, contest, _build_entries(contest, items, users))
    if updated:
        _mark_seasons_queued(db, {season_id})
        db.commit()
        replay_manager.enqueue(season_id)
    return AdminSeasonBackfillResponse(
        season_id=season_id, updated_contests_count=updated,
        added_entries_count=added, replay_queued=bool(updated),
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
    logger.info("Contest deleted contest_id={contest_id} season_id={season_id}", contest_id=contest_id, season_id=season_id)
    if is_rated:
        replay_manager.enqueue(season_id)


# ============================================================
# 4. External OJ Batch Sync
# ============================================================


@router.post("/sync-external")
def admin_sync_external(
    include_history: bool = Query(default=True),
    only_active: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    logger.info("External sync requested include_history={} only_active={}", include_history, only_active)
    return sync_all_bound_users(db, include_history=include_history, only_active=only_active)


@router.post("/online-contests/sync")
def admin_sync_online_contests(db: Session = Depends(get_db)) -> dict[str, int]:
    logger.info("Online contest list sync requested")
    return sync_online_contest_list(db)


@router.patch("/online-contests/{contest_id}", response_model=AdminOnlineContestVisibilityOut)
def admin_update_online_contest(
    contest_id: int,
    payload: AdminOnlineContestUpdate,
    db: Session = Depends(get_db),
) -> AdminOnlineContestVisibilityOut:
    contest = db.get(ExternalContest, contest_id, with_for_update=True)
    if contest is None:
        raise HTTPException(status_code=404, detail="线上比赛不存在")
    for key, value in payload.model_dump(exclude_unset=True).items():
        if key != "is_hidden" or value is not None:
            setattr(contest, key, value)
    practice.recalculate_season_practice_ratings(db)
    db.commit()
    logger.info(
        "Online contest updated contest_id={contest_id} practice_enabled={enabled} practice_tier_override={tier}",
        contest_id=contest_id, enabled=contest.practice_enabled, tier=contest.practice_tier_override,
    )
    db.refresh(contest)
    return AdminOnlineContestVisibilityOut(
        id=contest.id,
        platform=contest.platform,
        external_id=contest.external_id,
        is_hidden=contest.is_hidden,
        practice_enabled=contest.practice_enabled,
        practice_tier_override=contest.practice_tier_override,
        practice_steps_override=contest.practice_steps_override,
    )


@router.put("/online-contests/settings", response_model=OnlineContestSettingsOut)
def admin_update_online_contest_settings(
    payload: AdminOnlineContestSettingsUpdate,
    db: Session = Depends(get_db),
) -> OnlineContestSettingsOut:
    key = "online_upcoming_days"
    setting = db.get(SystemSetting, key, with_for_update=True)
    value = {"days": payload.upcoming_days}
    if setting is None:
        db.add(SystemSetting(key=key, value_json=value))
    else:
        setting.value_json = value
    db.commit()
    return OnlineContestSettingsOut(upcoming_days=payload.upcoming_days)


@router.get("/online-contests/atcoder-session", response_model=AtCoderSessionStatusOut)
def admin_get_atcoder_session(db: Session = Depends(get_db)) -> AtCoderSessionStatusOut:
    return AtCoderSessionStatusOut(**get_atcoder_session_status(db))


@router.put("/online-contests/atcoder-session", response_model=AtCoderSessionStatusOut)
def admin_update_atcoder_session(
    payload: AdminAtCoderSessionUpdate,
    db: Session = Depends(get_db),
) -> AtCoderSessionStatusOut:
    normalized = normalize_revel_session(payload.revel_session)
    if not normalized:
        status = save_atcoder_session(db, None)
        logger.info("AtCoder REVEL_SESSION cleared from database")
        return AtCoderSessionStatusOut(**status)

    if not is_authenticated_revel_session(normalized):
        raise HTTPException(
            status_code=422,
            detail="REVEL_SESSION 格式无效或未包含登录态，请在登录 AtCoder 后从浏览器 Cookie 复制完整的 REVEL_SESSION 值",
        )

    verified = False
    if payload.verify:
        ok, renewed, err = verify_atcoder_session(normalized)
        if not ok:
            raise HTTPException(status_code=400, detail=err or "AtCoder REVEL_SESSION 校验失败")
        normalized = renewed
        verified = True

    status = save_atcoder_session(db, normalized, verified=verified)
    logger.info(
        "AtCoder REVEL_SESSION updated account_handle={handle} verified={verified}",
        handle=status.get("account_handle"),
        verified=verified,
    )
    return AtCoderSessionStatusOut(**status)


@router.get("/offline-contests", response_model=list[OfflineContestOut])
def admin_offline_contests(db: Session = Depends(get_db)):
    return db.scalars(select(UpcomingOfflineContest).order_by(
        UpcomingOfflineContest.start_time, UpcomingOfflineContest.id
    )).all()


@router.post("/offline-contests", status_code=201, response_model=OfflineContestOut)
def admin_create_offline_contest(payload: OfflineContestCreate, db: Session = Depends(get_db)):
    contest = UpcomingOfflineContest(**payload.model_dump())
    db.add(contest)
    db.commit()
    db.refresh(contest)
    return contest


def _offline_contest(db: Session, contest_id: int) -> UpcomingOfflineContest:
    contest = db.get(UpcomingOfflineContest, contest_id, with_for_update=True)
    if contest is None:
        raise HTTPException(status_code=404, detail="线下比赛不存在")
    return contest


@router.patch("/offline-contests/{contest_id}", response_model=OfflineContestOut)
def admin_update_offline_contest(contest_id: int, payload: OfflineContestUpdate, db: Session = Depends(get_db)):
    contest = _offline_contest(db, contest_id)
    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(contest, key, value)
    db.commit()
    db.refresh(contest)
    return contest


@router.delete("/offline-contests/{contest_id}", status_code=204)
def admin_delete_offline_contest(contest_id: int, db: Session = Depends(get_db)) -> None:
    db.delete(_offline_contest(db, contest_id))
    db.commit()
