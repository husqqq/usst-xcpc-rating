"""Service layer for syncing external OJ ratings/training stats and deduplicated multi-account aggregation."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session, selectinload

from app.config import get_settings
from app.models import ExternalRating, User
from app.platforms import PlatformRatingResult, get_platform_adapter
from app.schemas import DifficultyStatOut, HeatmapCellOut, TagStatOut, TrainingSummaryOut

CN_TZ = timezone(timedelta(hours=8))


def _difficulty_bucket(raw_diff: float | int) -> int:
    d = int(round(float(raw_diff)))
    if d < 800:
        return 800
    if d >= 2800:
        return 2800
    return (d // 200) * 200


def sort_external_ratings(rows: list[ExternalRating]) -> list[ExternalRating]:
    """Order external accounts deterministically: platform asc, primary first, highest rating, then id."""
    return sorted(
        rows,
        key=lambda e: (
            e.platform,
            not e.is_primary,
            -(e.current_rating if e.current_rating is not None else -1),
            e.id or 0,
        ),
    )


def pick_primary_external(rows: list[ExternalRating], platform: str) -> ExternalRating | None:
    """Return the primary (or highest-rated fallback) ExternalRating for a platform."""
    candidates = [e for e in rows if e.platform == platform]
    if not candidates:
        return None
    candidates.sort(
        key=lambda e: (
            not e.is_primary,
            -(e.current_rating if e.current_rating is not None else -1),
            e.id or 0,
        )
    )
    return candidates[0]


def _find_user_external_row(
    db: Session,
    user_id: int,
    platform: str,
    handles: list[str],
) -> ExternalRating | None:
    lowers = [h.strip().lower() for h in handles if h and h.strip()]
    if not lowers:
        return None
    return (
        db.execute(
            select(ExternalRating).where(
                ExternalRating.user_id == user_id,
                ExternalRating.platform == platform,
                func.lower(ExternalRating.handle).in_(lowers),
            )
        )
        .scalars()
        .first()
    )


def _upsert_external_rating(
    db: Session,
    user_id: int,
    result: PlatformRatingResult,
    *,
    is_primary: bool | None = None,
    match_handle: str | None = None,
) -> ExternalRating:
    now = datetime.now(timezone.utc)
    canonical = result.canonical_handle or result.handle
    record = _find_user_external_row(
        db,
        user_id,
        result.platform,
        [h for h in (canonical, result.handle, match_handle) if h],
    )
    if record is None:
        record = ExternalRating(
            user_id=user_id,
            platform=result.platform,
            handle=canonical,
            is_primary=bool(is_primary),
        )
        db.add(record)

    record.handle = canonical
    if is_primary is not None:
        record.is_primary = is_primary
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
    *,
    is_primary: bool | None = True,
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
    return _upsert_external_rating(
        db,
        user.id,
        res,
        is_primary=is_primary,
        match_handle=handle,
    )


def sync_user_platform_handles(
    db: Session,
    user: User,
    platform: str,
    handles: list[str],
    *,
    include_history: bool = True,
    verify_online: bool = True,
    adapter_override: Any | None = None,
) -> tuple[list[ExternalRating], str | None]:
    """Reconcile a user's full list of handles on one platform.

    Index 0 is marked primary. Returns (ordered_records, not_found_handle_or_none).
    """
    existing_rows = (
        db.execute(
            select(ExternalRating).where(
                ExternalRating.user_id == user.id,
                ExternalRating.platform == platform,
            )
        )
        .scalars()
        .all()
    )
    wanted_lowers = {h.lower() for h in handles}

    # Delete removed accounts first so handle changes / re-casings never collide.
    for row in existing_rows:
        if row.handle.lower() not in wanted_lowers:
            db.delete(row)
    db.flush()

    if not handles:
        if platform == "codeforces":
            user.cf_handle = None
        elif platform == "atcoder":
            user.atcoder_handle = None
        db.flush()
        return ([], None)

    adapter = adapter_override or (get_platform_adapter(platform) if verify_online else None)
    synced_rows: list[ExternalRating] = []

    for idx, handle in enumerate(handles):
        is_primary = idx == 0
        if verify_online and adapter is not None:
            res = adapter.fetch_one(handle, include_history=include_history)
            if res.status == "not_found":
                return ([], handle)
            rec = _upsert_external_rating(
                db,
                user.id,
                res,
                is_primary=is_primary,
                match_handle=handle,
            )
        else:
            rec = _find_user_external_row(db, user.id, platform, [handle])
            if rec is None:
                rec = ExternalRating(
                    user_id=user.id,
                    platform=platform,
                    handle=handle,
                    is_primary=is_primary,
                    sync_status="pending",
                )
                db.add(rec)
            else:
                rec.handle = handle
                rec.is_primary = is_primary
            db.flush()
        synced_rows.append(rec)

    primary_handle = synced_rows[0].handle if synced_rows else None
    if platform == "codeforces":
        user.cf_handle = primary_handle
    elif platform == "atcoder":
        user.atcoder_handle = primary_handle
    db.flush()
    return (synced_rows, None)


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
    """Combine Codeforces + AtCoder cached training stats across all bound accounts,
    deduplicating identical solved problems across multiple accounts on the same platform.
    """
    now_cn = datetime.now(CN_TZ)
    cut_7d = int((now_cn - timedelta(days=7)).timestamp())
    cut_30d = int((now_cn - timedelta(days=30)).timestamp())

    # Deduplicated problem map keyed by (platform, problem_key):
    # {"first_ac": int, "rating": int | None, "tags": set[str]}
    dedup_problems: dict[tuple[str, str], dict[str, Any]] = {}
    # Deduplicated same-day AC problem set keyed by date_str -> set[(platform, problem_key)]
    dedup_daily_ac_problems: dict[str, set[tuple[str, str]]] = {}

    # Backwards-compatible fallback accumulators for legacy stats_json without solved_problems
    legacy_cf_solved = 0
    legacy_atcoder_solved = 0
    legacy_solved_7d = 0
    legacy_solved_30d = 0
    legacy_daily_ac: dict[str, int] = {}
    legacy_tags: dict[str, int] = {}
    legacy_diffs: dict[int, int] = {}

    total_submissions = 0
    ac_submissions = 0
    daily_sub: dict[str, int] = {}
    daily_max_diff: dict[str, int] = {}

    for er in external_ratings:
        if er.platform not in ("codeforces", "atcoder"):
            continue
        stats = er.stats_json
        if not isinstance(stats, dict):
            continue

        total_submissions += int(stats.get("total_submissions") or 0)
        ac_submissions += int(stats.get("ac_submissions") or 0)

        for d, cnt in (stats.get("daily_sub") or {}).items():
            daily_sub[d] = daily_sub.get(d, 0) + int(cnt or 0)
        for d, diff in (stats.get("daily_max_diff") or {}).items():
            if isinstance(diff, (int, float)):
                iv = int(round(diff))
                prev_d = daily_max_diff.get(d)
                if prev_d is None or iv > prev_d:
                    daily_max_diff[d] = iv

        raw_daily_probs = stats.get("daily_ac_problems")
        if isinstance(raw_daily_probs, dict):
            for d, plist in raw_daily_probs.items():
                if not isinstance(plist, list):
                    continue
                bucket = dedup_daily_ac_problems.setdefault(d, set())
                for pkey in plist:
                    if isinstance(pkey, str) and pkey:
                        bucket.add((er.platform, pkey))
        else:
            for d, cnt in (stats.get("daily_ac") or {}).items():
                legacy_daily_ac[d] = legacy_daily_ac.get(d, 0) + int(cnt or 0)

        raw_solved = stats.get("solved_problems")
        if isinstance(raw_solved, dict):
            for pkey, meta in raw_solved.items():
                if not isinstance(pkey, str) or not pkey:
                    continue
                first_ac = 0
                prob_rating: int | None = None
                prob_tags: list[str] = []
                if isinstance(meta, list):
                    if len(meta) >= 1 and isinstance(meta[0], (int, float)):
                        first_ac = int(meta[0])
                    if len(meta) >= 2 and isinstance(meta[1], (int, float)):
                        prob_rating = int(round(float(meta[1])))
                    if len(meta) >= 3 and isinstance(meta[2], list):
                        prob_tags = [
                            str(t).strip()
                            for t in meta[2]
                            if isinstance(t, str) and t.strip() and not t.strip().startswith("*")
                        ]
                elif isinstance(meta, dict):
                    if isinstance(meta.get("first_ac"), (int, float)):
                        first_ac = int(meta["first_ac"])
                    if isinstance(meta.get("rating"), (int, float)):
                        prob_rating = int(round(float(meta["rating"])))
                    if isinstance(meta.get("tags"), list):
                        prob_tags = [
                            str(t).strip()
                            for t in meta["tags"]
                            if isinstance(t, str) and t.strip() and not t.strip().startswith("*")
                        ]

                key = (er.platform, pkey)
                existing = dedup_problems.get(key)
                if existing is None:
                    dedup_problems[key] = {
                        "first_ac": first_ac,
                        "rating": prob_rating,
                        "tags": set(prob_tags),
                    }
                else:
                    if first_ac > 0 and (existing["first_ac"] == 0 or first_ac < existing["first_ac"]):
                        existing["first_ac"] = first_ac
                    if prob_rating is not None and existing["rating"] is None:
                        existing["rating"] = prob_rating
                    existing["tags"].update(prob_tags)
        else:
            solved = int(stats.get("total_solved") or 0)
            if er.platform == "codeforces":
                legacy_cf_solved += solved
            elif er.platform == "atcoder":
                legacy_atcoder_solved += solved

            legacy_solved_7d += int(stats.get("solved_7d") or 0)
            legacy_solved_30d += int(stats.get("solved_30d") or 0)

            for tag, cnt in (stats.get("tags") or {}).items():
                if isinstance(tag, str) and tag and not tag.startswith("*"):
                    legacy_tags[tag] = legacy_tags.get(tag, 0) + int(cnt or 0)
            for b_str, cnt in (stats.get("difficulties") or {}).items():
                try:
                    b = int(b_str)
                except (TypeError, ValueError):
                    continue
                legacy_diffs[b] = legacy_diffs.get(b, 0) + int(cnt or 0)

    # Aggregate deduplicated problem metrics
    cf_solved = legacy_cf_solved
    atcoder_solved = legacy_atcoder_solved
    solved_7d = legacy_solved_7d
    solved_30d = legacy_solved_30d
    tags_merged: dict[str, int] = dict(legacy_tags)
    diffs_merged: dict[int, int] = dict(legacy_diffs)

    for (platform, _pkey), meta in dedup_problems.items():
        if platform == "codeforces":
            cf_solved += 1
        elif platform == "atcoder":
            atcoder_solved += 1

        first_ac = meta["first_ac"]
        if first_ac >= cut_7d:
            solved_7d += 1
        if first_ac >= cut_30d:
            solved_30d += 1

        for tag in meta["tags"]:
            tags_merged[tag] = tags_merged.get(tag, 0) + 1

        if meta["rating"] is not None:
            b = _difficulty_bucket(meta["rating"])
            diffs_merged[b] = diffs_merged.get(b, 0) + 1

    # Merge deduplicated daily_ac counts with any legacy fallback daily_ac counts
    daily_ac: dict[str, int] = dict(legacy_daily_ac)
    for d, pset in dedup_daily_ac_problems.items():
        daily_ac[d] = daily_ac.get(d, 0) + len(pset)

    # Build 365-day rolling calendar heatmap (Asia/Shanghai)
    today = now_cn.date()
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
    """Batch sync ALL bound Codeforces and AtCoder accounts across users."""
    stmt = (
        select(User)
        .where(User.role == "member")
        .options(selectinload(User.external_ratings))
    )
    if only_active:
        stmt = stmt.where(User.is_active.is_(True))
    users = db.execute(stmt).scalars().all()

    summary: dict[str, Any] = {
        "codeforces": {"total": 0, "ok": 0, "failed": 0},
        "atcoder": {"total": 0, "ok": 0, "failed": 0},
    }

    cf_pairs: list[tuple[User, str, bool]] = []
    ac_pairs: list[tuple[User, str, bool]] = []
    for u in users:
        cf_rows = [e for e in u.external_ratings if e.platform == "codeforces"]
        if cf_rows:
            for e in sort_external_ratings(cf_rows):
                cf_pairs.append((u, e.handle, e.is_primary))
        elif u.cf_handle:
            cf_pairs.append((u, u.cf_handle, True))

        ac_rows = [e for e in u.external_ratings if e.platform == "atcoder"]
        if ac_rows:
            for e in sort_external_ratings(ac_rows):
                ac_pairs.append((u, e.handle, e.is_primary))
        elif u.atcoder_handle:
            ac_pairs.append((u, u.atcoder_handle, True))

    if cf_pairs:
        cf_adapter = get_platform_adapter("codeforces")
        handle_map = {h: (u, is_p) for u, h, is_p in cf_pairs}
        cf_results = cf_adapter.fetch_many(list(handle_map.keys()), include_history=include_history)
        for handle, (u, is_p) in handle_map.items():
            summary["codeforces"]["total"] += 1
            res = cf_results.get(handle)
            if res is None:
                continue
            rec = _upsert_external_rating(db, u.id, res, is_primary=is_p, match_handle=handle)
            if is_p and res.status == "ok":
                u.cf_handle = rec.handle
            if res.status == "ok":
                summary["codeforces"]["ok"] += 1
            else:
                summary["codeforces"]["failed"] += 1

    if ac_pairs:
        ac_adapter = get_platform_adapter("atcoder")
        for u, handle, is_p in ac_pairs:
            summary["atcoder"]["total"] += 1
            res = ac_adapter.fetch_one(handle, include_history=include_history)
            rec = _upsert_external_rating(db, u.id, res, is_primary=is_p, match_handle=handle)
            if is_p and res.status == "ok":
                u.atcoder_handle = rec.handle
            if res.status == "ok":
                summary["atcoder"]["ok"] += 1
            else:
                summary["atcoder"]["failed"] += 1

    db.commit()
    return summary
