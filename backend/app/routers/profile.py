"""Authenticated member profile endpoints (bind Codeforces & AtCoder, refresh ratings)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_current_user
from app.models import ExternalRating, User
from app.platforms.sync_service import check_manual_sync_cooldown, sync_user_platform
from app.schemas import BindHandlesRequest, ExternalRatingOut

router = APIRouter(prefix="/api/profile", tags=["profile"])


@router.put("/handles", response_model=list[ExternalRatingOut])
def bind_external_handles(
    payload: BindHandlesRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ExternalRatingOut]:
    # Enforce global uniqueness without leaking who owns the handle
    if payload.cf_handle:
        conflict = db.execute(
            select(User.id).where(
                User.cf_handle.ilike(payload.cf_handle),
                User.id != current_user.id,
            )
        ).scalar_one_or_none()
        if conflict is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="该 Codeforces 账号已被其他队员绑定",
            )

    if payload.atcoder_handle:
        conflict = db.execute(
            select(User.id).where(
                User.atcoder_handle.ilike(payload.atcoder_handle),
                User.id != current_user.id,
            )
        ).scalar_one_or_none()
        if conflict is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="该 AtCoder 账号已被其他队员绑定",
            )

    results: list[ExternalRatingOut] = []

    # Codeforces bind / unbind
    if payload.cf_handle is None:
        current_user.cf_handle = None
        sync_user_platform(db, current_user, "codeforces", None)
    else:
        if payload.verify_online:
            er = sync_user_platform(db, current_user, "codeforces", payload.cf_handle, include_history=True)
            if er is not None and er.sync_status == "not_found":
                db.rollback()
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Codeforces 账号 '{payload.cf_handle}' 不存在，请检查拼写",
                )
            current_user.cf_handle = er.handle if er is not None else payload.cf_handle
            if er is not None:
                results.append(ExternalRatingOut.model_validate(er))
        else:
            current_user.cf_handle = payload.cf_handle

    # AtCoder bind / unbind
    if payload.atcoder_handle is None:
        current_user.atcoder_handle = None
        sync_user_platform(db, current_user, "atcoder", None)
    else:
        if payload.verify_online:
            er = sync_user_platform(db, current_user, "atcoder", payload.atcoder_handle, include_history=True)
            if er is not None and er.sync_status == "not_found":
                db.rollback()
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"AtCoder 账号 '{payload.atcoder_handle}' 不存在，请检查拼写",
                )
            current_user.atcoder_handle = er.handle if er is not None else payload.atcoder_handle
            if er is not None:
                results.append(ExternalRatingOut.model_validate(er))
        else:
            current_user.atcoder_handle = payload.atcoder_handle

    db.commit()
    if not results:
        rows = (
            db.execute(
                select(ExternalRating)
                .where(ExternalRating.user_id == current_user.id)
                .order_by(ExternalRating.platform.asc())
            )
            .scalars()
            .all()
        )
        results = [ExternalRatingOut.model_validate(r) for r in rows]
    return results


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

    out: list[ExternalRatingOut] = []
    if current_user.cf_handle:
        er = sync_user_platform(db, current_user, "codeforces", current_user.cf_handle, include_history=True)
        if er is not None:
            out.append(ExternalRatingOut.model_validate(er))
    if current_user.atcoder_handle:
        er = sync_user_platform(db, current_user, "atcoder", current_user.atcoder_handle, include_history=True)
        if er is not None:
            out.append(ExternalRatingOut.model_validate(er))

    db.commit()
    return out
