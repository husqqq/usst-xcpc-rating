"""Fetch a member's season submissions before briefly locking and updating standings."""
from __future__ import annotations

from collections import OrderedDict, defaultdict
from collections.abc import Callable
import math
import re
import threading
import time
from uuid import uuid4

import httpx
from loguru import logger
from sqlalchemy import select
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from app.config import get_settings
from app.database import SessionLocal
from app.logging_config import format_actor
from app.models import ExternalContest, ExternalContestResult, ExternalRating, SeasonPracticeRating, User, utcnow
from app.problem_service import sync_user_problem_solves
from app.platforms.sync_service import refresh_accounts
from app.platforms import online_standings as standings
from app.platforms.atcoder_session import load_atcoder_session
from app.platforms.online_contests_service import SOURCE_ERRORS, _client, phase_expression
from app.practice_rating_service import current_season, recalculate_season_practice_ratings
from app.schemas import PracticeSyncJobOut

DELAYS = {"codeforces": 2.0, "atcoder": 1.2, "nowcoder": 0.8}


class _PacedClient:
    # The single worker shares platform cooldowns across adjacent jobs. Injected
    # clients use their own clock so mocks cannot delay subsequent real requests.
    _deadlines = defaultdict(float)

    def __init__(self, client, platform, delay, *, shared):
        self.client = client
        self.platform = platform
        self.delay = delay
        self.deadlines = self._deadlines if shared else defaultdict(float)

    def get(self, *args, **kwargs):
        wait = self.deadlines[self.platform] - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        try:
            response = self.client.get(*args, **kwargs)
        finally:
            self.deadlines[self.platform] = time.monotonic() + self.delay
        if self.delay and self.platform != "codeforces" and response.status_code == 429:
            retry = response.headers.get("Retry-After", "")
            self.deadlines[self.platform] += int(retry) if retry.isdigit() else 30
        return response


def _cf_submissions(http, handle, start):
    for offset in range(1, 10001, 1000):
        page = standings._cf_api(http, "user.status", handle=handle, count=1000, **{"from": offset})
        if not isinstance(page, list):
            raise ValueError("Invalid Codeforces submissions")
        yield from page
        if len(page) < 1000 or min(s["creationTimeSeconds"] for s in page) < start:
            return
    # An incomplete feed cannot establish that an older result is stale.
    raise ValueError("Codeforces submission limit reached")


def _cf_result(contest, account, problems, subs, wrong_penalty):
    start = int(contest.start_time.timestamp())
    end = start + contest.duration_seconds
    history = standings._history(account, contest.external_id)
    by_index = {p["index"]: p for p in problems}
    official = [
        s for s in subs
        if (s.get("author") or {}).get("participantType") in ("CONTESTANT", "OUT_OF_COMPETITION")
        and s.get("verdict") != "SKIPPED"
        and s["problem"]["index"] in by_index
    ]
    if not official and not history:
        return standings._cf_post_contest(contest, account, problems, end, subs, wrong_penalty=wrong_penalty)
    (negative_count, penalty, _), cells = standings._cf_session(start, official, by_index, wrong_penalty)
    standings._cf_post_contest(contest, account, problems, end, subs, cells)
    return ExternalContestResult(
        contest_id=contest.id, user_id=account.user_id, handle=account.handle,
        participation_type="official", global_rank=history.get("rank"), solved_count=-negative_count,
        points=sum(c["points"] or 0 for c in cells.values() if c["status"] == "ac"),
        penalty_seconds=penalty, problems_json=cells,
        **standings._rating_fields(history.get("old_rating"), history.get("new_rating")),
    )


