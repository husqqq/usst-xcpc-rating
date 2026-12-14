"""Avatar image validation and transactional PostgreSQL storage."""

from __future__ import annotations

from fastapi import HTTPException, UploadFile, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models import User, UserAvatar, utcnow

MAX_AVATAR_BYTES = 1024 * 1024  # 1 MiB cap after client resize (or small raw image)


def detect_image_content_type(data: bytes) -> str | None:
    """Strictly detect raster image type via magic bytes (rejects SVG/HTML/etc.)."""
    if len(data) < 12:
        return None
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    return None


async def read_validated_avatar(file: UploadFile) -> tuple[bytes, str]:
    """Read uploaded avatar stream with hard size cap and magic-byte verification."""
    chunk = await file.read(MAX_AVATAR_BYTES + 1)
    if not chunk:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="上传的图片为空")
    if len(chunk) > MAX_AVATAR_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="头像图片过大，请上传不超过 1 MB 的照片",
        )
    content_type = detect_image_content_type(chunk)
    if content_type is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="仅支持 JPG、PNG、WebP 或 GIF 格式的照片",
        )
    return chunk, content_type


def save_user_avatar(db: Session, user_id: int, data: bytes, content_type: str) -> User:
    user = db.scalar(
        select(User)
        .where(User.id == user_id)
        .options(selectinload(User.external_ratings))
        .with_for_update()
    )
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="用户不存在")

    existing = db.get(UserAvatar, user.id)
    if existing is None:
        db.add(UserAvatar(user_id=user.id, content_type=content_type, data=data, updated_at=utcnow()))
    else:
        existing.content_type = content_type
        existing.data = data
        existing.updated_at = utcnow()

    user.avatar_version = int(user.avatar_version or 0) + 1
    db.commit()
    db.refresh(user)
    return user


def delete_user_avatar(db: Session, user_id: int) -> User:
    user = db.scalar(
        select(User)
        .where(User.id == user_id)
        .options(selectinload(User.external_ratings))
        .with_for_update()
    )
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="用户不存在")

    existing = db.get(UserAvatar, user.id)
    if existing is not None:
        db.delete(existing)
    user.avatar_version = 0
    db.commit()
    db.refresh(user)
    return user
