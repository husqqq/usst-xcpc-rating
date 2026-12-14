"""Full-season non-incremental Event Replay service.

Replays all rated contests in a season chronologically from raw ContestEntry records,
rewriting rating_history and season_ratings atomically inside the caller's DB transaction.
"""

from __future__ import annotations

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session, selectinload

from app.models import Contest, RatingHistory, Season, SeasonRating
from app.season_snapshot_service import refresh_frozen_season_ratings
from app.rating import ContestReplayInput, ContestStandingInput, get_rating_algorithm

# Dedicated PostgreSQL advisory lock namespace for per-season replay serialization.
_REPLAY_ADVISORY_LOCK_NS = 78291


def recalculate_season(
    db: Session, season_id: int, expected_version: int | None = None
) -> int | None:
    """Recompute all RatingHistory and SeasonRating rows for a season from scratch.

    Computes Elo-MMR without holding a row lock on `seasons` (so concurrent admin
    contest edits never block), then serializes the brief atomic write via a
    transaction-scoped PostgreSQL advisory lock.

    Returns the history count, or None if a newer request invalidated the snapshot.
    Note: Caller controls transaction commit/rollback (flush is performed here).
    """
    season = db.get(Season, season_id)
    if season is None:
        raise ValueError(f"Season {season_id} not found")

    if expected_version is None:
        expected_version = season.replay_requested_version

    contests = (
        db.execute(
            select(Contest)
            .where(Contest.season_id == season_id, Contest.is_rated.is_(True))
            .options(selectinload(Contest.entries))
            .order_by(Contest.contest_time.asc(), Contest.id.asc())
        )
        .scalars()
        .all()
    )

    replay_inputs: list[ContestReplayInput] = []
    for contest in contests:
        rated_entries = [e for e in contest.entries if e.is_rated]
        if len(rated_entries) < 2:
            continue
        replay_inputs.append(
            ContestReplayInput(
                contest_id=contest.id,
                timestamp_seconds=int(contest.contest_time.timestamp()),
                weight=contest.weight,
                scoring_mode=str((contest.extra or {}).get("scoring_mode") or "icpc"),
                standings=[
                    ContestStandingInput(user_id=e.user_id, rank=e.rank)
                    for e in rated_entries
                ],
            )
        )

    algorithm = get_rating_algorithm(
        name=season.algorithm,
        initial_rating=season.initial_rating,
        config=season.algorithm_config or {},
    )
    changes = algorithm.replay_season(replay_inputs)

    season_summary: dict[int, dict[str, int]] = {}
    history_rows: list[RatingHistory] = []

    for ch in changes:
        history_rows.append(
            RatingHistory(
                season_id=season_id,
                contest_id=ch.contest_id,
                user_id=ch.user_id,
                rank=ch.rank,
                old_rating=ch.old_rating,
                new_rating=ch.new_rating,
                delta=ch.delta,
                perf_rating=ch.perf_rating,
                mu_after=ch.mu_after,
                sig_after=ch.sig_after,
            )
        )
        agg = season_summary.get(ch.user_id)
        if agg is None:
            season_summary[ch.user_id] = {
                "current_rating": ch.new_rating,
                "max_rating": max(season.initial_rating, ch.new_rating),
                "contests_count": 1,
                "last_contest_id": ch.contest_id,
            }
        else:
            agg["current_rating"] = ch.new_rating
            agg["max_rating"] = max(agg["max_rating"], ch.new_rating)
            agg["contests_count"] += 1
            agg["last_contest_id"] = ch.contest_id

    rating_rows = [
        SeasonRating(
            season_id=season_id,
            user_id=uid,
            current_rating=agg["current_rating"],
            max_rating=agg["max_rating"],
            contests_count=agg["contests_count"],
            last_contest_id=agg["last_contest_id"],
        )
        for uid, agg in season_summary.items()
    ]
    db.execute(select(func.pg_advisory_xact_lock(_REPLAY_ADVISORY_LOCK_NS, season_id)))
    # Take the FK locks in contest-before-season order, like admin edits/deletes.
    # A concurrent delete can finish before we check the version without a deadlock.
    db.scalars(
        select(Contest.id)
        .where(Contest.season_id == season_id, Contest.is_rated)
        .order_by(Contest.id)
        .with_for_update(read=True, key_share=True)
    ).all()
    season = db.get(Season, season_id, with_for_update=True, populate_existing=True)
    if season is None or season.replay_requested_version != expected_version:
        return None

    db.execute(delete(RatingHistory).where(RatingHistory.season_id == season_id))
    db.execute(delete(SeasonRating).where(SeasonRating.season_id == season_id))
    db.add_all(history_rows)
    db.add_all(rating_rows)

    db.flush()
    refresh_frozen_season_ratings(db, season_id)
    return len(history_rows)