def _bulk_results(http, platform, accounts, contests, start):
    """Return a contest lookup backed by one paginated feed per handle."""
    ids = {c.external_id for c in contests}
    grouped = defaultdict(lambda: defaultdict(list))
    cached = set()
    solved_ids = set()
    for account in accounts:
        if platform == "codeforces":
            feed = _cf_submissions(http, account.handle, start)
            solved = (account.stats_json or {}).get("solved_problems") or {}
            solved_ids.update(solved)
            for key in solved:
                match = re.match(r"^(\d+)[A-Za-z]", key)
                if match:
                    cached.add(match[1])
        else:
            feed = standings._submissions(http, account.handle, None, start)
        for sub in feed:
            cid = str(sub.get("contestId" if platform == "codeforces" else "contest_id"))
            if cid in ids:
                grouped[cid][account.id].append(sub)

    resources = None

    def lookup(contest):
        nonlocal resources
        cid = contest.external_id
        subs = grouped[cid]
        problems = contest.problems_json
        cf_data = None
        has_cache = cid in cached or any(p.get("problem_id") in solved_ids for p in problems)
        if not subs and not has_cache and not any(standings._history(a, cid) for a in accounts):
            return problems, []
        if not problems:
            if platform == "codeforces":
                # Codeforces rejects from/count query parameters on anonymous non-gym contest.standings.
                cf_data = standings._cf_api(http, "contest.standings", contestId=cid)
                problems = standings._cf_problems(cid, cf_data)
            else:
                if resources is None:
                    resources = defaultdict(list)
                    for row in standings._get(http, f"{standings.KENKOOOO}/resources/contest-problem.json"):
                        if row["contest_id"] in ids:
                            resources[row["contest_id"]].append(row)
                problems = standings._atcoder_problem_rows(cid, resources[cid], {})
            if not problems:
                raise ValueError("Missing contest problems")
        normalized = [{"points": None, **p} for p in problems]
        if platform == "codeforces":
            cost = standings._cf_penalty_seconds(contest, cf_data)
            rows = [_cf_result(contest, a, normalized, subs[a.id], cost) for a in accounts]
            return problems, [r for r in rows if r is not None]
        epoch = int(contest.start_time.timestamp())
        return standings._atcoder_results(contest, accounts, normalized, {},
                                           lambda a: [s for s in subs[a.id] if s["epoch_second"] >= epoch])

    return lookup


def _nowcoder_lookup(http, accounts, nicknames):
    def lookup(contest):
        return standings._nowcoder(http, contest, accounts, nicknames=nicknames, strict=True)

    return lookup


def _atcoder_direct_lookup(http, accounts, contests, session):
    """Fetch per-contest AtCoder submissions directly using REVEL_SESSION, falling back to Kenkoooo if expired."""
    ids = {c.external_id for c in contests}
    resources = None

    def lookup(contest):
        nonlocal resources
        cid = contest.external_id
        epoch = int(contest.start_time.timestamp())
        subs_by_account = {}
        has_submissions = False
        for account in accounts:
            direct = standings._atcoder_direct_submissions(http, account.handle, cid, session) if session.active else None
            if direct is None:
                direct = standings._submissions(http, account.handle, cid, epoch)
            filtered = [s for s in direct if s["epoch_second"] >= epoch]
            subs_by_account[account.id] = filtered
            if filtered:
                has_submissions = True

        problems = contest.problems_json
        if not has_submissions and not any(standings._history(a, cid) for a in accounts):
            return problems, []

        if not problems:
            if resources is None:
                resources = defaultdict(list)
                raw_rows = standings._optional(http, f"{standings.KENKOOOO}/resources/contest-problem.json")
                if isinstance(raw_rows, list):
                    for row in raw_rows:
                        if row.get("contest_id") in ids:
                            resources[row["contest_id"]].append(row)
            problems = standings._atcoder_problem_rows(cid, resources[cid], {})
            if not problems:
                problems = standings._atcoder_problems_from_tasks_html(http, cid)
            if not problems:
                raise ValueError("Missing contest problems")

        normalized = [{"points": None, **p} for p in problems]
        return standings._atcoder_results(contest, accounts, normalized, {}, lambda a: subs_by_account[a.id])

    return lookup


def _contests(season, platforms):
    stmt = select(ExternalContest).where(
        ExternalContest.platform.in_(platforms), ~ExternalContest.is_hidden,
        ExternalContest.start_time >= season.start_at, phase_expression(utcnow()) == "FINISHED",
    )
    if season.end_at:
        stmt = stmt.where(ExternalContest.start_time <= season.end_at)
    return stmt.order_by(ExternalContest.start_time.desc(), ExternalContest.id)


def _first_blood(row):
    return {index: cell.get("first_blood") for index, cell in row.problems_json.items()}


