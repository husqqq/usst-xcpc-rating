"""Authenticated member profile endpoints (multi-account external OJ bind & refresh)."""

from __future__ import annotations

import re
from threading import Lock
from time import monotonic

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from loguru import logger
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.avatar_service import delete_user_avatar, read_validated_avatar, save_user_avatar
from app.database import get_db
from app.deps import get_current_user
from app.config import get_settings
from app.models import ExternalRating, Problem, User, UserProblemSolve
from app.platforms.online_contests_service import SOURCE_ERRORS
from app.practice_rating_service import practice_summary
from app.schemas import AtCoderVerifyRequest, AtCoderVerifyResponse, QuickSyncRequest, QuickSyncResponse
from app.platforms.user_practice_backfill import handle_snapshot, handles_committed, practice_backfill_manager
from app.practice_rating_service import current_season, recalculate_season_practice_ratings
from app.schemas import PracticeSyncJobOut, PracticeSyncTriggerRequest
from app.platforms.sync_service import (
    AtCoderSessionUnavailable,
    sync_atcoder_direct_contests,
    sync_user_quick_solves,
    HandleConflict,
    check_manual_sync_cooldown,
    handle_taken,
    enrich_nowcoder,
    refresh_accounts,
    resolve_handles,
    sort_external_ratings,
    sync_user_platform_handles,
)
from app.schemas import BindHandlesRequest, ExternalRatingOut, UserSummary

PLATFORM_LABELS = {"hydro": "USSTOJ", "codeforces": "Codeforces", "atcoder": "AtCoder", "nowcoder": "牛客"}

router = APIRouter(prefix="/api/profile", tags=["profile"])


def _check_handle_conflicts(
    db: Session,
    current_user_id: int,
    platform: str,
    handles: list[str],
) -> None:
    if not handles:
        return
    label = PLATFORM_LABELS[platform]
    for h in handles:
        if handle_taken(db, current_user_id, platform, h):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"{label} 账号 '{h}' 已被其他队员绑定",
            )


@router.put("/handles", response_model=list[ExternalRatingOut])
def bind_external_handles(
    payload: BindHandlesRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ExternalRatingOut]:
    user_id = current_user.id
    requested = {
        "codeforces": payload.resolved_cf_handles(),
        "atcoder": payload.resolved_atcoder_handles(),
        "hydro": payload.resolved_hydro_handles(),
        "nowcoder": payload.resolved_nowcoder_handles(),
    }
    for platform, handles in requested.items():
        _check_handle_conflicts(db, user_id, platform, handles)

    resolved = {}
    if payload.verify_online:
        bound = handle_snapshot(db, user_id)
        db.commit()
        for platform, handles in requested.items():
            new_handles = [h for h in handles if h.lower() not in bound[platform]]
            if not new_handles:
                resolved[platform] = {}
                continue
            logger.info("Handle verification requested platform={} count={}", platform, len(new_handles))
            results, missing = resolve_handles(platform, new_handles)
            if missing is not None:
                label = PLATFORM_LABELS[platform]
                raise HTTPException(status_code=400, detail=f"{label} 账号 '{missing}' 不存在，请检查拼写")

            if platform == "nowcoder":
                for result in results:
                    enrich_nowcoder(db, result)
            resolved[platform] = dict(zip(new_handles, results, strict=True))

    rows = []
    try:
        user = db.scalar(
            select(User).where(User.id == user_id).with_for_update()
            .execution_options(populate_existing=True)
        )
        if user is None:
            raise HTTPException(status_code=404, detail="用户不存在")
        before = handle_snapshot(db, user.id)
        for platform, handles in requested.items():
            synced, _ = sync_user_platform_handles(
                db, user, platform, handles, verify_online=payload.verify_online,
                resolved=resolved.get(platform),
            )
            rows.extend(synced)
        after = handle_snapshot(db, user.id)
        recalculate_season_practice_ratings(db)
        db.commit()
    except (IntegrityError, HandleConflict) as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="该平台账号已被其他队员绑定或发生并发冲突，请重试") from exc

    logger.info("External handles saved verify_online={} count={}", payload.verify_online, len(rows))
    handles_committed(db, user, before, after, "bind")

    return [ExternalRatingOut.model_validate(r) for r in sort_external_ratings(rows)]


