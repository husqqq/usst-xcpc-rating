"""Authenticated member profile endpoints (multi-account external OJ bind & refresh)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.avatar_service import delete_user_avatar, read_validated_avatar, save_user_avatar
from app.database import get_db
from app.deps import get_current_user
from app.models import ExternalRating, User
from app.platforms.sync_service import (
    HandleConflict,
    check_manual_sync_cooldown,
    handle_taken,
    refresh_accounts,
    resolve_handles,
    sort_external_ratings,
    sync_user_platform_handles,
)
from app.schemas import BindHandlesRequest, ExternalRatingOut, UserSummary

PLATFORM_LABELS = {"codeforces": "Codeforces", "atcoder": "AtCoder", "nowcoder": "牛客"}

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
        "nowcoder": payload.resolved_nowcoder_handles(),
    }
    for platform, handles in requested.items():
        _check_handle_conflicts(db, user_id, platform, handles)

    resolved = {}
    if payload.verify_online:
        db.commit()
        for platform, handles in requested.items():
            resolved[platform], missing = resolve_handles(platform, handles)
            if missing is not None:
                label = PLATFORM_LABELS[platform]
                raise HTTPException(status_code=400, detail=f"{label} 账号 '{missing}' 不存在，请检查拼写")

    rows = []
    try:
        user = db.scalar(
            select(User).where(User.id == user_id).with_for_update()
            .execution_options(populate_existing=True)
        )
        if user is None:
            raise HTTPException(status_code=404, detail="用户不存在")
        for platform, handles in requested.items():
            synced, _ = sync_user_platform_handles(
                db, user, platform, handles, verify_online=payload.verify_online,
                resolved=resolved.get(platform),
            )
            rows.extend(synced)
        db.commit()
    except (IntegrityError, HandleConflict) as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="该平台账号已被其他队员绑定或发生并发冲突，请重试") from exc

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
