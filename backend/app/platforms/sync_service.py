"""Service layer for syncing external OJ ratings/training stats and deduplicated multi-account aggregation."""

from __future__ import annotations

import logging

import httpx
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.problem_service import sync_user_problem_solves
from app.practice_rating_service import current_season, practice_summary, recalculate_season_practice_ratings
from app.platforms.nowcoder import NowCoderAdapter, fetch_nowcoder_problem_meta
from app.config import get_settings
from app.models import (
    ExternalContest,
    ExternalRating,
    Problem,
    ProblemSheet,
    ProblemSheetItem,
    User,
    UserProblemSolve,
)
from app.platforms.atcoder_session import load_atcoder_session
from app.platforms.online_contests_service import SOURCE_ERRORS, _client
from app.platforms.online_standings import _atcoder_direct_submissions
from app.platforms import PlatformRatingResult, get_platform_adapter
from app.schemas import DifficultyStatOut, HeatmapCellOut, TagStatOut, TrainingSummaryOut

logger = logging.getLogger(__name__)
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


PRIMARY_HANDLES = {
    "codeforces": User.cf_handle,
    "atcoder": User.atcoder_handle,
    "hydro": User.hydro_handle,
    "nowcoder": User.nowcoder_handle,
}


class HandleConflict(Exception):
    pass


def handle_taken(db: Session, user_id: int, platform: str, handle: str, record_id: int | None = None) -> bool:
    col = PRIMARY_HANDLES[platform]
    other = ExternalRating.id != record_id if record_id is not None else ExternalRating.user_id != user_id
    external = select(ExternalRating.id).where(
        ExternalRating.platform == platform, other, func.lower(ExternalRating.handle) == handle.lower()
    )
    legacy = select(User.id).where(User.id != user_id, func.lower(col) == handle.lower())
    return bool(db.scalar(select(external.exists() | legacy.exists())))


@contextmanager
def _adapter(platform: str, override: Any = None):
    adapter = override if override is not None else get_platform_adapter(platform)
    try:
        yield adapter
    finally:
        if override is None and hasattr(adapter, "close"):
            adapter.close()


def merge_atcoder_stats(previous, incoming):
    """Keep both account formats consistent, including legacy compact-only solves."""
    items, difficulty = {}, {}
    for stats in (previous, incoming):
        entries = list(stats.get("solved_items") or [])
        for key, data in (stats.get("solved_problems") or {}).items():
            if isinstance(data, dict):
                data = [data.get("first_ac"), data.get("rating")]
            if data:
                entries.append(dict(problem_key=key, first_ac_at=data[0]))
                if len(data) > 1 and data[1] is not None:
                    difficulty[key.lower()] = data[1]
        for item in entries:
            key = item["problem_key"].lower()
            stamp = item.get("first_ac_at")
            if not stamp:
                continue
            old = items.setdefault(key, {})
            earliest = min(old.get("first_ac_at", stamp), stamp)
            old.update({k: v for k, v in item.items() if v is not None and v != ""})
            old.update(problem_key=key, first_ac_at=earliest)
    compact = {k: [i["first_ac_at"], difficulty.get(k)] for k, i in items.items()}
    # Keep the heatmap in sync even when the public feed omits recent days.
    cutoff = (datetime.now(CN_TZ) - timedelta(days=375)).date().isoformat()
    daily = {}
    for stats in (previous, incoming):
        for day, keys in (stats.get("daily_ac_problems") or {}).items():
            if day >= cutoff:
                daily.setdefault(day, set()).update(keys)
    for key, (stamp, _) in compact.items():
        day = datetime.fromtimestamp(stamp, CN_TZ).date().isoformat()
        if day >= cutoff:
            daily.setdefault(day, set()).add(key)
    return {**previous, **incoming, "solved_items": list(items.values()),
            "daily_ac_problems": {d: sorted(keys) for d, keys in daily.items()},
            "daily_ac": {d: len(keys) for d, keys in daily.items()},
            "solved_problems": compact, "total_solved": len(items)}


class AtCoderSessionUnavailable(Exception):
    pass


