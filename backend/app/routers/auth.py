"""Authentication router (Login only — NO public registration)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from loguru import logger
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.deps import get_current_user
from app.logging_config import set_request_actor_from_user
from app.login_limiter import clear_failures, lockout_remaining, record_failure
from app.models import User
from app.schemas import ChangePasswordRequest, LoginRequest, LoginResponse, UserSummary
from app.security import create_access_token, hash_password, verify_password

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _login_response(user: User) -> LoginResponse:
    token = create_access_token(
        user_id=user.id, username=user.username, role=user.role, student_id=user.student_id,
        display_name=user.display_name, token_version=user.token_version,
    )
    return LoginResponse(access_token=token, user=UserSummary.model_validate(user))


@router.post("/login", response_model=LoginResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> LoginResponse:
    username = payload.username.strip()
    remaining = lockout_remaining(username)
    if remaining:
        logger.warning("Login failed username={username!r} reason=locked", username=username)
        raise HTTPException(
            status_code=429, detail=f"登录失败次数过多，请在 {remaining} 秒后再试",
            headers={"Retry-After": str(remaining)},
        )
    user = db.execute(
        select(User).where(User.username == username).options(selectinload(User.external_ratings))
    ).scalar_one_or_none()
    if user is None or not verify_password(payload.password, user.password_hash):
        record_failure(username)
        if user is not None:
            set_request_actor_from_user(user)
        logger.warning("Login failed username={username!r} reason={reason}", username=username, reason="invalid_credentials")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="学号/账号或密码错误",
        )
    clear_failures(username)
    set_request_actor_from_user(user)
    logger.info("Login succeeded username={username!r}", username=username)
    return _login_response(user)


@router.get("/me", response_model=UserSummary)
def get_me(current_user: User = Depends(get_current_user)) -> UserSummary:
    return UserSummary.model_validate(current_user)


@router.post("/change-password", response_model=LoginResponse)
def change_password(
    payload: ChangePasswordRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LoginResponse:
    # Serialize concurrent password changes and resets before checking the old password.
    db.refresh(current_user, attribute_names=["password_hash", "token_version"], with_for_update=True)
    if not verify_password(payload.old_password, current_user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="当前密码不正确",
        )
    current_user.password_hash = hash_password(payload.new_password)
    current_user.token_version += 1
    db.commit()
    logger.info("Password changed")
    return _login_response(current_user)
