"""FastAPI application entrypoint with admin bootstrap, default season, and background OJ sync."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from app.config import get_settings
from app.database import SessionLocal
from app.logging_config import RequestLoggingMiddleware, setup_logging
from app.models import Season, SystemSetting, User
from app.practice_rating_service import CONFIG_KEY
from app.schemas import PracticeRatingConfig
from app.platforms.online_contests_service import auto_refresh_due_online_contests, sync_online_contest_list
from app.platforms.sync_service import sync_all_bound_users
from app.platforms.season_practice_backfill import season_backfill_manager
from app.platforms.user_practice_backfill import practice_backfill_manager
from app.rating.replay_worker import replay_manager
from app.routers import admin, auth, blogs, honors_admin, profile, public, sheets
from app.security import hash_password

logger = logging.getLogger(__name__)


def bootstrap_initial_data() -> None:
    """Ensure the sole super-admin account and an initial active season exist."""
    settings = get_settings()
    with SessionLocal() as db:
        db.execute(insert(SystemSetting).values(
            key=CONFIG_KEY, value_json=PracticeRatingConfig().model_dump(exclude={"season_start_at"}),
        ).on_conflict_do_nothing())
        admin_user = db.execute(select(User).where(User.role == "admin")).scalar_one_or_none()
        if admin_user is None:
            admin_user = User(
                username=settings.admin_username,
                student_id=None,
                display_name=settings.admin_display_name,
                password_hash=hash_password(settings.admin_password),
                role="admin",
                is_active=True,
            )
            db.add(admin_user)
            logger.info("Bootstrapped sole super-admin account '%s'", settings.admin_username)

        any_season = db.execute(select(Season.id)).scalars().first()
        if any_season is None:
            season = Season(
                name=settings.default_season_name,
                is_current=True,
                initial_rating=settings.default_initial_rating,
                algorithm="elo_mmr",
                algorithm_config={
                    "sig_0": 350.0,
                    "weight_limit": 0.2,
                    "sig_limit": 80.0,
                    "drift_per_day": 0.0,
                    "split_ties": True,
                },
            )
            db.add(season)
            logger.info("Bootstrapped default season '%s'", settings.default_season_name)

        db.commit()


def _run_locked_sync(key, sync) -> None:
    # A session-level advisory lock must stay on one connection across commits.
    with SessionLocal() as db, db.get_bind().connect() as conn:
        if not conn.scalar(select(func.pg_try_advisory_lock(78293, key))):
            return
        try:
            conn.commit()
            sync(db)
        finally:
            try:
                conn.execute(select(func.pg_advisory_unlock(78293, key)))
            except Exception:
                conn.invalidate()
                raise


def _run_external_sync() -> None:
    _run_locked_sync(0, lambda db: sync_all_bound_users(db, include_history=True, only_active=False))


def _sync_online(db):
    sync_online_contest_list(db)
    auto_refresh_due_online_contests(db)


async def _periodic_online_sync() -> None:
    while True:
        await asyncio.sleep(3600)
        try:
            await asyncio.to_thread(_run_locked_sync, 1, _sync_online)
        except Exception:
            logger.exception("Periodic online contest sync failed")


async def _periodic_external_sync() -> None:
    settings = get_settings()
    interval = max(1, settings.sync_interval_hours) * 3600
    while True:
        await asyncio.sleep(interval)
        try:
            await asyncio.to_thread(_run_external_sync)
        except Exception:
            logger.exception("Periodic external OJ rating sync failed")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    bootstrap_initial_data()
    practice_backfill_manager.start()
    replay_manager.start()
    replay_manager.recover_pending()
    tasks = []
    if settings.sync_enabled:
        tasks = [asyncio.create_task(_periodic_external_sync()), asyncio.create_task(_periodic_online_sync())]
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        season_backfill_manager.stop(timeout=5.0)
        practice_backfill_manager.stop(timeout=10.0)
        replay_manager.stop(timeout=10.0)


class RatingAPI(FastAPI):
    def build_middleware_stack(self):
        # Wrap Starlette's ServerErrorMiddleware to tag its 500 responses too.
        return RequestLoggingMiddleware(super().build_middleware_stack())


def create_app() -> FastAPI:
    settings = get_settings()
    setup_logging(settings)
    application = RatingAPI(
        title="USST XCPC Rating System",
        version="0.1.0",
        description="USST XCPC 集训队 Rating 管理系统（Elo-MMR + PostgreSQL + DOMjudge/Excel 导入 + CF/AtCoder 同步）",
        lifespan=lifespan,
    )
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        expose_headers=["X-Request-ID"],
        allow_methods=["*"],
        allow_headers=["*"],
    )
    application.include_router(auth.router)
    application.include_router(blogs.router)
    application.include_router(public.router)
    application.include_router(sheets.router)
    application.include_router(profile.router)
    application.include_router(admin.router)
    application.include_router(honors_admin.router)

    @application.get("/api/health", tags=["system"])
    def health() -> dict[str, str]:
        return {"status": "ok"}

    return application


app = create_app()