def sync_atcoder_direct_contests(db, user_id, handles, contest_ids, *, client=None, strict=False,
                                 recalculate=True) -> list[dict]:
    session = load_atcoder_session(db)
    if not session.active:
        if strict:
            raise AtCoderSessionUnavailable()
        return []
    cids = list(dict.fromkeys(c.strip().lower() for c in contest_ids if c and c.strip()))
    fetched = {}
    # _client shares the host throttle with standings and leaves injected clients unpaced.
    with _client(client) as http:
        for handle in dict.fromkeys(handles):
            items = []
            for cid in cids:
                try:
                    rows = _atcoder_direct_submissions(http, handle, cid, session, status="AC")
                except SOURCE_ERRORS:
                    if strict:
                        raise
                    logger.warning("AtCoder AC fetch failed for contest %s", cid)
                    continue
                if rows is None:
                    if strict:
                        raise AtCoderSessionUnavailable()
                    break
                for row in rows:
                    if row["result"] != "AC":
                        continue
                    key = row["problem_id"].lower()
                    score = row.get("point")
                    items.append(dict(problem_key=key, first_ac_at=row["epoch_second"],
                                      contest_external_id=cid, title=row.get("title"),
                                      official_score=round(score) if isinstance(score, (int, float)) else None,
                                      url=f"https://atcoder.jp/contests/{cid}/tasks/{key}"))
            if items:
                fetched[handle.lower()] = items
    if not fetched:
        return []
    # Recheck bindings after HTTP and merge against the latest committed stats.
    db.scalar(select(User.id).where(User.id == user_id).with_for_update())
    verified = []
    for account in db.scalars(select(ExternalRating).where(
            ExternalRating.user_id == user_id, ExternalRating.platform == "atcoder",
            func.lower(ExternalRating.handle).in_(fetched)
    ).with_for_update().execution_options(populate_existing=True)):
        items = fetched[account.handle.lower()]
        account.stats_json = merge_atcoder_stats(account.stats_json or {}, {"solved_items": items})
        verified.extend(items)
    sync_user_problem_solves(db, user_id, "atcoder")
    if recalculate:
        recalculate_season_practice_ratings(db)
    return merge_atcoder_stats({}, {"solved_items": verified})["solved_items"]


def _sheet_contest_ids(db):
    return db.scalars(select(Problem.contest_external_id).join(ProblemSheetItem)
                      .where(Problem.platform == "atcoder", Problem.contest_external_id.is_not(None),
                             Problem.contest_external_id != "").distinct()).all()


def _sync_sheet_contests(db, uid, handles, cids=None):
    if cids is None:
        cids = _sheet_contest_ids(db)
    if cids and load_atcoder_session(db).active:
        try:
            sync_atcoder_direct_contests(db, uid, handles, cids, recalculate=False)
        except SOURCE_ERRORS:
            logger.warning("AtCoder sheet sync unavailable for user %s", uid)


def _apply_result(record: ExternalRating, result: PlatformRatingResult) -> None:
    record.sync_status = result.status
    record.last_error = result.error
    record.synced_at = datetime.now(timezone.utc)

    if result.status == "ok":
        record.current_rating = result.current_rating
        record.max_rating = result.max_rating
        record.rank_title = result.rank_title
        if result.history is not None:
            record.history_json = result.history
        if result.stats is not None:
            if result.platform == "atcoder":
                record.stats_json = merge_atcoder_stats(record.stats_json or {}, result.stats)
            elif result.platform == "nowcoder":
                previous = record.stats_json or {}
                for field in ("daily_sub", "daily_ac"):
                    if field in result.stats:
                        result.stats[field] = {**previous.get(field, {}), **result.stats[field]}
                if "daily_ac" in result.stats:
                    result.stats["ac_submissions"] = sum(result.stats["daily_ac"].values())
                if "solved_items" in result.stats:
                    items = {}
                    for item in previous.get("solved_items", []) + result.stats["solved_items"]:
                        key = item["problem_key"]
                        if key not in items or item["first_ac_at"] < items[key]["first_ac_at"]:
                            items[key] = item
                    result.stats["solved_items"] = list(items.values())
                record.stats_json = {**(record.stats_json or {}), **result.stats}
            else:
                record.stats_json = result.stats


