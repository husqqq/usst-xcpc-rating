"""Refresh external schedules and replace contest standings atomically."""

from __future__ import annotations

from contextlib import nullcontext
from datetime import datetime, timedelta, timezone
import html
import json
import re
from threading import Lock
import time

import httpx
from loguru import logger
from sqlalchemy import case, delete, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.problem_service import sync_user_problem_solves
from app.practice_rating_service import current_season, get_practice_config, recalculate_season_practice_ratings
from app.config import get_settings
from app.models import ExternalContest, ExternalContestResult, ExternalRating, User, utcnow
from app.platforms.atcoder_session import load_atcoder_session
from app.platforms.online_standings import (
    FETCH_STANDINGS, KENKOOOO, missing_official_score, rank_results, retain_official_fields,
)

URLS = {
    "codeforces": "https://codeforces.com/contest",
    "atcoder": "https://atcoder.jp/contests",
    "nowcoder": "https://ac.nowcoder.com/acm/contest",
}
SOURCE_ERRORS = (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError, OverflowError, OSError)

_intervals = {"codeforces.com": 2.1, "kenkoooo.com": 1.2, "atcoder.jp": 1.2}
_locks = {host: Lock() for host in _intervals}
_next_request = {host: 0.0 for host in _intervals}


def _pace_request(request):
    """Share the API interval across manual, automatic and season refreshes."""
    host = request.url.host
    if host not in _intervals:
        return
    with _locks[host]:
        wait = _next_request[host] - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        _next_request[host] = time.monotonic() + _intervals[host]


def _client(client):
    if client is not None:
        return nullcontext(client)
    proxy = get_settings().outbound_proxy or None
    return httpx.Client(timeout=httpx.Timeout(20.0, read=45.0), follow_redirects=True, proxy=proxy,
                        trust_env=bool(proxy), event_hooks={"request": [_pace_request]})


def phase_at(start: datetime, duration: int, now: datetime) -> str:
    if now < start:
        return "BEFORE"
    return "CODING" if now < start + timedelta(seconds=duration) else "FINISHED"


def phase_expression(now: datetime):
    return case(
        (ExternalContest.start_time > now, "BEFORE"),
        (ExternalContest.start_time + ExternalContest.duration_seconds * timedelta(seconds=1) > now, "CODING"),
        else_="FINISHED",
    )


def _codeforces(client):
    data = client.get("https://codeforces.com/api/contest.list", params={"gym": "false"}).raise_for_status().json()
    for row in data["result"]:
        if row.get("startTimeSeconds"):
            yield str(row["id"]), row["name"], row["startTimeSeconds"], row["durationSeconds"]


def _algorithm(cid: str) -> bool:
    return not cid.lower().startswith(("ahc", "adt_", "awc"))


def _atcoder_upcoming(client):
    page = client.get(f"{URLS['atcoder']}/?lang=en").raise_for_status().text
    for table in re.findall(r"""id=["']contest-table-(?:upcoming|action)["'](.*?)</table>""", page, re.S):
        for row in re.findall(r"<tr\b[^>]*>(.*?)</tr>", table, re.S):
            link = re.search(r"""href=["']/contests/([\w-]+)(?:\?[^"']*)?["'][^>]*>(.*?)</a>""", row, re.S)
            stamp = re.search(r"(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d[+-]\d\d:?\d\d)", row)
            length = re.search(r">\s*(\d+):(\d\d)\s*<", row)
            if not (link and stamp and length and _algorithm(link[1])) or "Ⓗ" in row:
                continue
            start = datetime.strptime(stamp[1], "%Y-%m-%d %H:%M:%S%z")
            title = html.unescape(re.sub("<[^>]*>", "", link[2])).strip()
            yield link[1], title, start.timestamp(), int(length[1]) * 3600 + int(length[2]) * 60


def _atcoder_archive(client):
    for row in client.get(f"{KENKOOOO}/resources/contests.json").raise_for_status().json():
        if _algorithm(row["id"]):
            yield row["id"], row["title"], row["start_epoch_second"], row["duration_second"]


def _nowcoder_rows(page):
    for tag in re.findall(r"<[^>]*\bdata-json=[^>]*>", page):
        cid = re.search(r"""data-id=["'](\d+)["']""", tag)
        raw = re.search(r"""data-json=(["'])(.*?)\1""", tag, re.S)
        if not (cid and raw):
            continue
        try:
            data = json.loads(html.unescape(html.unescape(raw[2])))
            start = int(data.get("contestStartTime") or data.get("startTime"))
            end = data.get("contestEndTime") or data.get("endTime")
            duration = int(data.get("contestDuration") or (int(end) - start if end else 7200000))
            title = data.get("contestName") or data.get("name") or data["title"]
            yield cid[1], title, start // 1000, duration // 1000
        except (ValueError, KeyError, TypeError):
            continue


