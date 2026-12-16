#!/usr/bin/env python3
"""Gently backfill online contest schedules, standings, and season practice ratings.

Designed for production servers: processes one contest at a time with generous
per-platform rate-limit sleeps, commits after every contest (100% resumable),
and backs off gracefully if an upstream OJ temporarily throttles requests.

Examples:
    # Dry-run to inspect which contests since 2026-09-01 will be synced:
    python scripts/backfill_practice_since.py --since 2026-09-01 --dry-run

    # Align current season start_at to 2026-09-01 and gently backfill all eligible contests:
    python scripts/backfill_practice_since.py --since 2026-09-01 --set-season-start
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
from pathlib import Path
import sys
import time

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import select

from app.config import get_settings
from app.database import SessionLocal
from app.logging_config import setup_logging
from app.models import ExternalContest, Season
from app.platforms.online_contests_service import (
    StandingsUnavailable,
    sync_online_contest_list,
    sync_online_contest_standings,
)
from app.platforms.sync_service import sync_all_bound_users
from app.practice_rating_service import (
    get_practice_config,
    practice_metadata,
    recalculate_season_practice_ratings,
)

CN_TZ = timezone(timedelta(hours=8))


def parse_since(value: str) -> datetime:
    raw = value.strip()
    if len(raw) == 10:
        return datetime.fromisoformat(f"{raw}T00:00:00+08:00")
    dt = datetime.fromisoformat(raw)
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=CN_TZ)


def main() -> None:
    parser = argparse.ArgumentParser(description="Slow, rate-limited online contest & practice backfill.")
    parser.add_argument("--since", default="2026-09-01", help="Earliest contest start date (Asia/Shanghai), e.g. 2026-09-01")
    parser.add_argument("--set-season-start", action="store_true", help="Also set current season start_at to --since if later")
    parser.add_argument("--sync-accounts", action="store_true", help="Slowly refresh bound external OJ accounts first")
    parser.add_argument("--delay", type=float, default=8.0, help="Seconds to sleep between AtCoder/NowCoder contests (default: 8s)")
    parser.add_argument("--cf-delay", type=float, default=15.0, help="Seconds to sleep between Codeforces contests (default: 15s)")
    parser.add_argument("--force", action="store_true", help="Re-sync contests even if standings_synced_at is already set")
    parser.add_argument("--all-contests", action="store_true", help="Include non-practice-eligible contests (e.g. AGC / camps)")
    parser.add_argument("--max-contests", type=int, default=0, help="Optional cap on contests processed in this run (0 = unlimited)")
    parser.add_argument("--dry-run", action="store_true", help="List target contests without fetching standings")
    args = parser.parse_args()

    setup_logging(get_settings())
    since_dt = parse_since(args.since)
    print(f"[backfill] Target start window: >= {since_dt.isoformat()}")

    with SessionLocal() as db:
        season = db.scalar(select(Season).where(Season.is_current.is_(True)))
        if season is None:
            print("[backfill] ERROR: No active current season found.", file=sys.stderr)
            sys.exit(1)

        if args.set_season_start and (season.start_at is None or season.start_at > since_dt):
            print(f"[backfill] Updating season '{season.name}' start_at: {season.start_at} -> {since_dt}")
            season.start_at = since_dt
            db.commit()

        if args.sync_accounts and not args.dry_run:
            print("[backfill] Syncing bound external accounts (built-in per-platform throttling)...")
            summary = sync_all_bound_users(db, include_history=True, only_active=True)
            print(f"[backfill] Account sync summary: {summary}")

        print("[backfill] Syncing online contest schedules (CF / AtCoder / NowCoder)...")
        counts = sync_online_contest_list(db)
        print(f"[backfill] Schedule synced: {counts}")

        db.refresh(season)
        config = get_practice_config(db, season)
        contests = db.scalars(
            select(ExternalContest)
            .where(
                ExternalContest.phase == "FINISHED",
                ExternalContest.is_hidden.is_(False),
                ExternalContest.start_time >= since_dt,
            )
            .order_by(ExternalContest.start_time.asc(), ExternalContest.id.asc())
        ).all()

        queue: list[tuple[int, str, str, str]] = []
        for c in contests:
            if not args.force and c.standings_synced_at is not None:
                continue
            meta = practice_metadata(c, season, config)
            if not args.all_contests and not meta["is_practice_eligible"]:
                continue
            queue.append((c.id, c.platform, c.external_id, c.title))

        if args.max_contests > 0:
            queue = queue[: args.max_contests]

        print(f"[backfill] Pending contests to sync: {len(queue)} (scanned {len(contests)} finished since {args.since})")
        if args.dry_run:
            for idx, (cid, plat, ext_id, title) in enumerate(queue, 1):
                print(f"  {idx:3d}. [{plat:10s}] {ext_id:>8s} | {title}")
            return

    ok = failed = 0
    for idx, (cid, plat, ext_id, title) in enumerate(queue, 1):
        base_delay = args.cf_delay if plat == "codeforces" else args.delay
        with SessionLocal() as db:
            contest = db.get(ExternalContest, cid)
            if contest is None:
                continue
            try:
                rows_count = sync_online_contest_standings(db, contest)
                users_scored = recalculate_season_practice_ratings(db)
                db.commit()
                ok += 1
                print(
                    f"[{idx}/{len(queue)}] OK   [{plat}] {ext_id} {title} "
                    f"(matched={rows_count}, scored_users={users_scored})",
                    flush=True,
                )
                sleep_s = base_delay
            except StandingsUnavailable as exc:
                db.rollback()
                failed += 1
                sleep_s = max(base_delay * 2.0, 20.0)
                print(
                    f"[{idx}/{len(queue)}] SKIP [{plat}] {ext_id} {title} -> {exc} "
                    f"(backing off {sleep_s:.0f}s)",
                    flush=True,
                )
            except Exception as exc:
                db.rollback()
                failed += 1
                sleep_s = max(base_delay * 2.0, 20.0)
                print(
                    f"[{idx}/{len(queue)}] ERR  [{plat}] {ext_id} {title} -> {type(exc).__name__}: {exc} "
                    f"(backing off {sleep_s:.0f}s)",
                    flush=True,
                )

        if idx < len(queue) and sleep_s > 0:
            time.sleep(sleep_s)

    with SessionLocal() as db:
        total_users = recalculate_season_practice_ratings(db)
        db.commit()
    print(f"[backfill] Done! ok={ok}, failed={failed}, current_season_scored_users={total_users}")


if __name__ == "__main__":
    main()