def _update_existing_external_rating(
    db: Session, record_id: int, user_id: int, result: PlatformRatingResult
) -> ExternalRating | None:
    # Use the same lock order as binding. The snapshot may be stale after HTTP.
    user = db.get(User, user_id, with_for_update=True, populate_existing=True)
    if user is None:
        return None
    record = db.scalar(
        select(ExternalRating)
        .where(ExternalRating.id == record_id, ExternalRating.user_id == user_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if record is None or record.platform != result.platform:
        return None
    _apply_result(record, result)
    if result.status == "ok":
        canonical = result.canonical_handle or result.handle
        if canonical != record.handle and not handle_taken(db, user_id, record.platform, canonical, record_id):
            record.handle = canonical
        if record.is_primary:
            setattr(user, PRIMARY_HANDLES[record.platform].key, record.handle)
    db.flush()
    sync_user_problem_solves(db, user_id, record.platform)
    return record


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
    _apply_result(record, result)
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
        setattr(user, PRIMARY_HANDLES[platform].key, None)
        sync_user_problem_solves(db, user.id, platform, bound_only=True)
        recalculate_season_practice_ratings(db)
        return None

    with _adapter(platform, adapter_override) as adapter:
        res = adapter.fetch_one(handle, include_history=include_history)
    record = _upsert_external_rating(
        db,
        user.id,
        res,
        is_primary=is_primary,
        match_handle=handle,
    )
    sync_user_problem_solves(db, user.id, platform)
    recalculate_season_practice_ratings(db)
    return record


def resolve_handles(
    platform: str, handles: list[str], include_history: bool = True, adapter_override: Any = None,
) -> tuple[list[PlatformRatingResult], str | None]:
    resolved = []
    if handles:
        with _adapter(platform, adapter_override) as adapter:
            for handle in handles:
                result = adapter.fetch_one(handle, include_history=include_history)
                if result.status == "not_found":
                    return [], handle
                # Keep one result per input until cached and fetched handles are merged.
                resolved.append(result)
    return resolved, None


def sync_user_platform_handles(
    db: Session,
    user: User,
    platform: str,
    handles: list[str],
    *,
    include_history: bool = True,
    verify_online: bool = True,
    resolved: dict[str, PlatformRatingResult] | None = None,
    adapter_override: Any | None = None,
) -> tuple[list[ExternalRating], str | None]:
    """Reconcile a full list, optionally using results fetched before taking the user lock."""
    results = {}
    if verify_online:
        if resolved is None:
            fetched, missing = resolve_handles(platform, handles, include_history, adapter_override)
            if missing:
                return [], missing
            resolved = dict(zip(handles, fetched, strict=True))
        ordered = {}
        for handle in handles:
            result = resolved.get(handle)
            if result:
                handle = result.canonical_handle or result.handle
                results.setdefault(handle.lower(), result)
            ordered.setdefault(handle.lower(), handle)
        handles = list(ordered.values())

    for handle in handles:
        if handle_taken(db, user.id, platform, handle):
            raise HandleConflict(handle)

    existing = db.scalars(
        select(ExternalRating)
        .where(ExternalRating.user_id == user.id, ExternalRating.platform == platform)
        .with_for_update()
        .execution_options(populate_existing=True)
    ).all()
    wanted = {h.lower() for h in handles}
    by_handle = {row.handle.lower(): row for row in existing}
    for row in existing:
        if row.handle.lower() not in wanted:
            db.delete(row)
        else:
            row.is_primary = False
    db.flush()

    synced_rows = []
    for idx, handle in enumerate(handles):
        rec = by_handle.get(handle.lower())
        result = results.get(handle.lower())
        if rec is None:
            if verify_online and result is None:
                # A concurrent edit removed the binding after the pre-fetch snapshot.
                raise HandleConflict(handle)
            rec = ExternalRating(user_id=user.id, platform=platform, sync_status="pending")
            db.add(rec)
        if not verify_online or result:
            rec.handle = handle
        rec.is_primary = idx == 0
        if result:
            _apply_result(rec, result)
        synced_rows.append(rec)

    primary_handle = synced_rows[0].handle if synced_rows else None
    setattr(user, PRIMARY_HANDLES[platform].key, primary_handle)
    db.flush()
    sync_user_problem_solves(db, user.id, platform, bound_only=True)
    if platform == "atcoder":
        new_handles = [h for h in handles if h.lower() not in by_handle]
        if new_handles:
            _sync_sheet_contests(db, user.id, new_handles)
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
    """Combine cached training stats across all bound accounts,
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
    solved_by_platform = dict.fromkeys(PRIMARY_HANDLES, 0)
    legacy_solved_7d = 0
    legacy_solved_30d = 0
    legacy_daily_ac: dict[str, int] = {}
    legacy_tags: dict[str, int] = {}
    legacy_diffs: dict[int, int] = {}

    total_submissions = 0
    ac_submissions = 0
    daily_sub: dict[str, int] = {}
    daily_max_diff: dict[str, int] = {}

    def merge_order(row: ExternalRating):
        synced = row.synced_at
        if synced and synced.tzinfo is None:
            synced = synced.replace(tzinfo=timezone.utc)
        return (-synced.timestamp() if synced else float("inf"), not row.is_primary, row.id or 0)

    for er in sorted(external_ratings, key=merge_order):
        if er.platform not in PRIMARY_HANDLES:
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
            solved_by_platform[er.platform] += solved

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
    solved_7d = legacy_solved_7d
    solved_30d = legacy_solved_30d
    tags_merged: dict[str, int] = dict(legacy_tags)
    diffs_merged: dict[int, int] = dict(legacy_diffs)

    for (platform, _pkey), meta in dedup_problems.items():
        solved_by_platform[platform] += 1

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
        total_solved=sum(solved_by_platform.values()),
        cf_solved=solved_by_platform["codeforces"],
        atcoder_solved=solved_by_platform["atcoder"],
        hydro_solved=solved_by_platform["hydro"],
        nowcoder_solved=solved_by_platform["nowcoder"],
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


def enrich_nowcoder(db, result):
    items = (result.stats or {}).get("solved_items") or []
    if not items:
        return
    cached = set(db.scalars(select(Problem.problem_key).where(
        Problem.platform == "nowcoder", Problem.problem_key.in_([i["problem_key"] for i in items]),
        Problem.meta_synced_at.is_not(None))))
    # Release the read transaction before paced page requests.
    db.commit()
    for item in items:
        key = item["problem_key"]
        if key in cached or item.get("official_difficulty") is not None:
            continue
        try:
            meta = fetch_nowcoder_problem_meta(key)
        except httpx.HTTPError:
            break
        if meta:
            item.update({k: v for k, v in meta.items() if v})


def refresh_accounts(
    db: Session, accounts: list[tuple[int, int, str, str]], include_history: bool, *, batch: bool,
) -> dict[str, Any]:
    """Fetch outside transactions and isolate each account's write failure."""
    summary = {}
    for platform in PRIMARY_HANDLES:
        rows = [row for row in accounts if row[2] == platform]
        counts = summary[platform] = {"total": len(rows), "ok": 0, "failed": 0}
        if not rows:
            continue
        cursors = {}
        if platform == "nowcoder" and include_history:
            cursors = dict(db.execute(select(
                ExternalRating.id, ExternalRating.stats_json["latest_submission"].as_integer()
            ).where(ExternalRating.id.in_([r[0] for r in rows]))).all())
            db.commit()
        with _adapter(platform) as adapter:
            results = None
            if batch and platform == "codeforces":
                results = adapter.fetch_many([r[3] for r in rows], include_history=include_history)
            for record_id, user_id, _, handle in rows:
                result = (
                    results.get(handle) if results is not None
                    else adapter.fetch_one(handle, stop_before_epoch=cursors[record_id])
                    if cursors.get(record_id) and isinstance(adapter, NowCoderAdapter)
                    else adapter.fetch_one(handle, include_history=include_history)
                )
                if result is None:
                    counts["failed"] += 1
                    continue
                try:
                    if platform == "nowcoder":
                        enrich_nowcoder(db, result)
                    record = _update_existing_external_rating(db, record_id, user_id, result)
                    db.commit()
                except SQLAlchemyError:
                    db.rollback()
                    logger.exception("Failed to sync external account %s", record_id)
                    counts["failed"] += 1
                    continue
                counts["ok" if record is not None and result.status == "ok" else "failed"] += 1
        if platform == "atcoder":
            grouped = {}
            for _, uid, _, handle in rows:
                grouped.setdefault(uid, []).append(handle)
            cids = _sheet_contest_ids(db)
            db.commit()
            if cids:
                for uid, handles in grouped.items():
                    try:
                        _sync_sheet_contests(db, uid, handles, cids)
                        db.commit()
                    except SQLAlchemyError:
                        db.rollback()
                        logger.exception("AtCoder sheet sync failed for user %s", uid)
    summary["practice_recalculated_users"] = recalculate_season_practice_ratings(db)
    db.commit()
    return summary


def sync_all_bound_users(
    db: Session,
    include_history: bool = True,
    only_active: bool = False,
) -> dict[str, Any]:
    filters = [User.role == "member"]
    if only_active:
        filters.append(User.is_active.is_(True))

    for platform, col in PRIMARY_HANDLES.items():
        bound = select(ExternalRating.id).where(
            ExternalRating.user_id == User.id, ExternalRating.platform == platform
        ).exists()
        legacy = db.scalars(
            select(User.id).where(*filters, col.is_not(None), ~bound).order_by(User.id)
        ).all()
        for user_id in legacy:
            try:
                # Recheck after acquiring the same user lock as bind/unbind.
                handle = db.scalar(select(col).where(User.id == user_id, *filters).with_for_update())
                already_bound = db.scalar(select(bound).select_from(User).where(User.id == user_id))
                if handle and handle.strip() and not already_bound:
                    db.add(ExternalRating(
                        user_id=user_id, platform=platform, handle=handle,
                        is_primary=True, sync_status="pending",
                    ))
                db.commit()
            except SQLAlchemyError:
                db.rollback()
                logger.exception("Legacy account backfill failed for user %s", user_id)

    rows = db.execute(
        select(ExternalRating.id, ExternalRating.user_id, ExternalRating.platform, ExternalRating.handle)
        .join(User).where(*filters).order_by(ExternalRating.id)
    )
    accounts = [tuple(row) for row in rows]
    db.commit()
    return refresh_accounts(db, accounts, include_history, batch=True)


def merge_cf_solved_items(previous: dict[str, Any] | None, new_items: list[dict[str, Any]]) -> dict[str, Any]:
    """Non-destructively merge recent CF/Gym AC items into cached stats_json."""
    stats: dict[str, Any] = dict(previous or {})
    merged: dict[str, dict[str, Any]] = {}
    for item in stats.get("solved_items") or []:
        key = str(item.get("problem_key") or "").strip().upper()
        if key:
            merged[key] = dict(item, problem_key=key)
    for key, val in (stats.get("solved_problems") or {}).items():
        ukey = str(key).strip().upper()
        if ukey in merged:
            continue
        if isinstance(val, list) and val:
            merged[ukey] = dict(
                problem_key=ukey,
                first_ac_at=val[0],
                official_difficulty=val[1] if len(val) > 1 else None,
                tags=val[2] if len(val) > 2 else [],
            )
    for item in new_items:
        key = str(item.get("problem_key") or "").strip().upper()
        if not key:
            continue
        ts = int(item.get("first_ac_at") or 0)
        cur = merged.get(key)
        if cur is None:
            merged[key] = dict(item, problem_key=key)
        else:
            prev_ts = int(cur.get("first_ac_at") or 0)
            if ts > 0 and (prev_ts <= 0 or ts < prev_ts):
                cur["first_ac_at"] = ts
            for f in ("title", "url", "contest_external_id", "official_difficulty", "tags"):
                if item.get(f) not in (None, "", []):
                    cur[f] = item[f]

    daily_ac_probs: dict[str, set[str]] = {
        d: set(ps) for d, ps in (stats.get("daily_ac_problems") or {}).items()
    }
    daily_max_diff: dict[str, int] = dict(stats.get("daily_max_diff") or {})
    now_cn = datetime.now(CN_TZ)
    cutoff_375 = int((now_cn - timedelta(days=375)).timestamp())
    for item in new_items:
        ts = int(item.get("first_ac_at") or 0)
        key = str(item.get("problem_key") or "").strip().upper()
        if ts >= cutoff_375 and key:
            day = datetime.fromtimestamp(ts, tz=CN_TZ).strftime("%Y-%m-%d")
            daily_ac_probs.setdefault(day, set()).add(key)
            diff = item.get("official_difficulty")
            if isinstance(diff, int) and diff > daily_max_diff.get(day, 0):
                daily_max_diff[day] = diff

    solved_problems = dict(stats.get("solved_problems") or {})
    for key, item in merged.items():
        solved_problems[key] = [
            item.get("first_ac_at") or 0,
            item.get("official_difficulty"),
            item.get("tags") or [],
        ]
    stats["solved_items"] = list(merged.values())
    stats["solved_problems"] = solved_problems
    stats["total_solved"] = len(solved_problems)
    stats["daily_ac_problems"] = {d: sorted(ps) for d, ps in daily_ac_probs.items()}
    stats["daily_ac"] = {d: len(ps) for d, ps in daily_ac_probs.items()}
    stats["daily_max_diff"] = daily_max_diff
    return stats


def sync_user_quick_solves(
    db: Session,
    user_id: int,
    *,
    mode: str,
    sheet_slug: str | None = None,
) -> dict[str, Any]:
    """Fast targeted solve sync for a single user ('today' or 'sheets')."""
    accounts = list(
        db.scalars(
            select(ExternalRating)
            .where(ExternalRating.user_id == user_id)
            .order_by(ExternalRating.platform, ExternalRating.is_primary.desc(), ExternalRating.id)
        )
    )
    by_platform: dict[str, list[tuple[int, str, dict[str, Any] | None]]] = {}
    for acc in accounts:
        by_platform.setdefault(acc.platform, []).append((acc.id, acc.handle, acc.stats_json))

    before_solves = set(
        db.execute(
            select(UserProblemSolve.platform, UserProblemSolve.problem_key)
            .where(UserProblemSolve.user_id == user_id)
        ).all()
    )

    now_cn = datetime.now(CN_TZ)
    today_start = now_cn.replace(hour=0, minute=0, second=0, microsecond=0)
    today_cutoff = int((today_start - timedelta(hours=6)).timestamp())

    target_platforms: set[str]
    target_atc_cids: list[str] = []

    if mode == "sheets":
        sheet_stmt = (
            select(Problem.platform, Problem.contest_external_id)
            .join(ProblemSheetItem, ProblemSheetItem.problem_id == Problem.id)
            .join(ProblemSheet, ProblemSheet.id == ProblemSheetItem.sheet_id)
        )
        if sheet_slug:
            sheet_stmt = sheet_stmt.where(ProblemSheet.slug == sheet_slug)
        else:
            sheet_stmt = sheet_stmt.where(ProblemSheet.is_published.is_(True))
        rows = db.execute(sheet_stmt).all()
        target_platforms = {p for p, _ in rows}
        target_atc_cids = list(
            dict.fromkeys(
                cid.lower() for p, cid in rows if p == "atcoder" and cid and not cid.lower().startswith("ahc")
            )
        )
    else:
        target_platforms = set(by_platform.keys())
        if "atcoder" in by_platform:
            recent_since = datetime.now(timezone.utc) - timedelta(days=7)
            cids = db.scalars(
                select(ExternalContest.external_id)
                .where(
                    ExternalContest.platform == "atcoder",
                    ExternalContest.phase == "FINISHED",
                    ExternalContest.is_hidden.is_(False),
                    ExternalContest.start_time >= recent_since,
                )
                .order_by(ExternalContest.start_time.desc())
                .limit(6)
            ).all()
            target_atc_cids = list(dict.fromkeys(c.lower() for c in cids if c and not c.lower().startswith("ahc")))

    db.commit()

    synced_platforms: list[str] = []
    warnings: list[str] = []

    # 1. USSTOJ (Hydro) — local MongoDB read (~20ms)
    if "hydro" in target_platforms and by_platform.get("hydro"):
        hydro_rows = [(rid, user_id, "hydro", handle) for rid, handle, _ in by_platform["hydro"]]
        res = refresh_accounts(db, hydro_rows, include_history=True, batch=False)
        if res.get("hydro", {}).get("ok", 0) > 0:
            synced_platforms.append("hydro")
        else:
            warnings.append("USSTOJ 同步暂不可用")

    # 2. Codeforces — single user.status request (100 for today, 500 for sheets)
    if "codeforces" in target_platforms and by_platform.get("codeforces"):
        cf_ok = False
        cf_count = 100 if mode == "today" else 500
        cf_since = today_cutoff if mode == "today" else None
        with _adapter("codeforces") as cf_adapter:
            for rid, handle, _ in by_platform["codeforces"]:
                try:
                    items = cf_adapter.fetch_recent_ac_items(handle, count=cf_count, since_epoch=cf_since)
                    rec = db.get(ExternalRating, rid)
                    if rec is not None:
                        rec.stats_json = merge_cf_solved_items(rec.stats_json, items)
                        rec.sync_status = "ok"
                        rec.last_error = None
                        rec.synced_at = datetime.now(timezone.utc)
                        sync_user_problem_solves(db, user_id, "codeforces")
                        db.commit()
                        cf_ok = True
                except Exception as exc:
                    db.rollback()
                    logger.warning("Quick CF sync failed handle=%s err=%s", handle, exc)
        if cf_ok:
            synced_platforms.append("codeforces")
        else:
            warnings.append("Codeforces 拉取失败，请稍后重试")

    # 3. NowCoder — incremental from today_cutoff or last cursor
    if "nowcoder" in target_platforms and by_platform.get("nowcoder"):
        nc_ok = False
        with _adapter("nowcoder") as nc_adapter:
            for rid, handle, prev_stats in by_platform["nowcoder"]:
                try:
                    cursor = (
                        today_cutoff
                        if mode == "today"
                        else (prev_stats or {}).get("latest_submission") or today_cutoff
                    )
                    result = nc_adapter.fetch_one(handle, include_history=True, stop_before_epoch=cursor)
                    if result.status == "ok":
                        enrich_nowcoder(db, result)
                        _update_existing_external_rating(db, rid, user_id, result)
                        db.commit()
                        nc_ok = True
                except Exception as exc:
                    db.rollback()
                    logger.warning("Quick NowCoder sync failed handle=%s err=%s", handle, exc)
        if nc_ok:
            synced_platforms.append("nowcoder")
        else:
            warnings.append("牛客拉取失败，请稍后重试")

    # 4. AtCoder — direct official REVEL_SESSION AC fetch for target contests
    if "atcoder" in target_platforms and by_platform.get("atcoder"):
        if target_atc_cids:
            atc_handles = [handle for _, handle, _ in by_platform["atcoder"]]
            try:
                sync_atcoder_direct_contests(db, user_id, atc_handles, target_atc_cids, strict=False)
                db.commit()
                synced_platforms.append("atcoder")
            except Exception as exc:
                db.rollback()
                logger.warning("Quick AtCoder sync failed user=%s err=%s", user_id, exc)
                warnings.append("AtCoder 直连失败，请稍后重试")
        else:
            synced_platforms.append("atcoder")

    recalculate_season_practice_ratings(db)
    season = current_season(db)
    summary = practice_summary(db, season, user_id) if season else {}
    after_solves = set(
        db.execute(
            select(UserProblemSolve.platform, UserProblemSolve.problem_key)
            .where(UserProblemSolve.user_id == user_id)
        ).all()
    )
    db.commit()
    return dict(
        mode=mode,
        sheet_slug=sheet_slug,
        synced_platforms=synced_platforms,
        new_solves_count=len(after_solves - before_solves),
        practice_rating_after=summary.get("total_points", 0.0),
        today_points=summary.get("today_points", 0.0),
        warnings=warnings,
    )
