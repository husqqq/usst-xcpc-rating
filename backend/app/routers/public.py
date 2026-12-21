"""Public endpoints for leaderboard, contests, seasons, and member profiles."""

from __future__ import annotations

from datetime import timedelta
from typing import Literal
import re

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from loguru import logger
from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session, defer, selectinload

from app import honors_service, practice_rating_service as practice
from app.platforms.online_standings import apply_team_first_blood, order_contest_results
from app.database import get_db
from app.deps import get_current_user, get_optional_current_user
from app.platforms.online_contests_service import (
    StandingsUnavailable, phase_at, phase_expression, sync_online_contest_standings,
)
from app.models import (
    ExternalContest,
    ExternalContestResult,
    ExternalRating,
    SystemSetting,
    UpcomingOfflineContest,
    utcnow,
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
    OnlineBoundMemberOut,
    OnlineContestDetail,
    OnlineContestDetailResponse,
    OnlineContestResultRow,
    OnlineContestSettingsOut,
    OnlineContestSummary,
    UpcomingContestCard,
    ContestDetailResponse,
    ContestStandingRow,
    ContestSummary,
    ExternalRatingOut,
    HonorsResponse,
    LeaderboardResponse,
    LeaderboardRow,
    PracticeRatingConfig,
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


def _to_season_out(
    db: Session, season: Season, current_user: User | None, count: int | None = None,
) -> SeasonOut:
    if count is None:
        count = db.scalar(select(func.count(Contest.id)).where(Contest.season_id == season.id))
    result = SeasonOut.model_validate(season)
    result.contests_count = count or 0
    if current_user is None or current_user.role != "admin":
        result.replay_error = None
    return result


@router.get("/seasons", response_model=list[SeasonOut])
def list_seasons(
    db: Session = Depends(get_db), current_user: User | None = Depends(get_optional_current_user),
) -> list[SeasonOut]:
    seasons = db.execute(select(Season).order_by(Season.is_current.desc(), Season.id.desc())).scalars().all()
    counts = dict(
        db.execute(select(Contest.season_id, func.count(Contest.id)).group_by(Contest.season_id)).all()
    )
    return [
        _to_season_out(db, s, current_user, counts.get(s.id, 0))
        for s in seasons
    ]


def _grade_sort_key(grade: str) -> tuple[int, int, str]:
    """Sort grades with newest numeric year first (e.g. 2026级 before 2025级)."""
    match = re.search(r"\d+", grade)
    if match:
        return (0, -int(match.group()), grade)
    return (1, 0, grade)


@router.get("/practice-rating/config")
def practice_config(db: Session = Depends(get_db)) -> PracticeRatingConfig:
    return practice.get_practice_config(db)


@router.get("/leaderboard", response_model=LeaderboardResponse)
def get_leaderboard(
    sort_by: Literal["total", "contest", "practice"] = "total",
    practice_period: Literal["all", "month", "week", "day"] = "all",
    season_id: int | None = Query(default=None),
    grade: str | None = Query(default=None),
    search: str | None = Query(default=None),
    only_played: bool = Query(default=False, description="仅显示本赛季至少打过1场的队员"),
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
) -> LeaderboardResponse:
    season = _resolve_season(db, season_id)

    all_items = leaderboard_items(db, season, sort_by, practice_period)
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
            or search_kw in (item["nowcoder_handle"] or "")
            or any(search_kw in h for h in item["nowcoder_handles"])
        ]
    else:
        final_items = scoped_items

    rows = [LeaderboardRow(elo_rating=item["current_rating"], **item) for item in final_items]
    return LeaderboardResponse(
        is_frozen=season.is_frozen,
        frozen_at=season.frozen_at,
        season=_to_season_out(db, season, current_user),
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


def _can_view_user_practice(current_user: User | None, target_user: User, season_rating_visible: bool) -> bool:
    if season_rating_visible:
        return True
    if current_user is None:
        return False
    return current_user.role == "admin" or current_user.id == target_user.id


@router.get("/users/{student_id}", response_model=UserProfileResponse)
def get_user_profile(
    student_id: str,
    season_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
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
    practice_visible = _can_view_user_practice(current_user, user, visible)
    if practice_visible:
        summary = practice.practice_summary(db, season, user.id)
        if season.is_frozen and sr:
            summary.update(total_points=sr.practice_rating, contests_scored_count=sr.practice_contests_count)
    else:
        summary = practice.empty_practice_summary(db, season)
    elo = sr.current_rating if sr else season.initial_rating
    practice_pts = summary["total_points"]
    return UserProfileResponse(
        elo_rating=elo, practice_rating=practice_pts, total_rating=elo + (practice_pts if visible else 0),
        practice_summary=summary,
        season_rating_visible=visible,
        practice_rating_visible=practice_visible,
        honors=honors,
        honor_summary=honors_service.build_user_honor_summary(honors),
        user=UserSummary.model_validate(user),
        season=_to_season_out(db, season, current_user),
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


def _summary(contest, now, participants, bound, metadata, progress=None):
    return OnlineContestSummary(
        **metadata, my_progress=progress,
        id=contest.id, platform=contest.platform, external_id=contest.external_id, title=contest.title,
        phase=phase_at(contest.start_time, contest.duration_seconds, now), start_time=contest.start_time,
        duration_seconds=contest.duration_seconds, url=contest.url, problems_count=len(contest.problems_json),
        participants_count=participants, bound_members_count=bound, standings_synced_at=contest.standings_synced_at,
        is_hidden=contest.is_hidden,
    )


ONLINE_UPCOMING_DAYS_KEY = "online_upcoming_days"


def _get_online_upcoming_days(db: Session) -> int | None:
    row = db.get(SystemSetting, ONLINE_UPCOMING_DAYS_KEY)
    if row is None or not isinstance(row.value_json, dict):
        return None
    days = row.value_json.get("days")
    return int(days) if isinstance(days, int) and days > 0 else None


@router.get("/online-contests/settings", response_model=OnlineContestSettingsOut)
def get_online_contest_settings(db: Session = Depends(get_db)) -> OnlineContestSettingsOut:
    return OnlineContestSettingsOut(upcoming_days=_get_online_upcoming_days(db))


@router.get("/online-contests")
def online_contests(
    platform: str | None = None,
    phase: str | None = None,
    include_hidden: bool = False,
    current_season_only: bool = False,
    limit: int = Query(200, ge=1, le=500),
    current_user: User | None = Depends(get_optional_current_user),
    db: Session = Depends(get_db),
) -> list[OnlineContestSummary]:
    now = utcnow()
    current = phase_expression(now)
    participants = select(func.count()).where(
        ExternalContestResult.contest_id == ExternalContest.id,
        ExternalContestResult.participation_type == "official",
    ).scalar_subquery()
    stmt = select(ExternalContest, participants)
    season = practice.current_season(db)
    config = practice.get_practice_config(db, season)
    if current_season_only:
        if not season:
            return []
        stmt = stmt.where(ExternalContest.start_time >= season.start_at)
        if season.end_at:
            stmt = stmt.where(ExternalContest.start_time <= season.end_at)
    show_hidden = include_hidden and current_user is not None and current_user.role == "admin"
    if not show_hidden:
        stmt = stmt.where(ExternalContest.is_hidden.is_(False))
    upcoming_days = _get_online_upcoming_days(db)
    if upcoming_days is not None:
        cutoff = now + timedelta(days=upcoming_days)
        stmt = stmt.where(or_(current != "BEFORE", ExternalContest.start_time <= cutoff))
    if platform:
        stmt = stmt.where(ExternalContest.platform == platform)
    if phase:
        stmt = stmt.where(current == phase.upper())
    stmt = stmt.order_by(
        case((current == "CODING", 0), (current == "BEFORE", 1), else_=2),
        case((current == "BEFORE", ExternalContest.start_time)),
        ExternalContest.start_time.desc(), ExternalContest.id,
    ).limit(limit)
    bound = dict(db.execute(
        select(ExternalRating.platform, func.count(ExternalRating.user_id.distinct()))
        .join(User).where(User.role == "member", User.is_active.is_(True)).group_by(ExternalRating.platform)
    ).all())
    rows = db.execute(stmt).all()
    mine = {}
    if current_user:
        mine = {r.contest_id: r for r in db.scalars(select(ExternalContestResult).where(
            ExternalContestResult.user_id == current_user.id,
            ExternalContestResult.contest_id.in_([c.id for c, _ in rows]),
        ))}
    summaries = []
    for c, count in rows:
        metadata = practice.practice_metadata(c, season, config)
        progress = practice.contest_progress(c, mine.get(c.id), config, metadata, season) if current_user else None
        summaries.append(_summary(c, now, count, bound.get(c.platform, 0), metadata, progress))
    return summaries


def _find_online_contest(db, platform, external_id, current_user, *, lock=False):
    stmt = select(ExternalContest).where(
        ExternalContest.platform == platform, ExternalContest.external_id == external_id,
    )
    contest = db.scalar(stmt.with_for_update() if lock else stmt)
    if contest is None or (contest.is_hidden and (current_user is None or current_user.role != "admin")):
        raise HTTPException(status_code=404, detail="线上比赛不存在")
    return contest


def _member_fields(user):
    return dict(student_id=user.student_id, display_name=user.display_name, grade=user.grade, avatar_url=user.avatar_url)


def _online_detail(
    db: Session, contest: ExternalContest, current_user: User | None = None
) -> OnlineContestDetailResponse:
    er = ExternalRating
    accounts = db.execute(
        select(User, er.handle, er.current_rating, er.rank_title, er.stats_json["nickname"].astext)
        .join(er).where(User.is_active.is_(True), User.role == "member", er.platform == contest.platform)
        .order_by(User.id, er.is_primary.desc(), er.current_rating.desc().nulls_last(), er.id)
    )
    members = {}
    for user, handle, rating, title, nickname in accounts:
        if user.id not in members:
            members[user.id] = OnlineBoundMemberOut(
                **_member_fields(user), handles=[], primary_handle=handle, current_rating=rating,
                rank_title=title, handle_display=nickname,
            )
        members[user.id].handles.append(handle)
    bound = sorted(members.values(), key=lambda m: (m.current_rating is None, -(m.current_rating or 0), m.student_id))

    season = practice.current_season(db)
    config = practice.get_practice_config(db, season)
    metadata = practice.practice_metadata(contest, season, config)
    result = ExternalContestResult
    results = []
    for r, user in db.execute(
        select(result, User).join(User).where(result.contest_id == contest.id)
        .order_by(
            case((result.participation_type == "official", 0), (result.participation_type == "virtual", 1), else_=2),
            result.team_rank.nulls_last(), result.global_rank.nulls_last(),
            result.solved_count.desc(), result.points.desc().nulls_last(), result.penalty_seconds, User.student_id,
        )
    ):
        rfields = practice.result_fields(contest, r, config, metadata, season)
        if not user.is_active and not _can_view_user_practice(current_user, user, False):
            rfields["practice_points"] = 0.0
        results.append(
            OnlineContestResultRow(
                **rfields,
                participation_type=r.participation_type,
                **_member_fields(user), team_rank=r.team_rank, global_rank=r.global_rank, is_active=user.is_active,
                handle=r.handle, handle_display=r.handle_display, solved_count=r.solved_count, points=r.points,
                penalty_seconds=r.penalty_seconds, old_rating=r.old_rating, new_rating=r.new_rating,
                rating_delta=r.rating_delta, performance=r.performance, problems=r.problems_json,
            )
        )
    # Pydantic created independent OnlineProblemCell instances from the stored JSON.
    results = order_contest_results(results, platform=contest.platform)
    apply_team_first_blood(results)
    participants = sum(r.participation_type == "official" for r in results)
    summary = _summary(contest, utcnow(), participants, len(bound), metadata)
    return OnlineContestDetailResponse(
        contest=OnlineContestDetail(**summary.model_dump(), problems=contest.problems_json),
        results=results, bound_members=bound,
    )


@router.get("/online-contests/{platform}/{external_id}")
def online_contest_detail(
    platform: str, external_id: str, db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
) -> OnlineContestDetailResponse:
    return _online_detail(db, _find_online_contest(db, platform, external_id, current_user), current_user)


@router.post("/online-contests/{platform}/{external_id}/refresh")
def refresh_online_standings(
    platform: str, external_id: str, current_user: User = Depends(get_current_user), db: Session = Depends(get_db),
) -> OnlineContestDetailResponse:
    # Serialize the cooldown check and replacement across all workers for this contest.
    contest = _find_online_contest(db, platform, external_id, current_user, lock=True)
    if phase_at(contest.start_time, contest.duration_seconds, utcnow()) == "BEFORE":
        raise HTTPException(status_code=400, detail="比赛尚未开始，暂无法刷新赛况")
    if current_user.role != "admin" and contest.standings_synced_at:
        if utcnow() - contest.standings_synced_at < timedelta(seconds=60):
            raise HTTPException(status_code=429, detail="每场比赛每分钟只能刷新一次")
    logger.info("Standings refresh requested platform={!r} external_id={!r}", platform, external_id)
    try:
        sync_online_contest_standings(db, contest)
    except StandingsUnavailable as exc:
        db.rollback()
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    db.refresh(contest)
    practice.recalculate_season_practice_ratings(db)
    response = _online_detail(db, contest, current_user)
    db.commit()
    return response


@router.get("/upcoming-contests")
def upcoming_contests(db: Session = Depends(get_db)) -> list[UpcomingContestCard]:
    now = utcnow()
    offline = UpcomingOfflineContest
    events = db.scalars(
        select(offline).where(offline.start_time + offline.duration_minutes * timedelta(minutes=1) > now)
        .order_by(offline.start_time, offline.id).limit(3)
    )
    cards = [
        UpcomingContestCard(
            kind="offline", id=c.id, platform="offline", title=c.title, start_time=c.start_time,
            duration_seconds=c.duration_minutes * 60, location=c.location, url=c.url, note=c.note,
            phase=phase_at(c.start_time, c.duration_minutes * 60, now),
        )
        for c in events
    ]
    if len(cards) < 3:
        online = ExternalContest
        upcoming_days = _get_online_upcoming_days(db)
        filters = [
            online.is_hidden.is_(False),
            online.phase.in_(("BEFORE", "CODING")),
            online.start_time + online.duration_seconds * timedelta(seconds=1) > now,
        ]
        if upcoming_days is not None:
            filters.append(online.start_time <= now + timedelta(days=upcoming_days))
        remaining = db.scalars(
            select(online).where(*filters).order_by(online.start_time, online.id).limit(3 - len(cards))
        )
        cards.extend(
            UpcomingContestCard(
                kind="online", id=c.id, platform=c.platform, external_id=c.external_id, title=c.title,
                start_time=c.start_time, duration_seconds=c.duration_seconds, url=c.url,
                phase=phase_at(c.start_time, c.duration_seconds, now),
            )
            for c in remaining
        )
    return cards