def _apply(db, user_id, contests, changes, bound_handles):
    existing = {r.contest_id: r for r in db.scalars(select(ExternalContestResult).where(
        ExternalContestResult.user_id == user_id, ExternalContestResult.contest_id.in_(changes.keys())
    ).execution_options(populate_existing=True))}
    affected = {}
    for contest in contests:
        problems, candidate = changes[contest.id]
        if not contest.problems_json and problems:
            contest.problems_json = problems
        old = existing.get(contest.id)
        if old is not None and old.handle.lower() in bound_handles[contest.platform]:
            # A lagging submission feed is not evidence of an account removal.
            if candidate is None:
                continue
            if candidate.handle.lower() == old.handle.lower():
                if standings.missing_official_score(old, candidate):
                    continue
                standings.retain_official_fields(candidate, old)
        if candidate is None:
            if old is None:
                continue
            db.delete(old)
        elif old is None:
            db.add(candidate)
        else:
            for column in ExternalContestResult.__table__.columns:
                if column.name not in ("id", "contest_id", "user_id"):
                    setattr(old, column.name, getattr(candidate, column.name))
        affected[contest.id] = contest.platform
    db.flush()
    teams = defaultdict(list)
    for row in db.scalars(select(ExternalContestResult).where(
        ExternalContestResult.contest_id.in_(affected.keys())
    ).execution_options(populate_existing=True)):
        teams[row.contest_id].append(row)
    for cid, rows in teams.items():
        before = {r.id: _first_blood(r) for r in rows}
        standings.rank_results(rows, platform=affected[cid])
        for row in rows:
            if before[row.id] != _first_blood(row):
                flag_modified(row, "problems_json")  # first_blood is nested in JSONB


def _rating(db, sid, uid):
    row = db.get(SeasonPracticeRating, (sid, uid), populate_existing=True)
    return row.practice_deci_points / 10 if row else 0.0


def _member_actor(db: Session, user_id: int) -> str:
    row = db.execute(select(User.display_name, User.student_id, User.username).where(User.id == user_id)).first()
    return format_actor(*row) if row else "-"