def _nowcoder(client, cutoff):
    base = URLS["nowcoder"]
    page = client.get(f"{base}/vip-index?topCategoryFilter=13").raise_for_status().text
    yield from _nowcoder_rows(page)
    seen = set()
    for number in range(1, 16):
        try:
            archive = client.get(f"{base}/vip-end-index?topCategoryFilter=13&page={number}").raise_for_status().text
        except httpx.HTTPError as exc:
            logger.warning("NowCoder archive page {} unavailable: {}", number, type(exc).__name__)
            break
        rows = [row for row in _nowcoder_rows(archive) if row[0] not in seen]
        if not rows:
            break
        seen.update(row[0] for row in rows)
        yield from rows
        if len(seen) >= 25 and min(row[2] for row in rows) < cutoff.timestamp():
            break


def _prune_stale_contests(db: Session, platform: str, active_ids: set[str], *, active_only: bool) -> int:
    has_results = select(ExternalContestResult.id).where(
        ExternalContestResult.contest_id == ExternalContest.id
    ).exists()
    stmt = select(ExternalContest.id, ExternalContest.external_id).where(
        ExternalContest.platform == platform,
        ExternalContest.standings_synced_at.is_(None),
        ~has_results,
    )
    if active_only:
        stmt = stmt.where(ExternalContest.phase != "FINISHED")
    stale_ids = [row_id for row_id, ext_id in db.execute(stmt) if ext_id not in active_ids]
    if not stale_ids:
        return 0
    db.execute(delete(ExternalContest).where(ExternalContest.id.in_(stale_ids)))
    return len(stale_ids)


def sync_online_contest_list(db: Session, *, client: httpx.Client | None = None) -> dict[str, int]:
    now = utcnow()
    season = current_season(db)
    cutoff = season.start_at if season and not season.is_frozen else now
    schedules = {key: {} for key in URLS}
    succeeded_sources: set[str] = set()
    sources = [("codeforces", _codeforces), ("atcoder", _atcoder_upcoming),
               ("atcoder", _atcoder_archive), ("nowcoder", _nowcoder)]
    with _client(client) as http:
        for platform, source in sources:
            try:
                rows = source(http, cutoff) if source is _nowcoder else source(http)
                fetched = 0
                for cid, title, epoch, duration in rows:
                    start = datetime.fromtimestamp(int(epoch), tz=timezone.utc)
                    duration = int(duration)
                    phase = phase_at(start, duration, now)
                    if source is _atcoder_archive and phase != "FINISHED":
                        continue
                    if not cid or len(cid) > 128 or not title or not 0 < duration <= 2147483647:
                        continue
                    schedules[platform][cid] = dict(
                        platform=platform, external_id=cid, title=title[:256], phase=phase,
                        start_time=start, duration_seconds=duration, url=f"{URLS[platform]}/{cid}",
                    )
                    fetched += 1
                if fetched:
                    succeeded_sources.add(source.__name__)
            except SOURCE_ERRORS as exc:
                logger.warning("Schedule source {} unavailable: {}", source.__name__, type(exc).__name__)

    phase = phase_expression(now)
    db.execute(update(ExternalContest).where(ExternalContest.phase != phase).values(phase=phase)
               .execution_options(synchronize_session="fetch"))
    pruned: dict[str, int] = {}
    if "_codeforces" in succeeded_sources and schedules["codeforces"]:
        removed = _prune_stale_contests(db, "codeforces", set(schedules["codeforces"]), active_only=False)
        if removed:
            pruned["codeforces"] = removed
    if "_atcoder_upcoming" in succeeded_sources and schedules["atcoder"]:
        removed = _prune_stale_contests(db, "atcoder", set(schedules["atcoder"]), active_only=True)
        if removed:
            pruned["atcoder"] = removed
    if "_nowcoder" in succeeded_sources and any(r["phase"] != "FINISHED" for r in schedules["nowcoder"].values()):
        removed = _prune_stale_contests(db, "nowcoder", set(schedules["nowcoder"]), active_only=True)
        if removed:
            pruned["nowcoder"] = removed
    counts = {}
    for platform, schedule in schedules.items():
        rows = list(schedule.values())
        upcoming = [r for r in rows if r["phase"] != "FINISHED"]
        finished = sorted((r for r in rows if r["phase"] == "FINISHED"),
                          key=lambda r: r["start_time"], reverse=True)
        selected = upcoming + [r for i, r in enumerate(finished) if i < 25 or r["start_time"] >= cutoff]
        counts[platform] = len(selected)
        if selected:
            stmt = insert(ExternalContest).values(selected)
            fields = ("title", "phase", "start_time", "duration_seconds", "url", "updated_at")
            db.execute(stmt.on_conflict_do_update(
                constraint="uq_external_contest_platform_id", set_={k: stmt.excluded[k] for k in fields},
            ))
    db.commit()
    db.expire_all()
    if pruned:
        logger.info("Pruned stale online contests counts={pruned}", pruned=pruned)
    logger.info("Online schedule synced counts={counts}", counts=counts)
    return counts


class StandingsUnavailable(Exception):
    pass


