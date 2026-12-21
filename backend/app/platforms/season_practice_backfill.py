"""Single-flight, rate-limited season standings refresh."""
import threading
from uuid import uuid4

from loguru import logger
from sqlalchemy import select

from app.database import SessionLocal
from app.models import ExternalContest, utcnow
from app.platforms.online_contests_service import (
    StandingsUnavailable, sync_online_contest_list, sync_online_contest_standings,
)
from app.platforms.sync_service import sync_all_bound_users
from app.practice_rating_service import (
    current_season, get_practice_config, practice_metadata, recalculate_season_practice_ratings, season_time,
)
from app.schemas import AdminSeasonBackfillJobOut, AdminSeasonPracticeBackfillRequest


class BackfillAlreadyRunningError(RuntimeError):
    pass


class SeasonPracticeBackfillManager:
    cf_delay = 15.0
    other_delay = 8.0
    min_backoff = 20.0

    def __init__(self):
        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._running = False
        self._job = AdminSeasonBackfillJobOut()

    def get_status(self) -> AdminSeasonBackfillJobOut:
        with self._lock:
            return self._job.model_copy()

    def _update(self, **changes):
        with self._lock:
            self._job = self._job.model_copy(update=dict(changes, updated_at=utcnow()))

    def start_job(self, payload: AdminSeasonPracticeBackfillRequest) -> AdminSeasonBackfillJobOut:
        with self._lock:
            if self._running:
                raise BackfillAlreadyRunningError
            with SessionLocal() as db:
                season = current_season(db)
                if not season or season.is_frozen:
                    raise ValueError("当前没有可用的未冻结赛季")
                now = utcnow()
                job = AdminSeasonBackfillJobOut(
                    job_id=uuid4().hex, status="running", season_id=season.id, season_name=season.name,
                    since=season_time(payload.since or season.start_at), force=payload.force,
                    all_contests=payload.all_contests, started_at=now, updated_at=now,
                    message="正在同步各平台最新赛程...",
                )
            self._stop_event.clear()
            worker = threading.Thread(target=self._run, args=(job,), daemon=True, name="season-practice-backfill")
            worker.start()
            self._thread = worker
            self._running = True
            self._job = job
            return job.model_copy()

    def stop(self, timeout=5.0):
        with self._lock:
            self._stop_event.set()
            worker = self._thread
        if worker:
            worker.join(timeout)

    def wait_until_idle(self, timeout=15.0):
        with self._lock:
            worker = self._thread
        if worker:
            worker.join(timeout)
        with self._lock:
            return not self._running

    def reset_state(self):
        self.stop()
        with self._lock:
            if self._running:
                raise RuntimeError("Season backfill worker still active")
            self._thread = None
            self._job = AdminSeasonBackfillJobOut()

    @staticmethod
    def _check_season(db, job):
        season = current_season(db)
        if not season or season.id != job.season_id or season.is_frozen:
            raise ValueError("当前赛季已变更或冻结，重拉已停止")
        return season

    def _queue(self, job):
        with SessionLocal() as db:
            sync_online_contest_list(db)
            season = self._check_season(db, job)
            config = get_practice_config(db, season)
            stmt = select(ExternalContest).where(
                ExternalContest.phase == "FINISHED", ExternalContest.is_hidden.is_(False),
                ExternalContest.start_time >= job.since,
            ).order_by(ExternalContest.start_time, ExternalContest.id)
            if not job.force:
                stmt = stmt.where(ExternalContest.standings_synced_at.is_(None))
            return [
                (c.id, c.platform, c.title) for c in db.scalars(stmt)
                if job.all_contests or practice_metadata(c, season, config)["is_practice_eligible"]
            ]

    def _process(self, job):
        queue = self._queue(job)
        self._update(total_contests=len(queue))
        failed = scored = 0
        for i, (cid, platform, title) in enumerate(queue, 1):
            if self._stop_event.is_set():
                return "服务正在关闭，重拉已停止"
            self._update(current_platform=platform, current_contest_title=title,
                         message=f"正在拉取第 {i}/{len(queue)} 场榜单与过题记录")
            delay = self.cf_delay if platform == "codeforces" else self.other_delay
            with SessionLocal() as db:
                self._check_season(db, job)
                try:
                    contest = db.get(ExternalContest, cid)
                    if not contest or contest.is_hidden:
                        raise StandingsUnavailable("比赛已删除或隐藏")
                    sync_online_contest_standings(db, contest)
                    scored_now = recalculate_season_practice_ratings(db)
                    db.commit()
                    scored = scored_now
                except Exception as exc:
                    db.rollback()
                    if isinstance(exc, StandingsUnavailable):
                        logger.warning("Standings unavailable for {}: {}", cid, exc)
                    else:
                        logger.exception("Season backfill failed for contest {}", cid)
                    failed += 1
                    delay = max(delay * 2, self.min_backoff)
            self._update(processed_contests=i, ok_contests=i - failed, failed_contests=failed,
                         scored_users=scored, message="等待下一场" if i < len(queue) else "正在重算练习分")
            if i < len(queue) and self._stop_event.wait(delay):
                return "服务正在关闭，重拉已停止"

        if self._stop_event.is_set():
            return "服务正在关闭，重拉已停止"
        self._update(
            current_platform=None,
            current_contest_title="全队四平台单题过题与题单",
            message="正在刷新全队四平台单题过题与题单进度...",
        )
        with SessionLocal() as db:
            self._check_season(db, job)
            try:
                sync_all_bound_users(db, include_history=True, only_active=False)
            except Exception:
                db.rollback()
                logger.exception("Season backfill four-platform account sync failed")
        if self._stop_event.is_set():
            return "服务正在关闭，重拉已停止"
        with SessionLocal() as db:
            self._check_season(db, job)
            scored = recalculate_season_practice_ratings(db)
            db.commit()
            self._update(scored_users=scored)
        if queue and failed == len(queue):
            return "所有目标比赛均拉取失败"
        return None

    def _run(self, job):
        try:
            error = self._process(job)
        except ValueError as exc:
            logger.exception("Season backfill failed")
            error = str(exc) or "重拉失败"
        except Exception:
            logger.exception("Season backfill failed")
            error = "全赛季重拉异常终止，请查看服务日志"
        with self._lock:
            now = utcnow()
            self._job = self._job.model_copy(update=dict(
                status="failed" if error else "completed", error=error,
                message=error or "全赛季重拉完成", finished_at=now, updated_at=now,
                current_platform=None, current_contest_title=None,
            ))
            self._running = False


season_backfill_manager = SeasonPracticeBackfillManager()