def sync_user_season_contests(
    db: Session, user_id: int, platforms: list[str] | None = None, *, client: httpx.Client | None = None,
    progress_cb: Callable | None = None, throttle_seconds: dict[str, float] | None = None,
) -> dict:
    summary = dict(total_contests=0, processed_contests=0, matched_contests=0, failed_contests=0,
                   practice_rating_before=None, practice_rating_after=None)
    season = current_season(db)
    if not season or season.is_frozen:
        return summary
    log = logger.bind(actor=_member_actor(db, user_id))
    scope = season.id, season.start_at, season.end_at
    accounts = defaultdict(list)
    query = select(ExternalRating).where(ExternalRating.user_id == user_id)
    for account in db.scalars(query):
        accounts[account.platform].append(account)
    targets = [p for p in DELAYS if p in (accounts if platforms is None else platforms)]
    contests = defaultdict(list)
    for contest in db.scalars(_contests(season, targets)):
        contests[contest.platform].append(contest)
        summary["total_contests"] += 1
    summary["practice_rating_before"] = _rating(db, season.id, user_id)
    rows = [(a.id, user_id, p, a.handle) for p in (*DELAYS, "hydro")
            if (client is None or p == "hydro") and (platforms is None or p in platforms)
            for a in accounts.get(p, [])]
    if rows:
        if progress_cb:
            progress_cb(dict(summary, current_platform=None, current_contest_title="同步各平台过题与题单进度"))
        db.commit()
        refresh_accounts(db, rows, True, batch=False)
    snapshot = {p: {(a.id, a.handle) for a in accounts[p]} for p in targets}
    atcoder_session = load_atcoder_session(db) if "atcoder" in targets and accounts["atcoder"] else None
    if any(snapshot.values()):
        # Release the connection during HTTP. Pure cleanup retains the user lock.
        db.commit()
    changes, nicknames = {}, {}
    new_metadata = set()

    def report(title=None):
        if progress_cb:
            progress_cb(dict(summary, current_platform=platform, current_contest_title=title))

    for platform, batch in contests.items():
        report()
        bound = accounts[platform]
        delay = (throttle_seconds or {}).get(platform, DELAYS[platform] if client is None else 0)
        if not bound:
            changes.update({c.id: ([], None) for c in batch})
            summary["processed_contests"] += len(batch)
            report()
            continue
        with _client(client) as raw:
            http = _PacedClient(raw, platform, delay, shared=client is None and throttle_seconds is None)
            try:
                if platform == "nowcoder":
                    lookup = _nowcoder_lookup(http, bound, nicknames)
                elif platform == "atcoder" and atcoder_session and atcoder_session.active:
                    lookup = _atcoder_direct_lookup(http, bound, batch, atcoder_session)
                else:
                    lookup = _bulk_results(http, platform, bound, batch, int(scope[1].timestamp()))
            except SOURCE_ERRORS as exc:
                log.warning("Practice feed failed user={} platform={} error={}", user_id, platform, exc)
                summary["failed_contests"] += len(batch)
                summary["processed_contests"] += len(batch)
                report()
                continue
            for contest in batch:
                report(contest.title)
                try:
                    problems, rows = lookup(contest)
                    best = standings.rank_results(rows, platform=platform)[0] if rows else None
                    if problems and not contest.problems_json:
                        new_metadata.add(contest.id)
                    changes[contest.id] = problems, best
                    summary["matched_contests"] += int(best is not None)
                except SOURCE_ERRORS as exc:
                    log.warning("Practice contest failed user={} contest={} error={}", user_id, contest.id, exc)
                    summary["failed_contests"] += 1
                summary["processed_contests"] += 1
                report(contest.title)

    # Serialize against handle edits and scheduled standings refreshes only during publication.
    db.scalar(select(User.id).where(User.id == user_id).with_for_update())
    latest = list(db.scalars(query.where(ExternalRating.platform.in_(targets))
                             .with_for_update().execution_options(populate_existing=True)))
    for platform, batch in contests.items():
        if snapshot[platform] != {(a.id, a.handle) for a in latest if a.platform == platform}:
            # The edit enqueues a new pass or clears the platform synchronously.
            # Still publish the unchanged platforms in this job.
            for contest in batch:
                if contest.id in changes:
                    _, candidate = changes.pop(contest.id)
                    summary["matched_contests"] -= int(candidate is not None)
                    summary["failed_contests"] += 1
    previous = set(db.scalars(select(ExternalContestResult.contest_id).where(
        ExternalContestResult.user_id == user_id, ExternalContestResult.contest_id.in_(changes.keys())
    )))
    changes = {cid: data for cid, data in changes.items()
               if data[1] is not None or cid in previous or cid in new_metadata}
    locked = list(db.scalars(_contests(season, targets).where(ExternalContest.id.in_(changes.keys()))
                             .with_for_update().execution_options(populate_existing=True)))
    active = current_season(db, lock=True)
    if not active or active.is_frozen or scope != (active.id, active.start_at, active.end_at):
        db.rollback()
        raise ValueError("赛季已变更，本次同步已取消")
    for account in latest:
        if (account.id in nicknames and (account.id, account.handle) in snapshot[account.platform]
                and not (account.stats_json or {}).get("nickname")):
            account.stats_json = {**(account.stats_json or {}), "nickname": nicknames[account.id]}
    bound_handles = defaultdict(set)
    for account in latest:
        bound_handles[account.platform].add(account.handle.lower())
    _apply(db, user_id, locked, changes, bound_handles)
    for platform in targets:
        sync_user_problem_solves(db, user_id, platform, bound_only=True)
    recalculate_season_practice_ratings(db)
    summary["practice_rating_after"] = _rating(db, active.id, user_id)
    db.commit()
    log.bind(**summary).info("Practice backfill user_id={} season_id={} platforms={} summary={}",
                                user_id, active.id, targets, summary)
    return summary