def sync_online_contest_standings(
    db: Session, contest: ExternalContest, *, client: httpx.Client | None = None,
) -> int:
    accounts = db.scalars(
        select(ExternalRating).join(User).where(
            User.role == "member", ExternalRating.platform == contest.platform,
        ).order_by(ExternalRating.is_primary.desc(), ExternalRating.id)
    ).all()
    atcoder_session = load_atcoder_session(db) if contest.platform == "atcoder" else None
    try:
        with _client(client) as http:
            if contest.platform == "atcoder":
                problems, rows = FETCH_STANDINGS["atcoder"](http, contest, accounts, session=atcoder_session)
            else:
                problems, rows = FETCH_STANDINGS[contest.platform](http, contest, accounts)
            if contest.platform in ("atcoder", "codeforces", "nowcoder"):
                previous = {(r.user_id, r.handle.lower()): r for r in db.scalars(
                    select(ExternalContestResult).where(ExternalContestResult.contest_id == contest.id)
                )}
                incoming = {(r.user_id, r.handle.lower()): r for r in rows}
                for account in accounts:
                    key = account.user_id, account.handle.lower()
                    old, row = previous.get(key), incoming.get(key)
                    if old is None:
                        continue
                    if contest.platform != "codeforces" and missing_official_score(old, row):
                        raise ValueError("Incomplete official contest results")
                    if row is not None:
                        retain_official_fields(row, old, keep_rank=contest.platform != "codeforces")
            results = rank_results(rows, platform=contest.platform)
    except SOURCE_ERRORS as exc:
        detail = f"status={exc.response.status_code}" if isinstance(exc, httpx.HTTPStatusError) else str(exc)[:200]
        logger.warning(
            "Online standings fetch failed platform={platform} external_id={external_id} error={error} detail={detail}",
            platform=contest.platform, external_id=contest.external_id,
            error=type(exc).__name__, detail=detail,
        )
        if (
            contest.platform == "atcoder"
            and phase_at(contest.start_time, contest.duration_seconds, utcnow()) == "CODING"
            and atcoder_session is not None
            and not atcoder_session.active
        ):
            raise StandingsUnavailable(
                "AtCoder 赛中实时榜单需要有效的登录态（REVEL_SESSION），请联系管理员更新 Cookie 后重试"
            ) from exc
        raise StandingsUnavailable("暂时无法获取比赛榜单，请稍后重试") from exc

    affected = set(db.scalars(select(ExternalContestResult.user_id).where(
        ExternalContestResult.contest_id == contest.id)))
    db.execute(delete(ExternalContestResult).where(ExternalContestResult.contest_id == contest.id))
    db.add_all(results)
    contest.problems_json = problems
    contest.standings_synced_at = utcnow()
    contest.phase = phase_at(contest.start_time, contest.duration_seconds, contest.standings_synced_at)
    db.flush()
    for uid in sorted(affected | {r.user_id for r in results}):
        sync_user_problem_solves(db, uid, contest.platform, bound_only=True)
    return len(results)


def is_contest_due_for_auto_refresh(contest, schedule, now):
    age = now - (contest.start_time + timedelta(seconds=contest.duration_seconds))
    if contest.is_hidden or age < timedelta(0):
        return False
    if contest.standings_synced_at is None:
        return True
    if not isinstance(schedule, dict):
        schedule = schedule.model_dump()
    for tier in ("hot", "warm", "cold"):
        if age <= timedelta(days=schedule[f"{tier}_days"]):
            return now - contest.standings_synced_at >= timedelta(hours=schedule[f"{tier}_hours"])
    return False


def auto_refresh_due_online_contests(db: Session, *, client=None, max_contests=10) -> int:
    season = current_season(db)
    if not season or season.is_frozen or max_contests <= 0:
        return 0
    schedule = get_practice_config(db, season).sync_schedule
    now = utcnow()
    stmt = select(ExternalContest).where(
        ~ExternalContest.is_hidden, ExternalContest.start_time >= season.start_at,
        phase_expression(now) == "FINISHED",
    ).order_by(ExternalContest.start_time.desc(), ExternalContest.id)
    if season.end_at:
        stmt = stmt.where(ExternalContest.start_time <= season.end_at)
    due = [c.id for c in db.scalars(stmt) if is_contest_due_for_auto_refresh(c, schedule, now)]
    refreshed = 0
    with _client(client) as http:
        for cid in due[:max_contests]:
            contest = db.scalar(select(ExternalContest).where(ExternalContest.id == cid)
                                .with_for_update(skip_locked=True).execution_options(populate_existing=True))
            if not contest or not is_contest_due_for_auto_refresh(contest, schedule, now):
                continue
            try:
                sync_online_contest_standings(db, contest, client=http)
            except StandingsUnavailable as exc:
                logger.warning("Unable to auto-refresh online contest {}: {}", cid, type(exc.__cause__ or exc).__name__)
                continue
            refreshed += 1
    if refreshed:
        recalculate_season_practice_ratings(db)
    db.commit()
    logger.info("Online auto-refresh due={due} refreshed={refreshed}", due=len(due), refreshed=refreshed)
    return refreshed
