"""Public read-only endpoints for leaderboard, contests, seasons, and member profiles."""

from __future__ import annotations

import re

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app.database import get_db
from app.models import (
    Contest,
    ContestEntry,
    ExternalRating,
    RatingHistory,
    Season,
    SeasonRating,
    User,
)
from app.platforms.sync_service import (
    aggregate_training_summary,
    pick_primary_external,
    sort_external_ratings,
)
from app.schemas import (
    ContestDetailResponse,
    ContestStandingRow,
    ContestSummary,
    ExternalRatingOut,
    LeaderboardResponse,
    LeaderboardRow,
    ProfileRatingPoint,
    SeasonOut,
    UserProfileResponse,
    UserSummary,
)

router = APIRouter(prefix="/api", tags=["public"])


def _resolve_season(db: Session, season_id: int | None) -> Season:
    if season_id is not None:
        season = db.get(Season, season_id)
        if season is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Season not found")
        return season
    season = db.execute(select(Season).where(Season.is_current.is_(True))).scalar_one_or_none()
    if season is None:
        season = db.execute(select(Season).order_by(Season.id.desc())).scalars().first()
    if season is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No seasons configured")
    return season


def _to_season_out(db: Session, season: Season) -> SeasonOut:
    cnt = db.execute(
        select(func.count(Contest.id)).where(Contest.season_id == season.id)
    ).scalar_one()
    return SeasonOut(
        id=season.id,
        name=season.name,
        is_current=season.is_current,
        initial_rating=season.initial_rating,
        algorithm=season.algorithm,
        algorithm_config=season.algorithm_config or {},
        replay_status=season.replay_status,
        replay_error=season.replay_error,
        replay_updated_at=season.replay_updated_at,
        created_at=season.created_at,
        contests_count=int(cnt),
    )


@router.get("/seasons", response_model=list[SeasonOut])
def list_seasons(db: Session = Depends(get_db)) -> list[SeasonOut]:
    seasons = db.execute(select(Season).order_by(Season.is_current.desc(), Season.id.desc())).scalars().all()
    counts = dict(
        db.execute(select(Contest.season_id, func.count(Contest.id)).group_by(Contest.season_id)).all()
    )
    return [
        SeasonOut(
            id=s.id,
            name=s.name,
            is_current=s.is_current,
            initial_rating=s.initial_rating,
            algorithm=s.algorithm,
            algorithm_config=s.algorithm_config or {},
            replay_status=s.replay_status,
            replay_error=s.replay_error,
            replay_updated_at=s.replay_updated_at,
            created_at=s.created_at,
            contests_count=int(counts.get(s.id, 0)),
        )
        for s in seasons
    ]


def _grade_sort_key(grade: str) -> tuple[int, int, str]:
    """Sort grades with newest numeric year first (e.g. 2026级 before 2025级)."""
    match = re.search(r"\d+", grade)
    if match:
        return (0, -int(match.group()), grade)
    return (1, 0, grade)


@router.get("/leaderboard", response_model=LeaderboardResponse)
def get_leaderboard(
    season_id: int | None = Query(default=None),
    grade: str | None = Query(default=None),
    search: str | None = Query(default=None),
    only_played: bool = Query(default=False, description="仅显示本赛季至少打过1场的队员"),
    db: Session = Depends(get_db),
) -> LeaderboardResponse:
    season = _resolve_season(db, season_id)

    # Active members only (inactive accounts are hidden from public leaderboard).
    # Load the full active pool first so overall_rank and grade_counts stay accurate
    # even when filtering by grade or searching by keyword.
    user_stmt = (
        select(User)
        .where(User.role == "member", User.is_active.is_(True))
        .options(selectinload(User.external_ratings))
    )
    users = db.execute(user_stmt).scalars().all()

    sr_rows = (
        db.execute(select(SeasonRating).where(SeasonRating.season_id == season.id))
        .scalars()
        .all()
    )
    sr_by_uid = {sr.user_id: sr for sr in sr_rows}

    # Fetch last delta per user for this season
    last_contest_pairs = {
        (sr.last_contest_id, sr.user_id)
        for sr in sr_rows
        if sr.last_contest_id is not None
    }
    last_deltas: dict[int, int] = {}
    if last_contest_pairs:
        hist_rows = (
            db.execute(select(RatingHistory).where(RatingHistory.season_id == season.id))
            .scalars()
            .all()
        )
        for h in hist_rows:
            if (h.contest_id, h.user_id) in last_contest_pairs:
                last_deltas[h.user_id] = h.delta

    all_items: list[dict] = []
    for u in users:
        if not u.student_id:
            continue
        sr = sr_by_uid.get(u.id)
        if only_played and (sr is None or sr.contests_count == 0):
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
                "current_rating": sr.current_rating if sr else season.initial_rating,
                "max_rating": sr.max_rating if sr else season.initial_rating,
                "contests_count": sr.contests_count if sr else 0,
                "last_delta": last_deltas.get(u.id),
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

    all_items.sort(
        key=lambda r: (
            -r["current_rating"],
            -r["contests_count"],
            -r["max_rating"],
            r["student_id"],
        )
    )

    grade_counts: dict[str, int] = {}
    for overall_idx, item in enumerate(all_items, start=1):
        item["overall_rank"] = overall_idx
        g = (item["grade"] or "").strip()
        if g:
            grade_counts[g] = grade_counts.get(g, 0) + 1

    available_grades = sorted(grade_counts.keys(), key=_grade_sort_key)
    ordered_grade_counts = {g: grade_counts[g] for g in available_grades}

    # Filter by grade first so rank reflects within-grade standing (or overall standing if no grade).
    grade_kw = grade.strip() if grade else None
    scoped_items = (
        [item for item in all_items if (item["grade"] or "").strip() == grade_kw]
        if grade_kw
        else all_items
    )
    for scoped_idx, item in enumerate(scoped_items, start=1):
        item["rank"] = scoped_idx

    # Apply keyword search while preserving true rank & overall_rank.
    search_kw = search.strip().lower() if search else None
    if search_kw:
        final_items = [
            item
            for item in scoped_items
            if search_kw in item["student_id"].lower()
            or search_kw in item["display_name"].lower()
            or any(search_kw in h.lower() for h in item["cf_handles"])
            or any(search_kw in h.lower() for h in item["atcoder_handles"])
        ]
    else:
        final_items = scoped_items

    rows = [LeaderboardRow(**item) for item in final_items]
    return LeaderboardResponse(
        season=_to_season_out(db, season),
        rows=rows,
        available_grades=available_grades,
        grade_counts=ordered_grade_counts,
        total_count=len(all_items),
    )