class PracticeBackfillManager:
    def __init__(self):
        self._condition = threading.Condition()
        self._pending = OrderedDict()
        self._running = None
        self._jobs = {}
        self._manual_finished = {}
        self._thread = None
        self._stopping = False

    def start(self):
        with self._condition:
            self._stopping = False
            if not self._thread or not self._thread.is_alive():
                self._thread = threading.Thread(target=self._run, daemon=True, name="practice-backfill")
                self._thread.start()

    def stop(self, timeout=10.0):
        with self._condition:
            self._stopping = True
            self._condition.notify_all()
            thread = self._thread
        if thread:
            thread.join(timeout)

    def reset_state(self):
        with self._condition:
            self._pending.clear()
            if not self._condition.wait_for(lambda: self._running is None, timeout=15):
                raise TimeoutError("Practice worker is still running")
            self._jobs.clear()
            self._manual_finished.clear()
            self._condition.notify_all()

    def wait_until_idle(self, user_id=None, timeout=15.0):
        def idle():
            if user_id is None:
                return self._running is None and not self._pending
            return self._running != user_id and user_id not in self._pending

        with self._condition:
            return self._condition.wait_for(idle, timeout)

    def get_status(self, user_id: int) -> dict:
        with self._condition:
            return self._jobs.get(user_id, PracticeSyncJobOut()).model_dump()

    def check_manual_cooldown(self, user_id: int) -> int:
        with self._condition:
            last = self._manual_finished.get(user_id)
            if last is None:
                return 0
            return max(0, math.ceil(get_settings().manual_sync_cooldown_seconds - (time.monotonic() - last)))

    def request_manual(self, user_id, platforms):
        with self._condition:
            if self._running == user_id or user_id in self._pending:
                return self.get_status(user_id), 0
            remaining = self.check_manual_cooldown(user_id)
            if remaining:
                return None, remaining
            self.start()
            return self.enqueue(user_id, platforms, trigger="manual"), 0

    def enqueue(self, user_id: int, platforms: list[str], *, trigger: str = "bind") -> dict:
        with self._condition:
            job = self._pending.get(user_id)
            if job is None:
                job = PracticeSyncJobOut(job_id=uuid4().hex, status="queued", trigger=trigger, message="等待同步")
                self._pending[user_id] = job
            job.platforms = list(dict.fromkeys(job.platforms + platforms))
            job.updated_at = utcnow()
            if self._running != user_id:
                self._jobs[user_id] = job
            self._condition.notify_all()
            return job.model_dump()

    def _run(self):
        while True:
            with self._condition:
                self._condition.wait_for(lambda: self._stopping or self._pending)
                if self._stopping:
                    return
                uid, job = self._pending.popitem(last=False)
                self._running = uid
                self._jobs[uid] = job
                job.status, job.message = "running", "正在同步"
                job.started_at = job.updated_at = utcnow()

            def progress(fields):
                with self._condition:
                    for key, value in fields.items():
                        setattr(job, key, value)
                    job.updated_at = utcnow()

            try:
                with SessionLocal() as db:
                    result = sync_user_season_contests(db, uid, job.platforms, progress_cb=progress)
                progress(result)
                error = "所有比赛同步失败" if job.failed_contests and job.failed_contests == job.total_contests else None
            except Exception as exc:
                actor = "-"
                try:
                    with SessionLocal() as db:
                        actor = _member_actor(db, uid)
                except Exception:
                    pass  # A database outage must not stop the worker reporting the original error.
                logger.bind(actor=actor).exception("Practice backfill failed user_id={}", uid)
                error = str(exc) or "同步失败"
            with self._condition:
                job.status = "failed" if error else "completed"
                job.error = error
                job.message = "同步失败" if error else ("部分比赛同步失败" if job.failed_contests else "同步完成")
                job.current_platform = job.current_contest_title = None
                job.finished_at = job.updated_at = utcnow()
                if job.trigger == "manual":
                    self._manual_finished[uid] = time.monotonic()
                self._running = None
                self._jobs[uid] = self._pending.get(uid, job)
                self._condition.notify_all()


practice_backfill_manager = PracticeBackfillManager()


def handle_snapshot(db, user_id):
    handles = {p: set() for p in (*DELAYS, "hydro")}
    for platform, handle in db.execute(select(ExternalRating.platform, ExternalRating.handle)
                                       .where(ExternalRating.user_id == user_id)):
        if platform in handles:
            handles[platform].add(handle.lower())
    return handles


def handles_committed(db, user, before, after, trigger):
    removed = [p for p in before if p in DELAYS and before[p] and not after[p]]
    changed = [p for p in before if p in DELAYS and after[p] and before[p] != after[p]]
    if not removed and not changed:
        return
    season = current_season(db)
    if not season or season.is_frozen:
        return
    if removed:
        # A concurrent rebind must never turn synchronous cleanup into an HTTP fetch.
        db.scalar(select(User.id).where(User.id == user.id).with_for_update())
        latest = handle_snapshot(db, user.id)
        empty = [p for p in removed if not latest[p]]
        if empty:
            sync_user_season_contests(db, user.id, empty)
    if changed and user.role == "member" and get_settings().sync_enabled:
        practice_backfill_manager.enqueue(user.id, changed, trigger=trigger)
