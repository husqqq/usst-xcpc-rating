"""Public read-only endpoints for leaderboard, contests, seasons, and member profiles."""

from __future__ import annotations

import re

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, defer, selectinload

from app import honors_service
from app.database import get_db
from app.models import (
    Contest,
    ContestEntry,
    SeasonLeaderboardSnapshot,
    RatingHistory,
    Season,
    SeasonRating,
    User,
    UserAvatar,
)
from app.platforms.sync_service import (
    aggregate_training_summary,
    sort_external_ratings,
)
from app.season_snapshot_service import leaderboard_items
from app.schemas import (
    ContestDetailResponse,
    ContestStandingRow,
    ContestSummary,
    ExternalRatingOut,
    HonorsResponse,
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
    return SeasonOut.model_validate(season).model_copy(update={"contests_count": int(cnt)})


@router.get("/seasons", response_model=list[SeasonOut])
def list_seasons(db: Session = Depends(get_db)) -> list[SeasonOut]:
    seasons = db.execute(select(Season).order_by(Season.is_current.desc(), Season.id.desc())).scalars().all()
    counts = dict(
        db.execute(select(Contest.season_id, func.count(Contest.id)).group_by(Contest.season_id)).all()
    )
    return [
        SeasonOut.model_validate(s).model_copy(update={"contests_count": int(counts.get(s.id, 0))})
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

    all_items = leaderboard_items(db, season)
    if only_played:
        all_items = [item for item in all_items if item["contests_count"] > 0]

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
        is_frozen=season.is_frozen,
        frozen_at=season.frozen_at,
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
            .options(defer(Contest.raw_import_json))
            .where(Contest.season_id == season.id)
            .order_by(Contest.contest_time.desc(), Contest.id.desc())
        )
        .scalars()
        .all()
    )
    entry_counts = dict(
        db.execute(
            select(ContestEntry.contest_id, func.count(ContestEntry.id))
            .join(Contest, Contest.id == ContestEntry.contest_id)
            .where(Contest.season_id == season.id)
            .group_by(ContestEntry.contest_id)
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

    frozen_ids = set()
    if contest.season.is_frozen:
        frozen_ids = set(db.scalars(
            select(SeasonLeaderboardSnapshot.user_id)
            .where(SeasonLeaderboardSnapshot.season_id == contest.season_id)
        ))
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
                avatar_url=u.avatar_url,
                is_active=u.is_active,
                rating_visible=u.is_active or u.id in frozen_ids,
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
    if season.is_frozen:
        sr = db.get(SeasonLeaderboardSnapshot, (season.id, user.id))
        visible = sr is not None
    else:
        sr = db.get(SeasonRating, (season.id, user.id))
        visible = user.is_active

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

    honors = honors_service.user_honors(db, user.id)
    return UserProfileResponse(
        season_rating_visible=visible,
        honors=honors,
        honor_summary=honors_service.build_user_honor_summary(honors),
        user=UserSummary.model_validate(user),
        season=_to_season_out(db, season),
        current_rating=sr.current_rating if sr else season.initial_rating,
        max_rating=sr.max_rating if sr else season.initial_rating,
        contests_count=sr.contests_count if sr else 0,
        history=history,
        external_ratings=ext_list,
        training_summary=aggregate_training_summary(user.external_ratings),
    )



@router.get("/avatars/{user_id}")
def get_user_avatar(
    user_id: int,
    request: Request,
    v: int | None = Query(default=None),
    db: Session = Depends(get_db),
) -> Response:
    row = db.execute(
        select(User.avatar_version, UserAvatar.content_type, UserAvatar.data)
        .join(UserAvatar, UserAvatar.user_id == User.id)
        .where(User.id == user_id)
    ).first()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Avatar not found")
    avatar_version, content_type, data = row
    etag = f'"avatar-{user_id}-{avatar_version}"'
    cache_control = (
        "public, max-age=31536000, immutable"
        if v is not None and v == avatar_version
        else "public, max-age=60"
    )
    headers = {
        "ETag": etag,
        "Cache-Control": cache_control,
        "X-Content-Type-Options": "nosniff",
    }
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)
    return Response(content=data, media_type=content_type, headers=headers)


@router.get("/honors")
def get_honors(
    category: str | None = None,
    contest_id: int | None = None,
    award_level: str | None = None,
    year: int | None = None,
    search: str | None = None,
    db: Session = Depends(get_db),
) -> HonorsResponse:
    contests = honors_service.list_contests(db, category, contest_id, award_level, year, search)
    options = honors_service.contest_options(db)
    return HonorsResponse(
        summary=honors_service.build_honor_summary(contests),
        available_contests=options,
        available_years=sorted({o.year for o in options}, reverse=True),
        contests=contests,
    )
