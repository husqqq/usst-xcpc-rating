"""Background coalescing worker for full-season Elo-MMR event replays.

Admin contest writes commit immediately and enqueue their affected season(s) here.
Rapid bursts of edits to the same season automatically coalesce into a single latest
replay, with status persisted on `seasons.replay_status` for UI visibility and
crash-restart recovery.
"""

from __future__ import annotations

from collections import deque
from datetime import datetime, timezone
import logging
import threading
import time
from typing import Callable

from sqlalchemy import select

from app.database import SessionLocal
from app.models import Season
from app.rating import replay as replay_module

logger = logging.getLogger(__name__)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class SeasonReplayManager:
    """Thread-safe single-worker coalescing background replay manager."""

    def __init__(self, replay_fn: Callable | None = None) -> None:
        self._replay_fn = replay_fn
        self._lock = threading.Lock()
        self._cond = threading.Condition(self._lock)
        self._requested_version: dict[int, int] = {}
        self._completed_version: dict[int, int] = {}
        self._queued_order: deque[int] = deque()
        self._queued_set: set[int] = set()
        self._running_season_id: int | None = None
        self._last_records: dict[int, int] = {}
        self._last_error: dict[int, str | None] = {}
        self._stop = False
        self._thread: threading.Thread | None = None

    def _get_replay_fn(self) -> Callable:
        return self._replay_fn or replay_module.recalculate_season

    def start(self) -> None:
        with self._cond:
            if self._thread is not None and self._thread.is_alive():
                return
            self._stop = False
            self._thread = threading.Thread(
                target=self._run_loop,
                name="season-replay-worker",
                daemon=True,
            )
            self._thread.start()

    def stop(self, timeout: float = 10.0) -> None:
        with self._cond:
            self._stop = True
            self._cond.notify_all()
            thread = self._thread
        if thread is not None and thread.is_alive():
            thread.join(timeout=timeout)
        with self._cond:
            if self._thread is thread and not thread.is_alive():
                self._thread = None

    def reset_state(self) -> None:
        """Wait for any in-flight job and clear in-memory counters (for test isolation)."""
        self.wait_until_idle(timeout=10.0)
        with self._cond:
            self._requested_version.clear()
            self._completed_version.clear()
            self._queued_order.clear()
            self._queued_set.clear()
            self._running_season_id = None
            self._last_records.clear()
            self._last_error.clear()

    def recover_pending(self) -> list[int]:
        """Re-enqueue any seasons left in 'queued' or 'running' after a crash/restart."""
        with SessionLocal() as db:
            pending_ids = (
                db.execute(
                    select(Season.id).where(Season.replay_status.in_(("queued", "running")))
                )
                .scalars()
                .all()
            )
        for sid in pending_ids:
            self.enqueue(int(sid))
        if pending_ids:
            logger.info("Recovered pending season replays on startup: %s", pending_ids)
        return [int(sid) for sid in pending_ids]

    def enqueue(self, season_id: int) -> int:
        """Schedule a background replay for `season_id`; coalesces duplicate requests."""
        self.start()
        with self._cond:
            ver = self._requested_version.get(season_id, 0) + 1
            self._requested_version[season_id] = ver
            self._last_error[season_id] = None
            if season_id not in self._queued_set:
                self._queued_order.append(season_id)
                self._queued_set.add(season_id)
            self._cond.notify_all()
            return ver

    def enqueue_many(self, season_ids: list[int] | set[int]) -> None:
        for sid in sorted(set(season_ids)):
            self.enqueue(sid)

    def get_last_records(self, season_id: int) -> int | None:
        with self._cond:
            return self._last_records.get(season_id)

    def has_pending(self, season_id: int | None = None) -> bool:
        with self._cond:
            if season_id is not None:
                req = self._requested_version.get(season_id, 0)
                done = self._completed_version.get(season_id, 0)
                return req > done or self._running_season_id == season_id or season_id in self._queued_set
            if self._running_season_id is not None or self._queued_order:
                return True
            return any(
                self._requested_version.get(sid, 0) > self._completed_version.get(sid, 0)
                for sid in self._requested_version
            )

    def wait_until_idle(self, season_id: int | None = None, timeout: float = 15.0) -> bool:
        deadline = time.monotonic() + timeout
        with self._cond:
            while True:
                if season_id is not None:
                    req = self._requested_version.get(season_id, 0)
                    done = self._completed_version.get(season_id, 0)
                    busy = req > done or self._running_season_id == season_id or season_id in self._queued_set
                else:
                    busy = (
                        self._running_season_id is not None
                        or bool(self._queued_order)
                        or any(
                            self._requested_version.get(sid, 0) > self._completed_version.get(sid, 0)
                            for sid in self._requested_version
                        )
                    )
                if not busy:
                    return True
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    return False
                self._cond.wait(timeout=remaining)

    def _run_loop(self) -> None:
        while True:
            with self._cond:
                while not self._queued_order and not self._stop:
                    self._cond.wait()
                if self._stop and not self._queued_order:
                    return
                season_id = self._queued_order.popleft()
                self._queued_set.discard(season_id)
                target_ver = self._requested_version.get(season_id, 0)
                if self._completed_version.get(season_id, 0) >= target_ver:
                    self._cond.notify_all()
                    continue
                self._running_season_id = season_id

            self._execute_one(season_id, target_ver)

    def _execute_one(self, season_id: int, target_ver: int) -> None:
        # Step 1: Mark season as 'running' in a tiny transaction.
        try:
            with SessionLocal() as db:
                season = db.get(Season, season_id)
                if season is None:
                    with self._cond:
                        self._completed_version[season_id] = max(
                            self._completed_version.get(season_id, 0), target_ver
                        )
                        self._running_season_id = None
                        self._cond.notify_all()
                    return
                season.replay_status = "running"
                season.replay_error = None
                season.replay_updated_at = _utcnow()
                db.commit()
        except Exception:
            logger.exception("Failed to mark season %s as running", season_id)

        # Step 2: Run full-season Elo-MMR replay in a fresh DB session.
        records_count: int | None = None
        err_msg: str | None = None
        try:
            with SessionLocal() as db:
                records_count = int(self._get_replay_fn()(db, season_id))
                with self._cond:
                    has_newer = self._requested_version.get(season_id, 0) > target_ver
                season = db.get(Season, season_id)
                if season is not None:
                    season.replay_status = "queued" if has_newer else "idle"
                    season.replay_error = None
                    season.replay_updated_at = _utcnow()
                db.commit()
        except Exception as exc:
            err_msg = str(exc)[:1000]
            logger.exception("Background replay failed for season %s", season_id)
            try:
                with SessionLocal() as db:
                    season = db.get(Season, season_id)
                    if season is not None:
                        with self._cond:
                            has_newer = self._requested_version.get(season_id, 0) > target_ver
                        season.replay_status = "queued" if has_newer else "failed"
                        season.replay_error = None if has_newer else err_msg
                        season.replay_updated_at = _utcnow()
                        db.commit()
            except Exception:
                logger.exception("Failed to persist replay failure status for season %s", season_id)

        # Step 3: Update in-memory state and coalesce any newer edits that arrived mid-replay.
        with self._cond:
            self._completed_version[season_id] = max(
                self._completed_version.get(season_id, 0), target_ver
            )
            if records_count is not None:
                self._last_records[season_id] = records_count
            self._last_error[season_id] = err_msg
            self._running_season_id = None
            if (
                self._requested_version.get(season_id, 0) > target_ver
                and season_id not in self._queued_set
            ):
                self._queued_order.append(season_id)
                self._queued_set.add(season_id)
            self._cond.notify_all()


replay_manager = SeasonReplayManager()
