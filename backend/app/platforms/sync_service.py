"""Service layer for syncing external OJ ratings/training stats and aggregating CF + AtCoder."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.models import ExternalRating, User
from app.platforms import PlatformRatingResult, get_platform_adapter
from app.schemas import DifficultyStatOut, HeatmapCellOut, TagStatOut, TrainingSummaryOut

CN_TZ = timezone(timedelta(hours=8))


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
        if result.stats is not None:
            record.stats_json = result.stats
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


def aggregate_training_summary(external_ratings: list[ExternalRating]) -> TrainingSummaryOut:
    """Combine Codeforces + AtCoder cached training stats into unified overview, heatmap, and tags."""
    cf_solved = 0
    atcoder_solved = 0
    solved_7d = 0
    solved_30d = 0
    total_submissions = 0
    ac_submissions = 0

    daily_ac: dict[str, int] = {}
    daily_sub: dict[str, int] = {}
    daily_max_diff: dict[str, int] = {}
    tags_merged: dict[str, int] = {}
    diffs_merged: dict[int, int] = {}

    for er in external_ratings:
        if er.platform not in ("codeforces", "atcoder"):
            continue
        stats = er.stats_json
        if not isinstance(stats, dict):
            continue

        solved = int(stats.get("total_solved") or 0)
        if er.platform == "codeforces":
            cf_solved += solved
        elif er.platform == "atcoder":
            atcoder_solved += solved

        solved_7d += int(stats.get("solved_7d") or 0)
        solved_30d += int(stats.get("solved_30d") or 0)
        total_submissions += int(stats.get("total_submissions") or 0)
        ac_submissions += int(stats.get("ac_submissions") or 0)

        for d, cnt in (stats.get("daily_ac") or {}).items():
            daily_ac[d] = daily_ac.get(d, 0) + int(cnt or 0)
        for d, cnt in (stats.get("daily_sub") or {}).items():
            daily_sub[d] = daily_sub.get(d, 0) + int(cnt or 0)
        for d, diff in (stats.get("daily_max_diff") or {}).items():
            if isinstance(diff, (int, float)):
                iv = int(round(diff))
                prev_d = daily_max_diff.get(d)
                if prev_d is None or iv > prev_d:
                    daily_max_diff[d] = iv
        for tag, cnt in (stats.get("tags") or {}).items():
            if isinstance(tag, str) and tag and not tag.startswith("*"):
                tags_merged[tag] = tags_merged.get(tag, 0) + int(cnt or 0)
        for b_str, cnt in (stats.get("difficulties") or {}).items():
            try:
                b = int(b_str)
            except (TypeError, ValueError):
                continue
            diffs_merged[b] = diffs_merged.get(b, 0) + int(cnt or 0)

    # Build 365-day rolling calendar heatmap (Asia/Shanghai)
    today = datetime.now(CN_TZ).date()
    start_day = today - timedelta(days=364)
    heatmap: list[HeatmapCellOut] = []
    active_days_365 = 0
    max_streak = 0
    running_streak = 0

    for offset in range(365):
        day = start_day + timedelta(days=offset)
        ds = day.isoformat()
        ac_cnt = daily_ac.get(ds, 0)
        sub_cnt = daily_sub.get(ds, 0)
        if ac_cnt > 0 or sub_cnt > 0:
            heatmap.append(
                HeatmapCellOut(
                    date=ds,
                    ac=ac_cnt,
                    submissions=sub_cnt,
                    max_diff=daily_max_diff.get(ds),
                )
            )
        if ac_cnt > 0:
            active_days_365 += 1
            running_streak += 1
            if running_streak > max_streak:
                max_streak = running_streak
        else:
            running_streak = 0

    # Current streak: allow today to be 0 if yesterday had AC
    current_streak = 0
    check_day = today
    if daily_ac.get(check_day.isoformat(), 0) == 0:
        check_day = today - timedelta(days=1)
    while daily_ac.get(check_day.isoformat(), 0) > 0:
        current_streak += 1
        check_day -= timedelta(days=1)

    tags_list = [
        TagStatOut(tag=tag, count=cnt)
        for tag, cnt in sorted(tags_merged.items(), key=lambda kv: (-kv[1], kv[0]))
    ]

    bucket_order = [800, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2400, 2600, 2800]
    diffs_list = [
        DifficultyStatOut(
            bucket=b,
            label="2800+" if b >= 2800 else ("≤999" if b == 800 else f"{b}"),
            count=diffs_merged.get(b, 0),
        )
        for b in bucket_order
        if diffs_merged.get(b, 0) > 0
    ]

    return TrainingSummaryOut(
        total_solved=cf_solved + atcoder_solved,
        cf_solved=cf_solved,
        atcoder_solved=atcoder_solved,
        solved_7d=solved_7d,
        solved_30d=solved_30d,
        total_submissions=total_submissions,
        ac_submissions=ac_submissions,
        active_days_365=active_days_365,
        current_streak=current_streak,
        max_streak=max_streak,
        heatmap=heatmap,
        tags=tags_list,
        difficulties=diffs_list,
    )


def sync_all_bound_users(
    db: Session,
    include_history: bool = True,
    only_active: bool = True,
) -> dict[str, Any]:
    """Batch sync Codeforces and AtCoder ratings + training stats for bound users."""
    stmt = select(User).where(User.role == "member")
    if only_active:
        stmt = stmt.where(User.is_active.is_(True))
    users = db.execute(stmt).scalars().all()

    summary: dict[str, Any] = {
        "codeforces": {"total": 0, "ok": 0, "failed": 0},
        "atcoder": {"total": 0, "ok": 0, "failed": 0},
    }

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

    ac_users = [u for u in users if u.atcoder_handle]
    if ac_users:
        ac_adapter = get_platform_adapter("atcoder")
        for u in ac_users:
            if not u.atcoder_handle:
                continue
            summary["atcoder"]["total"] += 1
            res = ac_adapter.fetch_one(u.atcoder_handle, include_history=include_history)
            _upsert_external_rating(db, u.id, res)
            if res.status == "ok":
                summary["atcoder"]["ok"] += 1
            else:
                summary["atcoder"]["failed"] += 1

    db.commit()
    return summary
