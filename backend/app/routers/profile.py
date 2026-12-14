"""Authenticated member profile endpoints (multi-account Codeforces & AtCoder bind & refresh)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_current_user
from app.models import ExternalRating, User
from app.platforms.sync_service import (
    check_manual_sync_cooldown,
    sort_external_ratings,
    sync_user_platform_handles,
)
from app.schemas import BindHandlesRequest, ExternalRatingOut

router = APIRouter(prefix="/api/profile", tags=["profile"])


def _check_handle_conflicts(
    db: Session,
    current_user_id: int,
    platform: str,
    handles: list[str],
) -> None:
    if not handles:
        return
    label = "Codeforces" if platform == "codeforces" else "AtCoder"
    for h in handles:
        low = h.lower()
        conflict_ext = db.execute(
            select(ExternalRating.user_id).where(
                ExternalRating.platform == platform,
                func.lower(ExternalRating.handle) == low,
                ExternalRating.user_id != current_user_id,
            )
        ).scalar_one_or_none()
        if conflict_ext is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"{label} 账号 '{h}' 已被其他队员绑定",
            )
        col = User.cf_handle if platform == "codeforces" else User.atcoder_handle
        conflict_user = db.execute(
            select(User.id).where(
                col.ilike(h),
                User.id != current_user_id,
            )
        ).scalar_one_or_none()
        if conflict_user is not None:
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
    cf_handles = payload.resolved_cf_handles()
    ac_handles = payload.resolved_atcoder_handles()

    # Enforce global uniqueness across all members without leaking who owns the handle
    _check_handle_conflicts(db, current_user.id, "codeforces", cf_handles)
    _check_handle_conflicts(db, current_user.id, "atcoder", ac_handles)

    cf_rows, cf_missing = sync_user_platform_handles(
        db,
        current_user,
        "codeforces",
        cf_handles,
        include_history=True,
        verify_online=payload.verify_online,
    )
    if cf_missing is not None:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Codeforces 账号 '{cf_missing}' 不存在，请检查拼写",
        )

    ac_rows, ac_missing = sync_user_platform_handles(
        db,
        current_user,
        "atcoder",
        ac_handles,
        include_history=True,
        verify_online=payload.verify_online,
    )
    if ac_missing is not None:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"AtCoder 账号 '{ac_missing}' 不存在，请检查拼写",
        )

    db.commit()
    ordered = sort_external_ratings([*cf_rows, *ac_rows])
    return [ExternalRatingOut.model_validate(r) for r in ordered]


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

    cf_handles = current_user.cf_handles
    ac_handles = current_user.atcoder_handles

    out_rows: list[ExternalRating] = []
    if cf_handles:
        cf_rows, _ = sync_user_platform_handles(
            db,
            current_user,
            "codeforces",
            cf_handles,
            include_history=True,
            verify_online=True,
        )
        out_rows.extend(cf_rows)
    if ac_handles:
        ac_rows, _ = sync_user_platform_handles(
            db,
            current_user,
            "atcoder",
            ac_handles,
            include_history=True,
            verify_online=True,
        )
        out_rows.extend(ac_rows)

    db.commit()
    return [ExternalRatingOut.model_validate(r) for r in sort_external_ratings(out_rows)]