@router.post("/refresh-external", response_model=list[ExternalRatingOut])
def refresh_my_external_ratings(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ExternalRatingOut]:
    remaining = check_manual_sync_cooldown(db, current_user.id)
    if remaining > 0:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"刷新过于频繁，请在 {remaining} 秒后再试",
        )

    user_id = current_user.id
    query = select(ExternalRating).where(ExternalRating.user_id == user_id).execution_options(
        populate_existing=True
    )
    rows = sort_external_ratings(list(db.scalars(query)))
    accounts = [(r.id, user_id, r.platform, r.handle) for r in rows]
    db.commit()
    logger.info("External rating refresh requested accounts={}", len(accounts))
    refresh_accounts(db, accounts, include_history=True, batch=False)
    return [ExternalRatingOut.model_validate(r) for r in sort_external_ratings(list(db.scalars(query)))]


@router.post("/avatar", response_model=UserSummary)
async def upload_my_avatar(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserSummary:
    data, content_type = await read_validated_avatar(file)
    user = save_user_avatar(db, current_user.id, data, content_type)
    return UserSummary.model_validate(user)


@router.delete("/avatar", response_model=UserSummary)
def remove_my_avatar(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserSummary:
    user = delete_user_avatar(db, current_user.id)
    return UserSummary.model_validate(user)


@router.get("/practice-sync", response_model=PracticeSyncJobOut)
def practice_sync_status(current_user: User = Depends(get_current_user)):
    return practice_backfill_manager.get_status(current_user.id)


@router.post("/practice-sync", response_model=PracticeSyncJobOut)
def trigger_practice_sync(
    payload: PracticeSyncTriggerRequest | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if current_user.role != "member":
        raise HTTPException(status_code=403, detail="仅队员可同步练习积分")
    season = current_season(db)
    if not season or season.is_frozen:
        raise HTTPException(status_code=400, detail="当前无可同步的赛季或赛季已冻结")
    handles = handle_snapshot(db, current_user.id)
    requested = payload.platforms if payload else None
    targets = [p for p in handles if handles[p] and (requested is None or p in requested)]
    if not targets:
        raise HTTPException(status_code=400, detail="请先绑定至少一个外部竞赛账号")
    job, remaining = practice_backfill_manager.request_manual(current_user.id, targets)
    if remaining:
        raise HTTPException(status_code=429, detail=f"同步过于频繁，请在 {remaining} 秒后再试")
    logger.info("Practice sync requested platforms={}", targets)
    return job


_verify_lock = Lock()
_verify_times: dict[int, float] = {}


def _atcoder_contests(text):
    contests = {}
    for token in re.split(r"[\s,，]+", text.strip().lower()):
        url = re.fullmatch(r"https?://atcoder\.jp/contests/([a-z0-9][a-z0-9_-]*)"
                           r"(?:/tasks/[a-z0-9_-]+)?/?(?:[?#].*)?", token)
        if url:
            cid = url[1]
        elif re.fullmatch(r"[a-z0-9][a-z0-9-]*(?:_[a-z0-9_-]+)?", token):
            cid = token.rsplit("_", 1)[0].replace("_", "-")
            if "_" not in token and not any(c.isdigit() for c in cid) and cid not in {
                "dp", "practice", "abs", "math-and-algorithm", "tessoku-book"
            }:
                continue
        else:
            continue
        contests[cid] = None
    return list(contests)


@router.post("/atcoder-verify", response_model=AtCoderVerifyResponse)
def verify_atcoder(payload: AtCoderVerifyRequest, current_user: User = Depends(get_current_user),
                   db: Session = Depends(get_db)):
    if current_user.role != "member":
        raise HTTPException(403, "仅队员可校验 AtCoder 补题")
    cids = _atcoder_contests(payload.text)
    if not cids:
        raise HTTPException(400, "请输入有效的 AtCoder 题号、比赛号或链接")
    if len(cids) > 10:
        raise HTTPException(400, "单次最多校验 10 场 AtCoder 比赛")
    uid = current_user.id
    handles = db.scalars(select(ExternalRating.handle).where(
        ExternalRating.user_id == uid, ExternalRating.platform == "atcoder")).all()
    if not handles:
        raise HTTPException(400, "请先绑定 AtCoder 账号")
    cooldown = min(15, get_settings().manual_sync_cooldown_seconds)
    if cooldown > 0:
        with _verify_lock:
            now = monotonic()
            if now < _verify_times.get(uid, 0):
                raise HTTPException(429, "校验过于频繁，请稍后再试")
            _verify_times[uid] = now + cooldown
    try:
        matched = sync_atcoder_direct_contests(db, uid, handles, cids, strict=True)
    except AtCoderSessionUnavailable:
        raise HTTPException(503, "管理员尚未配置有效的 AtCoder 登录态，暂无法直连校验") from None
    except SOURCE_ERRORS:
        raise HTTPException(502, "AtCoder 直连失败，请检查比赛号或稍后重试") from None

    season = current_season(db)
    summary = practice_summary(db, season, uid) if season else {}
    points = {e["problem_key"]: e["raw_points"] for e in summary.get("contributions", [])
              if e.get("source") == "problem" and e.get("platform") == "atcoder"}
    query = select(Problem, UserProblemSolve.first_ac_at).join(UserProblemSolve, (
        (Problem.platform == UserProblemSolve.platform) & (Problem.problem_key == UserProblemSolve.problem_key)
    )).where(UserProblemSolve.user_id == uid, Problem.platform == "atcoder",
             Problem.problem_key.in_([item["problem_key"] for item in matched])).order_by(Problem.problem_key)
    problems = [dict(problem_key=p.problem_key, title=p.title or p.problem_key, url=p.url,
                     official_score=p.official_score, first_ac_at=stamp, effective_points=points.get(p.problem_key, 0))
                for p, stamp in db.execute(query)]
    db.commit()
    return dict(checked_contests=cids, verified_problems=problems, matched_count=len(problems),
                practice_rating_after=summary.get("total_points", 0))


_quick_lock = Lock()
_quick_times: dict[tuple[int, str], float] = {}


def _run_quick_sync(
    current_user: User, db: Session, mode: str, sheet_slug: str | None = None
) -> dict:
    if current_user.role != "member":
        raise HTTPException(status_code=403, detail="仅队员可同步过题")
    season = current_season(db)
    if not season or season.is_frozen:
        raise HTTPException(status_code=400, detail="当前无可同步的赛季或赛季已冻结")
    handles = handle_snapshot(db, current_user.id)
    if not any(handles.values()):
        raise HTTPException(status_code=400, detail="请先绑定至少一个外部竞赛账号")
    cooldown = min(10, get_settings().manual_sync_cooldown_seconds)
    if cooldown > 0:
        key = (current_user.id, mode)
        with _quick_lock:
            now = monotonic()
            if now < _quick_times.get(key, 0):
                raise HTTPException(status_code=429, detail="同步过于频繁，请稍后再试")
            _quick_times[key] = now + cooldown
    logger.info("Quick solve sync requested mode={} sheet_slug={}", mode, sheet_slug)
    return sync_user_quick_solves(db, current_user.id, mode=mode, sheet_slug=sheet_slug)


@router.post("/sync-today", response_model=QuickSyncResponse)
def sync_my_today_solves(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return _run_quick_sync(current_user, db, "today")


@router.post("/sync-sheets", response_model=QuickSyncResponse)
def sync_my_sheet_solves(
    payload: QuickSyncRequest | None = None,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    return _run_quick_sync(current_user, db, "sheets", sheet_slug=payload.sheet_slug if payload else None)
