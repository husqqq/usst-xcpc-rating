"""Pytest fixtures: unit tests run without DB; integration tests run against real PostgreSQL.

If TEST_DATABASE_URL is set, connects to that PostgreSQL server directly.
Otherwise, spins up a clean ephemeral local PostgreSQL instance using initdb/pg_ctl
so `pytest` works out-of-the-box without touching any existing local PostgreSQL data.
"""

from __future__ import annotations

import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

# Model imports during test collection can initialize app.database before the
# temporary PostgreSQL instance exists. Never fall back to the project's .env.
os.environ["DATABASE_URL"] = os.environ.get("TEST_DATABASE_URL") or "postgresql+psycopg://127.0.0.1:1/not_ready"
os.environ["LOG_TO_FILE"] = "false"
os.environ["SYNC_ENABLED"] = "false"
os.environ["ADMIN_USERNAME"] = "admin"
os.environ["ADMIN_PASSWORD"] = "test-admin-secret"
os.environ["MANUAL_SYNC_COOLDOWN_SECONDS"] = "0"


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


@pytest.fixture(scope="session")
def pg_database_url() -> str:
    env_url = os.environ.get("TEST_DATABASE_URL")
    if env_url:
        os.environ["DATABASE_URL"] = env_url
        yield env_url
        return

    initdb = shutil.which("initdb")
    pg_ctl = shutil.which("pg_ctl")
    if not initdb or not pg_ctl:
        pytest.skip("PostgreSQL initdb/pg_ctl not found and TEST_DATABASE_URL not set")

    tmpdir = tempfile.mkdtemp(prefix="usst_pg_test_")
    pgdata = os.path.join(tmpdir, "data")
    sockdir = os.path.join(tmpdir, "sock")
    os.makedirs(sockdir, exist_ok=True)
    port = _find_free_port()

    try:
        subprocess.run(
            [initdb, "-D", pgdata, "-U", "postgres", "--auth=trust", "--no-locale", "-E", "UTF8"],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
        )
        subprocess.run(
            [
                pg_ctl,
                "-D",
                pgdata,
                "-l",
                os.path.join(tmpdir, "pg.log"),
                "-o",
                f"-h 127.0.0.1 -p {port} -k {sockdir}",
                "start",
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            # On Windows the server inherits the pipe, preventing communicate() from returning.
            stderr=subprocess.DEVNULL if os.name == "nt" else subprocess.PIPE,
        )

        db_name = "usst_xcpc_rating_test"
        admin_url = f"postgresql+psycopg://postgres@127.0.0.1:{port}/postgres"
        eng = create_engine(admin_url, isolation_level="AUTOCOMMIT")
        with eng.connect() as conn:
            conn.execute(text(f'CREATE DATABASE "{db_name}"'))
        eng.dispose()

        test_url = f"postgresql+psycopg://postgres@127.0.0.1:{port}/{db_name}"
        os.environ["DATABASE_URL"] = test_url
        yield test_url
    finally:
        subprocess.run(
            [pg_ctl, "-D", pgdata, "-m", "immediate", "stop"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        shutil.rmtree(tmpdir, ignore_errors=True)


@pytest.fixture(scope="session")
def migrated_pg(pg_database_url: str) -> str:
    from app.config import get_settings

    get_settings.cache_clear()
    from app.database import SessionLocal

    # Bind the existing factory too, including references held by imported modules.
    SessionLocal.configure(bind=create_engine(pg_database_url))

    backend_dir = Path(__file__).resolve().parents[1]
    alembic_cfg = Config(str(backend_dir / "alembic.ini"))
    alembic_cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    alembic_cfg.set_main_option("sqlalchemy.url", pg_database_url)
    command.upgrade(alembic_cfg, "head")
    return pg_database_url


@pytest.fixture
def client(migrated_pg: str) -> TestClient:
    from app.database import SessionLocal
    from app.login_limiter import reset_login_rate_limiter
    from app.main import bootstrap_initial_data, create_app
    from app.platforms.season_practice_backfill import season_backfill_manager
    from app.platforms.user_practice_backfill import practice_backfill_manager
    from app.rating.replay_worker import replay_manager

    reset_login_rate_limiter()
    season_backfill_manager.reset_state()
    practice_backfill_manager.reset_state()
    replay_manager.reset_state()
    with SessionLocal() as db:
        if db.get_bind().url != make_url(migrated_pg):
            raise RuntimeError("Refusing to reset a database other than the selected test database")
        db.execute(
            text(
                "TRUNCATE TABLE blog_moment_likes, blog_moments, blog_profiles, blog_comments, blog_post_likes, blog_post_bookmarks, blog_images, blog_posts, "
                "problem_sheet_items, problem_sheets, problems, user_problem_solves, system_settings, upcoming_offline_contests, external_contest_results, external_contests, "
                "season_leaderboard_snapshots, user_avatars, honor_award_members, honor_awards, honor_contests, external_ratings, season_ratings, rating_history, "
                "contest_entries, contests, seasons, users RESTART IDENTITY CASCADE"
            )
        )
        db.commit()
    bootstrap_initial_data()

    app = create_app()
    with TestClient(app) as c:
        yield c
    reset_login_rate_limiter()
    season_backfill_manager.reset_state()
    practice_backfill_manager.reset_state()
    replay_manager.reset_state()
