"""Build live standings and preserve archived rosters across rating replays."""

from sqlalchemy import and_, delete, insert, select, update
from sqlalchemy.orm import Session, load_only, selectinload

from app.models import (
    ExternalRating, RatingHistory, Season, SeasonLeaderboardSnapshot, SeasonRating, SeasonPracticeRating, User, utcnow,
)
from app.practice_rating_service import month_points, period_points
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


def _rank(all_items: list[dict], sort_by="total", practice_period="all") -> None:
    if sort_by == "practice":
        field = {
            "all": "practice_rating",
            "month": "practice_month",
            "week": "practice_week",
            "day": "practice_today",
        }.get(practice_period, "practice_rating")
    else:
        field = {"total": "total_rating", "contest": "current_rating"}[sort_by]
    for item in all_items:
        item["total_rating"] = item["current_rating"] + item["practice_rating"]
    all_items.sort(
        key=lambda r: (
            -r.get(field, 0),
            -r["practice_rating"] if sort_by == "practice" else -r["current_rating"],
            -r["current_rating"],
            -r["contests_count"],
            -r["max_rating"],
            r["student_id"],
        )
    )

    for rank, item in enumerate(all_items, 1):
        item["overall_rank"] = rank


def _live_items(db: Session, season: Season, sort_by="total", practice_period="all") -> list[dict]:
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

    practice = {row.user_id: row for row in db.scalars(
        select(SeasonPracticeRating).where(SeasonPracticeRating.season_id == season.id)
    )}
    now = utcnow()
    ratings_by_uid = _ratings(db, season)
    all_items: list[dict] = []
    for u in users:
        if not u.student_id:
            continue
        external = {}
        for platform, prefix in (("codeforces", "cf"), ("atcoder", "atcoder"), ("nowcoder", "nowcoder")):
            primary = pick_primary_external(u.external_ratings, platform)
            external[f"{prefix}_handle"] = primary.handle if primary else getattr(u, f"{prefix}_handle")
            external[f"{prefix}_handles"] = getattr(u, f"{prefix}_handles")
            external[f"{prefix}_rating"] = primary.current_rating if primary else None
            external[f"{prefix}_max_rating"] = primary.max_rating if primary else None
            external[f"{prefix}_rank_title"] = primary.rank_title if primary else None
        score = practice.get(u.id)
        today, week = period_points(score, now) if season.is_current else (0, 0)
        month = month_points(score, now) if season.is_current else 0.0
        all_items.append(
            {
                "student_id": u.student_id,
                "display_name": u.display_name,
                "grade": u.grade,
                "avatar_url": u.avatar_url,
                "user_id": u.id,
                **_rating_fields(season, ratings_by_uid.get(u.id)),
                "practice_rating": score.practice_deci_points / 10 if score else 0,
                "practice_contests_count": score.contests_scored_count if score else 0,
                "practice_today": today,
                "practice_week": week,
                "practice_month": month,
                **external,
            }
        )

    _rank(all_items, sort_by, practice_period)
    return all_items


def leaderboard_items(db: Session, season: Season, sort_by="total", practice_period="all") -> list[dict]:
    if not season.is_frozen:
        return _live_items(db, season, sort_by, practice_period)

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
        item.update(practice_today=0, practice_week=0, practice_month=0)
        items.append(item)
    if sort_by != "total":
        _rank(items, sort_by, practice_period)
    return items


def freeze_season_leaderboard(db: Session, season: Season) -> int:
    """Replace the roster under the same season row lock used by replay writes."""
    db.refresh(season, with_for_update=True)
    items = _live_items(db, season)
    db.execute(delete(SeasonLeaderboardSnapshot).where(SeasonLeaderboardSnapshot.season_id == season.id))
    for item in items:
        item.pop("avatar_url")
        item.pop("practice_today")
        item.pop("practice_week")
        item.pop("practice_month")
        item["season_id"] = season.id
    if items:
        db.execute(insert(SeasonLeaderboardSnapshot), items)
    season.frozen_at = utcnow()
    db.flush()
    return len(items)


def refresh_frozen_season_ratings(db: Session, season_id: int, *, closing_reactivated=False) -> None:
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
            "practice_rating": practice,
            **_rating_fields(season, ratings.get(uid)),
        }
        for uid, sid, practice in db.execute(
            select(snapshot.user_id, snapshot.student_id, snapshot.practice_rating).where(snapshot.season_id == season_id)
        )
    ]
    if closing_reactivated:
        # Keep the original roster and include practice earned during reactivation.
        practice_rows = {row.user_id: row for row in db.scalars(
            select(SeasonPracticeRating).where(SeasonPracticeRating.season_id == season_id)
        )}
        for item in items:
            row = practice_rows.get(item["user_id"])
            item["practice_rating"] = row.practice_deci_points / 10 if row else 0
            item["practice_contests_count"] = row.contests_scored_count if row else 0
    _rank(items)
    for item in items:
        item.pop("student_id")  # Used only for breaking ties.
    if items:
        db.execute(update(snapshot), items)
