"""Service layer for syncing external OJ ratings with DB caching and cooldown protection."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import ExternalRating, User
from app.platforms import PlatformRatingResult, get_platform_adapter


def _upsert_external_rating(db: Session, user_id: int, result: PlatformRatingResult) -> ExternalRating:
    now = datetime.now(timezone.utc)
    record = db.get(ExternalRating, (user_id, result.platform))
    if record is None:
        record = ExternalRating(
            user_id=user_id,
            platform=result.platform,
            handle=result.canonical_handle or result.handle,
        )
        db.add(record)

    record.handle = result.canonical_handle or result.handle
    record.sync_status = result.status
    record.last_error = result.error
    record.synced_at = now

    if result.status == "ok":
        record.current_rating = result.current_rating
        record.max_rating = result.max_rating
        record.rank_title = result.rank_title
        if result.history is not None:
            record.history_json = result.history
    # On error/rate_limited: preserve previous cached ratings so the profile never blanks out
    db.flush()
    return record


def sync_user_platform(
    db: Session,
    user: User,
    platform: str,
    handle: str | None,
    include_history: bool = True,
    adapter_override: Any | None = None,
) -> ExternalRating | None:
    if not handle:
        db.execute(
            delete(ExternalRating).where(
                ExternalRating.user_id == user.id,
                ExternalRating.platform == platform,
            )
        )
        db.flush()
        return None

    adapter = adapter_override or get_platform_adapter(platform)
    res = adapter.fetch_one(handle, include_history=include_history)
    return _upsert_external_rating(db, user.id, res)


def check_manual_sync_cooldown(db: Session, user_id: int) -> int:
    """Return remaining cooldown seconds (0 if allowed)."""
    settings = get_settings()
    cooldown = settings.manual_sync_cooldown_seconds
    if cooldown <= 0:
        return 0
    rows = (
        db.execute(select(ExternalRating).where(ExternalRating.user_id == user_id))
        .scalars()
        .all()
    )
    now = datetime.now(timezone.utc)
    latest: datetime | None = None
    for row in rows:
        if row.synced_at and (latest is None or row.synced_at > latest):
            latest = row.synced_at
    if latest is None:
        return 0
    if latest.tzinfo is None:
        latest = latest.replace(tzinfo=timezone.utc)
    elapsed = (now - latest).total_seconds()
    remaining = int(cooldown - elapsed)
    return max(0, remaining)


def sync_all_bound_users(
    db: Session,
    include_history: bool = False,
    only_active: bool = True,
) -> dict[str, Any]:
    """Batch sync Codeforces and AtCoder ratings for bound users."""
    stmt = select(User).where(User.role == "member")
    if only_active:
        stmt = stmt.where(User.is_active.is_(True))
    users = db.execute(stmt).scalars().all()

    summary: dict[str, Any] = {
        "codeforces": {"total": 0, "ok": 0, "failed": 0},
        "atcoder": {"total": 0, "ok": 0, "failed": 0},
    }

    # 1. Codeforces (supports efficient batch query)
    cf_users = [u for u in users if u.cf_handle]
    if cf_users:
        cf_adapter = get_platform_adapter("codeforces")
        handle_to_user = {u.cf_handle: u for u in cf_users if u.cf_handle}
        cf_results = cf_adapter.fetch_many(list(handle_to_user.keys()), include_history=include_history)
        for handle, u in handle_to_user.items():
            summary["codeforces"]["total"] += 1
            res = cf_results.get(handle)
            if res is None:
                continue
            _upsert_external_rating(db, u.id, res)
            if res.status == "ok":
                summary["codeforces"]["ok"] += 1
            else:
                summary["codeforces"]["failed"] += 1

    # 2. AtCoder (polite serial sync)
    ac_users = [u for u in users if u.atcoder_handle]
    if ac_users:
        ac_adapter = get_platform_adapter("atcoder")
        for u in ac_users:
            if not u.atcoder_handle:
                continue
            summary["atcoder"]["total"] += 1
            res = ac_adapter.fetch_one(u.atcoder_handle, include_history=True)
            _upsert_external_rating(db, u.id, res)
            if res.status == "ok":
                summary["atcoder"]["ok"] += 1
            else:
                summary["atcoder"]["failed"] += 1

    db.commit()
    return summary
