"""Build live standings and preserve archived rosters across rating replays."""

from sqlalchemy import and_, delete, insert, select, update
from sqlalchemy.orm import Session, load_only, selectinload

from app.models import (
    ExternalRating, RatingHistory, Season, SeasonLeaderboardSnapshot, SeasonRating, User, utcnow,
)
from app.platforms.sync_service import pick_primary_external


def _ratings(db: Session, season: Season) -> dict[int, tuple[SeasonRating, int | None]]:
    # Read each rating and its last delta in the same database snapshot.
    ratings = db.execute(
        select(SeasonRating, RatingHistory.delta)
        .outerjoin(
            RatingHistory,
            and_(
                RatingHistory.season_id == SeasonRating.season_id,
                RatingHistory.contest_id == SeasonRating.last_contest_id,
                RatingHistory.user_id == SeasonRating.user_id,
            ),
        )
        .where(SeasonRating.season_id == season.id)
    )
    return {sr.user_id: (sr, delta) for sr, delta in ratings}


def _rating_fields(season: Season, result: tuple[SeasonRating, int | None] | None) -> dict:
    sr, delta = result or (None, None)
    return {
        "current_rating": sr.current_rating if sr else season.initial_rating,
        "max_rating": sr.max_rating if sr else season.initial_rating,
        "contests_count": sr.contests_count if sr else 0,
        "last_delta": delta,
    }


def _rank(all_items: list[dict]) -> None:
    all_items.sort(
        key=lambda r: (
            -r["current_rating"],
            -r["contests_count"],
            -r["max_rating"],
            r["student_id"],
        )
    )

    for rank, item in enumerate(all_items, 1):
        item["overall_rank"] = rank


def _live_items(db: Session, season: Season) -> list[dict]:
    user_stmt = (
        select(User)
        .where(User.role == "member", User.is_active.is_(True))
        .options(
            selectinload(User.external_ratings)
            .defer(ExternalRating.stats_json)
            .defer(ExternalRating.history_json)
        )
    )
    users = db.execute(user_stmt).scalars().all()

    ratings_by_uid = _ratings(db, season)
    all_items: list[dict] = []
    for u in users:
        if not u.student_id:
            continue
        cf_ext = pick_primary_external(u.external_ratings, "codeforces")
        ac_ext = pick_primary_external(u.external_ratings, "atcoder")
        cf_handles = u.cf_handles
        atcoder_handles = u.atcoder_handles
        all_items.append(
            {
                "student_id": u.student_id,
                "display_name": u.display_name,
                "grade": u.grade,
                "avatar_url": u.avatar_url,
                "user_id": u.id,
                **_rating_fields(season, ratings_by_uid.get(u.id)),
                "cf_handle": cf_ext.handle if cf_ext else u.cf_handle,
                "cf_handles": cf_handles,
                "cf_rating": cf_ext.current_rating if cf_ext else None,
                "cf_max_rating": cf_ext.max_rating if cf_ext else None,
                "cf_rank_title": cf_ext.rank_title if cf_ext else None,
                "atcoder_handle": ac_ext.handle if ac_ext else u.atcoder_handle,
                "atcoder_handles": atcoder_handles,
                "atcoder_rating": ac_ext.current_rating if ac_ext else None,
                "atcoder_max_rating": ac_ext.max_rating if ac_ext else None,
                "atcoder_rank_title": ac_ext.rank_title if ac_ext else None,
            }
        )

    _rank(all_items)
    return all_items


def leaderboard_items(db: Session, season: Season) -> list[dict]:
    if not season.is_frozen:
        return _live_items(db, season)

    snapshot = SeasonLeaderboardSnapshot
    rows = db.execute(
        select(snapshot.__table__, User)
        .outerjoin(User, User.id == snapshot.user_id)
        .options(load_only(User.avatar_version))
        .where(snapshot.season_id == season.id)
        .order_by(snapshot.overall_rank)
    )
    items = []
    for row in rows.mappings():
        item = dict(row)
        user = item.pop("User")
        item["avatar_url"] = user.avatar_url if user else None
        items.append(item)
    return items


def freeze_season_leaderboard(db: Session, season: Season) -> int:
    """Replace the roster under the same season row lock used by replay writes."""
    db.refresh(season, with_for_update=True)
    items = _live_items(db, season)
    db.execute(delete(SeasonLeaderboardSnapshot).where(SeasonLeaderboardSnapshot.season_id == season.id))
    for item in items:
        item.pop("avatar_url")
        item["season_id"] = season.id
    if items:
        db.execute(insert(SeasonLeaderboardSnapshot), items)
    season.frozen_at = utcnow()
    db.flush()
    return len(items)


def refresh_frozen_season_ratings(db: Session, season_id: int) -> None:
    """Replay already holds the season lock. Keep even retired or now unplayed members."""
    season = db.get(Season, season_id)
    if season is None or season.frozen_at is None:
        return
    snapshot = SeasonLeaderboardSnapshot
    ratings = _ratings(db, season)
    items = [
        {
            "season_id": season_id,
            "user_id": uid,
            "student_id": sid,
            **_rating_fields(season, ratings.get(uid)),
        }
        for uid, sid in db.execute(
            select(snapshot.user_id, snapshot.student_id).where(snapshot.season_id == season_id)
        )
    ]
    _rank(items)
    for item in items:
        item.pop("student_id")  # Used only for breaking ties.
    if items:
        db.execute(update(snapshot), items)
