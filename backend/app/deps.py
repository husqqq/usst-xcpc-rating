"""FastAPI dependencies for authentication and sole-admin authorization."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
import logging
from typing import Annotated, Literal

import jwt
from fastapi import BackgroundTasks, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import or_, select, text, update
from sqlalchemy.orm import Session, selectinload

from app.database import SessionLocal, get_db
from app.logging_config import set_request_actor_from_user
from app.models import BlogApiToken, User, utcnow
from app.security import PAT_PREFIX, decode_access_token, hash_pat, verify_pat_hash

bearer_scheme = HTTPBearer(auto_error=False)


BlogDbSession = Annotated[Session, Depends(get_db, scope="function")]
_TOUCH_WINDOW = timedelta(minutes=5)
logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class AuthPrincipal:
    user: User
    auth_type: Literal["jwt", "pat"]
    pat_id: int | None = None
    scopes: frozenset[str] = frozenset()


def has_admin_privileges(principal: AuthPrincipal | None) -> bool:
    return principal is not None and principal.auth_type == "jwt" and principal.user.role == "admin"


def _verify_pat(db: Session, raw: str) -> tuple[BlogApiToken, User]:
    match = db.execute(
        select(BlogApiToken, User).join(User, BlogApiToken.user_id == User.id)
        .where(BlogApiToken.token_hash == hash_pat(raw))
    ).one_or_none()
    if match is None:
        raise HTTPException(401, "Invalid or expired token")
    row, user = match
    if (not verify_pat_hash(raw, row.token_hash) or row.revoked_at is not None
            or (row.expires_at is not None and row.expires_at <= utcnow())
            or row.token_version != user.token_version):
        raise HTTPException(401, "Invalid or expired token")
    set_request_actor_from_user(user)
    return row, user


def reject_pat(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> None:
    if credentials and credentials.credentials.startswith(PAT_PREFIX):
        _verify_pat(db, credentials.credentials)
        raise HTTPException(403, "API 密钥仅支持普通用户向博客园接口，无权访问管理、删除或账号安全接口")


def _touch_pat_last_used(pat_id: int, now: datetime) -> None:
    try:
        with SessionLocal() as touch_db:
            touch_db.execute(text("SET LOCAL lock_timeout = '200ms'"))
            touch_db.execute(text("SET LOCAL statement_timeout = '500ms'"))
            touch_db.execute(
                update(BlogApiToken)
                .where(
                    BlogApiToken.id == pat_id,
                    BlogApiToken.revoked_at.is_(None),
                    or_(BlogApiToken.last_used_at.is_(None), BlogApiToken.last_used_at < now - _TOUCH_WINDOW),
                )
                .values(last_used_at=now)
            )
            touch_db.commit()
    except Exception:
        logger.warning("Failed to record usage of blog token %s", pat_id, exc_info=True)


def _valid_version(payload: dict, user: User) -> bool:
    version = payload.get("tv", 0)
    return type(version) is int and version == user.token_version


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    reject_pat(credentials, db)
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
        )
    try:
        payload = decode_access_token(credentials.credentials)
        user_id = int(payload["sub"])
    except (jwt.PyJWTError, KeyError, TypeError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired token",
        ) from exc

    user = db.execute(
        select(User).where(User.id == user_id).options(selectinload(User.external_ratings))
    ).scalar_one_or_none()
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User no longer exists",
        )
    if not _valid_version(payload, user):
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    set_request_actor_from_user(user)
    return user


def get_optional_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User | None:
    if credentials is None or not credentials.credentials:
        return None
    try:
        payload = decode_access_token(credentials.credentials)
        user_id = int(payload["sub"])
    except (jwt.PyJWTError, KeyError, TypeError, ValueError):
        return None
    user = db.execute(select(User).where(User.id == user_id)).scalar_one_or_none()
    if user is None or not _valid_version(payload, user):
        return None
    set_request_actor_from_user(user)
    return user


def require_admin(current_user: User = Depends(get_current_user)) -> User:
    if current_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator privileges required",
        )
    return current_user


def _blog_actor(required_scope: str, *, optional: bool):
    def resolve(
        db: BlogDbSession,
        background_tasks: BackgroundTasks,
        credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    ) -> AuthPrincipal | None:
        if credentials and credentials.credentials.startswith(PAT_PREFIX):
            row, user = _verify_pat(db, credentials.credentials)
            scopes = frozenset(row.scopes_json)
            if required_scope not in scopes:
                raise HTTPException(403, f"Missing scope: {required_scope}")
            now = utcnow()
            if row.last_used_at is None or row.last_used_at < now - _TOUCH_WINDOW:
                background_tasks.add_task(_touch_pat_last_used, row.id, now)
            return AuthPrincipal(user, "pat", row.id, scopes)

        resolve_user = get_optional_current_user if optional else get_current_user
        user = resolve_user(credentials, db)
        return AuthPrincipal(user, "jwt") if user is not None else None

    return resolve


def require_blog_actor(required_scope: str):
    return _blog_actor(required_scope, optional=False)


def optional_blog_actor(required_scope: str = "blog:read"):
    return _blog_actor(required_scope, optional=True)
