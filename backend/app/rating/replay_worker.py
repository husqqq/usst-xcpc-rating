"""Background coalescing worker for full-season Elo-MMR event replays.

Admin contest writes commit immediately and enqueue their affected season(s) here.
Rapid bursts of edits to the same season automatically coalesce into a single latest
replay, with status persisted on `seasons.replay_status` for UI visibility and
crash-restart recovery.
"""

from __future__ import annotations

from collections import deque
from datetime import datetime, timezone
import inspect
import threading
import time
from typing import Callable

from loguru import logger
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError, OperationalError

from app.database import SessionLocal
from app.models import Season
from app.rating import replay as replay_module


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class SeasonReplayManager:
    """Thread-safe single-worker coalescing background replay manager."""

    def __init__(self, replay_fn: Callable | None = None) -> None:
        self._replay_fn = replay_fn
        self._lock = threading.Lock()
        self._cond = threading.Condition(self._lock)
        self._queued_order: deque[int] = deque()
        self._queued_set: set[int] = set()
        self._running_season_id: int | None = None
        self._last_records: dict[int, int] = {}
        self._stop = False
        self._thread: threading.Thread | None = None

    def _get_replay_fn(self) -> Callable:
        return self._replay_fn or replay_module.recalculate_season

    def start(self) -> None:
        with self._cond:
            self._stop = False
            if self._thread is not None and self._thread.is_alive():
                return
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
            if thread is not None and self._thread is thread and not thread.is_alive():
                self._thread = None

    def reset_state(self) -> None:
        """Wait for any in-flight job and clear in-memory counters (for test isolation)."""
        self.wait_until_idle(timeout=10.0)
        with self._cond:
            self._queued_order.clear()
            self._queued_set.clear()
            self._running_season_id = None
            self._last_records.clear()

    def recover_pending(self, *, periodic: bool = False) -> list[int]:
        pending = Season.replay_requested_version > Season.replay_applied_version
        if periodic:
            pending = pending & (Season.replay_status != "failed")
        else:
            pending = or_(pending, Season.replay_status.in_(("queued", "running")))
        with SessionLocal() as db:
            ids = list(db.scalars(select(Season.id).where(pending).order_by(Season.id)))
        self.enqueue_many(ids)
        return ids

    def enqueue(self, season_id: int) -> None:
        """Wake the worker. Only committed database versions represent requests."""
        with self._cond:
            if season_id not in self._queued_set:
                self._queued_order.append(season_id)
                self._queued_set.add(season_id)
            self._cond.notify_all()

    def enqueue_many(self, season_ids: list[int] | set[int]) -> None:
        for sid in sorted(set(season_ids)):
            self.enqueue(sid)

    def get_last_records(self, season_id: int) -> int | None:
        with self._cond:
            return self._last_records.get(season_id)

    def _busy(self, season_id: int | None) -> bool:
        if season_id is None:
            return self._running_season_id is not None or bool(self._queued_order)
        return self._running_season_id == season_id or season_id in self._queued_set

    def has_pending(self, season_id: int | None = None) -> bool:
        with self._cond:
            return self._busy(season_id)

    def wait_until_idle(self, season_id: int | None = None, timeout: float = 15.0) -> bool:
        with self._cond:
            return self._cond.wait_for(lambda: not self._busy(season_id), timeout)

    def _run_loop(self) -> None:
        next_sweep = time.monotonic() + 30
        while True:
            with self._cond:
                self._cond.wait_for(
                    lambda: self._stop or self._queued_order,
                    timeout=max(0, next_sweep - time.monotonic()),
                )
                if self._stop:
                    self._thread = None
                    return
                sweep = time.monotonic() >= next_sweep
                if not sweep:
                    season_id = self._queued_order.popleft()
                    self._queued_set.remove(season_id)
                    self._running_season_id = season_id
            try:
                if sweep:
                    next_sweep = time.monotonic() + 30
                    self.recover_pending(periodic=True)
                else:
                    self._execute_one(season_id)
            except Exception:
                # A database outage during claim/recovery must not kill the worker.
                logger.exception("Replay worker database operation failed")
            finally:
                with self._cond:
                    self._running_season_id = None
                    self._cond.notify_all()

    def _execute_one(self, season_id: int) -> None:
        with SessionLocal.begin() as db:
            season = db.get(Season, season_id, with_for_update=True)
            if season is None:
                return
            target = season.replay_requested_version
            if season.replay_applied_version >= target and season.replay_status not in ("queued", "running"):
                return
            season.replay_status = "running"
            season.replay_error = None
            season.replay_updated_at = _utcnow()

        try:
            for attempt in range(3):
                try:
                    records = self._replay(season_id, target)
                    if records is None:
                        self.enqueue(season_id)
                    else:
                        with self._cond:
                            self._last_records[season_id] = records
                    break
                except (IntegrityError, OperationalError) as exc:
                    with SessionLocal() as db:
                        current = db.scalar(
                            select(Season.replay_requested_version).where(Season.id == season_id)
                        )
                    if current != target:
                        break
                    if attempt == 2 or getattr(exc.orig, "sqlstate", None) not in (
                        "40001", "40P01", "55P03", "23503"
                    ):
                        raise
                    time.sleep(0.05 * (attempt + 1))
        except Exception as exc:
            logger.exception("Background replay failed for season {}", season_id)
            with SessionLocal.begin() as db:
                season = db.get(Season, season_id, with_for_update=True)
                if (season is not None and season.replay_requested_version == target
                        and season.replay_status == "running"):
                    season.replay_status = "failed"
                    season.replay_error = str(exc)[:1000]
                    season.replay_updated_at = _utcnow()
        finally:
            with SessionLocal() as db:
                season = db.get(Season, season_id)
                if (season is not None
                        and season.replay_requested_version > season.replay_applied_version
                        and season.replay_status != "failed"):
                    self.enqueue(season_id)

    def _replay(self, season_id: int, target: int) -> int | None:
        started = time.perf_counter()
        logger.info("Replay started season_id={season_id}", season_id=season_id)
        fn = self._get_replay_fn()
        with SessionLocal() as db:
            if "expected_version" in inspect.signature(fn).parameters:
                records = fn(db, season_id, expected_version=target)
            else:
                records = fn(db, season_id)
            if records is None:
                return None
            # Also guard legacy two-argument callbacks. Session close rolls back
            # their derived writes if the request changed during computation.
            season = db.get(Season, season_id, with_for_update=True, populate_existing=True)
            if season is None or season.replay_requested_version != target:
                return None
            season.replay_applied_version = target
            season.replay_last_records = records
            season.replay_status = "idle"
            season.replay_error = None
            season.replay_updated_at = _utcnow()
            db.commit()
            logger.info(
                "Replay completed season_id={season_id} records={records} elapsed_ms={elapsed_ms}",
                season_id=season_id, records=records, elapsed_ms=round((time.perf_counter() - started) * 1000, 2),
            )
            return records


replay_manager = SeasonReplayManager()