@router.get("/contests", response_model=list[ContestSummary])
def list_contests(
    season_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
) -> list[ContestSummary]:
    season = _resolve_season(db, season_id)
    contests = (
        db.execute(
            select(Contest)
            .where(Contest.season_id == season.id)
            .order_by(Contest.contest_time.desc(), Contest.id.desc())
        )
        .scalars()
        .all()
    )
    entry_counts = dict(
        db.execute(
            select(ContestEntry.contest_id, func.count(ContestEntry.id)).group_by(
                ContestEntry.contest_id
            )
        ).all()
    )
    return [
        ContestSummary(
            id=c.id,
            season_id=c.season_id,
            slug=c.slug,
            title=c.title,
            contest_time=c.contest_time,
            source_type=c.source_type,
            scoring_mode=str((c.extra or {}).get("scoring_mode") or "icpc"),
            weight=c.weight,
            is_rated=c.is_rated,
            participants_count=int(entry_counts.get(c.id, 0)),
        )
        for c in contests
    ]


@router.get("/contests/{slug}", response_model=ContestDetailResponse)
def get_contest_detail(slug: str, db: Session = Depends(get_db)) -> ContestDetailResponse:
    contest = (
        db.execute(
            select(Contest)
            .where(Contest.slug == slug)
            .options(
                selectinload(Contest.entries).selectinload(ContestEntry.user),
                selectinload(Contest.rating_history),
            )
        )
        .scalar_one_or_none()
    )
    if contest is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contest not found")

    hist_by_uid = {h.user_id: h for h in contest.rating_history}
    ordered_entries = sorted(
        contest.entries,
        key=lambda e: (not e.is_rated, e.rank, -e.solved, e.penalty, e.user.student_id or ""),
    )

    standings: list[ContestStandingRow] = []
    for entry in ordered_entries:
        u = entry.user
        h = hist_by_uid.get(entry.user_id)
        extra = entry.extra or {}
        standings.append(
            ContestStandingRow(
                rank=entry.rank,
                student_id=u.student_id or u.username,
                display_name=u.display_name,
                grade=u.grade,
                is_active=u.is_active,
                solved=entry.solved,
                penalty=entry.penalty,
                score=extra.get("score"),
                award=extra.get("award"),
                is_rated=entry.is_rated,
                old_rating=h.old_rating if h else None,
                new_rating=h.new_rating if h else None,
                delta=h.delta if h else None,
                perf_rating=h.perf_rating if h else None,
            )
        )

    summary = ContestSummary(
        id=contest.id,
        season_id=contest.season_id,
        slug=contest.slug,
        title=contest.title,
        contest_time=contest.contest_time,
        source_type=contest.source_type,
        scoring_mode=str((contest.extra or {}).get("scoring_mode") or "icpc"),
        weight=contest.weight,
        is_rated=contest.is_rated,
        participants_count=len(standings),
    )
    return ContestDetailResponse(contest=summary, standings=standings)


@router.get("/users/{student_id}", response_model=UserProfileResponse)
def get_user_profile(
    student_id: str,
    season_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
) -> UserProfileResponse:
    user = (
        db.execute(
            select(User)
            .where(User.student_id == student_id, User.role == "member")
            .options(selectinload(User.external_ratings))
        )
        .scalar_one_or_none()
    )
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member not found")

    season = _resolve_season(db, season_id)
    sr = db.get(SeasonRating, (season.id, user.id))

    history_rows = (
        db.execute(
            select(RatingHistory, Contest)
            .join(Contest, Contest.id == RatingHistory.contest_id)
            .where(RatingHistory.season_id == season.id, RatingHistory.user_id == user.id)
            .order_by(Contest.contest_time.asc(), Contest.id.asc())
        )
        .all()
    )

    history = [
        ProfileRatingPoint(
            contest_id=c.id,
            contest_slug=c.slug,
            contest_title=c.title,
            contest_time=c.contest_time,
            rank=h.rank,
            old_rating=h.old_rating,
            new_rating=h.new_rating,
            delta=h.delta,
            perf_rating=h.perf_rating,
            sig_after=round(h.sig_after, 2),
        )
        for h, c in history_rows
    ]

    ext_list = [
        ExternalRatingOut.model_validate(er)
        for er in sort_external_ratings(user.external_ratings)
    ]

    return UserProfileResponse(
        user=UserSummary.model_validate(user),
        season=_to_season_out(db, season),
        current_rating=sr.current_rating if sr else season.initial_rating,
        max_rating=sr.max_rating if sr else season.initial_rating,
        contests_count=sr.contests_count if sr else 0,
        history=history,
        external_ratings=ext_list,
        training_summary=aggregate_training_summary(user.external_ratings),
    )
