#!/usr/bin/env python3
"""Deterministic, zero-PII mock data archive & seeder for USST XCPC Rating System.

All names, student IDs, handles, contest records, honors, and procedural PNG avatars
in this file are 100% fictional and contain zero real personal information or secrets.

Usage:
    # From backend/ directory (with PostgreSQL running and migrated):
    python scripts/seed_mock_data.py --reset

    # Without --reset, refuses to run if members/contests already exist (safe guard):
    python scripts/seed_mock_data.py
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
from pathlib import Path
import random
import struct
import sys
import zlib

# Allow running directly as `python scripts/seed_mock_data.py` from repo root or backend/.
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.importers import normalize_canonical_standings
from app.schemas import CanonicalContestPayload, CanonicalStandingItem
from app.main import bootstrap_initial_data
from app.models import (
    Contest,
    ContestEntry,
    ExternalContest,
    ExternalContestResult,
    ExternalRating,
    Problem,
    ProblemSheet,
    ProblemSheetItem,
    UpcomingOfflineContest,
    HonorAward,
    HonorAwardMember,
    HonorContest,
    Season,
    User,
    UserAvatar,
    UserProblemSolve,
)
from app.platforms.atcoder import atcoder_color_from_rating
from app.platforms.codeforces import cf_rank_from_rating
from app.platforms.nowcoder import nowcoder_rank_from_rating
from app.platforms.online_contests_service import URLS
from app.platforms.online_standings import rank_results
from app.practice_rating_service import recalculate_season_practice_ratings
from app.rating.replay import recalculate_season
from app.season_snapshot_service import freeze_season_leaderboard
from app.security import hash_password

CN_TZ = timezone(timedelta(hours=8))
DEMO_MEMBER_PASSWORD = "demo123456"
RNG_SEED = 20261214

# Fixed reference date keeps generated heatmaps/histories deterministic across runs.
REFERENCE_NOW = datetime(2026, 12, 14, 20, 0, 0, tzinfo=CN_TZ)

DEFAULT_ELO_CONFIG = {
    "sig_0": 350.0,
    "weight_limit": 0.2,
    "sig_limit": 80.0,
    "drift_per_day": 0.0,
    "split_ties": True,
}

# 22 purely fictional members across 4 grades (including 2 retired 2023-grade seniors).
# Tuple: (student_id, display_name, grade, true_skill, active_now, has_avatar, cf_base, ac_base, extra_cf)
MOCK_MEMBERS: list[tuple[str, str, str, int, bool, bool, int | None, int | None, bool]] = [
    # 2023级 (2 active, 2 retired after 2025 season)
    ("2023000101", "林知行", "2023级", 2120, True, True, 2040, 1820, True),
    ("2023000102", "苏明远", "2023级", 1980, True, True, 1910, 1650, False),
    ("2023000103", "陈思源", "2023级", 2050, False, True, 1960, 1740, False),  # retired
    ("2023000104", "周清扬", "2023级", 1840, False, False, 1720, 1410, False),  # retired
    # 2024级 (6 active)
    ("2024000101", "许嘉禾", "2024级", 2010, True, True, 1940, 1690, True),
    ("2024000102", "沈砚白", "2024级", 1890, True, True, 1810, 1520, False),
    ("2024000103", "顾星河", "2024级", 1780, True, True, 1680, 1380, False),
    ("2024000104", "陆景川", "2024级", 1710, True, False, 1620, 1290, False),
    ("2024000105", "唐书瑶", "2024级", 1640, True, True, 1540, 1180, False),
    ("2024000106", "江叙白", "2024级", 1560, True, False, 1460, 1060, False),
    # 2025级 (6 active)
    ("2025000101", "韩知意", "2025级", 1850, True, True, 1760, 1470, True),
    ("2025000102", "梁清晏", "2025级", 1740, True, True, 1650, 1310, False),
    ("2025000103", "谢临川", "2025级", 1630, True, False, 1520, 1150, False),
    ("2025000104", "程安澜", "2025级", 1540, True, True, 1430, 980, False),
    ("2025000105", "宋时微", "2025级", 1450, True, False, 1340, 860, False),
    ("2025000106", "叶景行", "2025级", 1370, True, False, 1240, 740, False),
    # 2026级 (6 active freshmen)
    ("2026000101", "温辞旧", "2026级", 1690, True, True, 1580, 1220, False),
    ("2026000102", "方知微", "2026级", 1550, True, False, 1410, 960, False),
    ("2026000103", "季明朗", "2026级", 1440, True, False, 1310, 810, False),
    ("2026000104", "裴星野", "2026级", 1350, True, False, 1180, 640, False),
    ("2026000105", "白鹿鸣", "2026级", 1260, True, False, 1080, None, False),
    ("2026000106", "夏知秋", "2026级", 1200, True, False, None, None, False),
]

CF_TAGS = [
    "implementation",
    "greedy",
    "math",
    "dp",
    "data structures",
    "graphs",
    "binary search",
    "constructive algorithms",
    "trees",
    "number theory",
    "strings",
    "two pointers",
    "sortings",
    "dfs and similar",
    "bitmasks",
]

AVATAR_PALETTES: list[tuple[tuple[int, int, int], tuple[int, int, int]]] = [
    ((37, 99, 235), (14, 165, 233)),
    ((124, 58, 237), (236, 72, 153)),
    ((5, 150, 105), (52, 211, 153)),
    ((234, 88, 12), (251, 191, 36)),
    ((219, 39, 119), (244, 114, 182)),
    ((15, 118, 110), (56, 189, 248)),
    ((79, 70, 229), (129, 140, 248)),
    ((220, 38, 38), (251, 146, 60)),
    ((2, 132, 199), (45, 212, 191)),
    ((147, 51, 234), (59, 130, 246)),
    ((21, 128, 61), (132, 204, 22)),
]


def _make_procedural_png(seed_index: int, size: int = 96) -> bytes:
    """Generate a clean geometric gradient PNG avatar using Python stdlib only."""
    c1, c2 = AVATAR_PALETTES[seed_index % len(AVATAR_PALETTES)]
    cx, cy = size * 0.5, size * 0.5
    r_outer = size * 0.34
    r_inner = size * 0.16

    rows = bytearray()
    for y in range(size):
        rows.append(0)  # PNG filter type 0 (None)
        ty = y / max(1, size - 1)
        for x in range(size):
            tx = x / max(1, size - 1)
            t = 0.5 * tx + 0.5 * ty
            r = int(c1[0] * (1 - t) + c2[0] * t)
            g = int(c1[1] * (1 - t) + c2[1] * t)
            b = int(c1[2] * (1 - t) + c2[2] * t)

            dx = x - cx
            dy = y - cy
            dist = (dx * dx + dy * dy) ** 0.5
            # Soft geometric ring motif
            if r_inner < dist < r_outer:
                blend = 0.24 if ((seed_index + int(dist / 6)) % 2 == 0) else 0.12
                r = int(r * (1 - blend) + 255 * blend)
                g = int(g * (1 - blend) + 255 * blend)
                b = int(b * (1 - blend) + 255 * blend)
            elif dist <= r_inner:
                blend = 0.38
                r = int(r * (1 - blend) + 255 * blend)
                g = int(g * (1 - blend) + 255 * blend)
                b = int(b * (1 - blend) + 255 * blend)

            rows.extend((r, g, b))

    def _chunk(tag: bytes, payload: bytes) -> bytes:
        crc = zlib.crc32(tag + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    idat = zlib.compress(bytes(rows), level=6)
    return b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", idat) + _chunk(b"IEND", b"")


def _build_cf_mock_payload(
    rng: random.Random,
    target_rating: int,
    handle_index: int,
    is_secondary: bool = False,
) -> tuple[int, int, str, list[dict], dict]:
    """Generate realistic Codeforces history_json and stats_json."""
    contests_n = rng.randint(6, 10) if is_secondary else rng.randint(12, 18)
    cur = max(850, target_rating - rng.randint(180, 360))
    mx = cur
    history: list[dict] = []
    start_dt = REFERENCE_NOW - timedelta(days=contests_n * 19 + rng.randint(5, 20))

    for i in range(contests_n):
        step_dt = start_dt + timedelta(days=i * 19 + rng.randint(0, 6))
        pull = int((target_rating - cur) * 0.32)
        delta = pull + rng.randint(-65, 85)
        if i == contests_n - 1:
            new_r = target_rating
        else:
            new_r = max(700, min(2600, cur + delta))
        mx = max(mx, new_r)
        rank = max(30, int(12000 * (2800 - new_r) / 2200) + rng.randint(-120, 120))
        contest_id = 1950 + handle_index * 2 + i * 3
        history.append(
            {
                "contest_id": contest_id,
                "contest_name": f"Codeforces Round {950 + i} (Div. {'1 + Div. 2' if new_r >= 1900 else '2'})",
                "rank": rank,
                "old_rating": cur,
                "new_rating": new_r,
                "time": int(step_dt.timestamp()),
            }
        )
        cur = new_r

    # Training stats (365-day heatmap, difficulties, tags, solved_problems)
    daily_ac: dict[str, int] = {}
    daily_ac_problems: dict[str, list[str]] = {}
    daily_sub: dict[str, int] = {}
    daily_max_diff: dict[str, int] = {}
    tags_count: dict[str, int] = {}
    diff_count: dict[str, int] = {}
    solved_problems: dict[str, list] = {}
    total_sub = 0
    ac_sub = 0
    solved_7d = 0
    solved_30d = 0

    activity_prob = 0.18 if is_secondary else min(0.55, 0.20 + (target_rating - 1000) / 3000.0)
    base_prob_id = 1800 if not is_secondary else 1820  # overlap intentionally for dedup demo

    for day_offset in range(365, -1, -1):
        if rng.random() > activity_prob:
            continue
        dt = REFERENCE_NOW - timedelta(days=day_offset)
        date_str = dt.strftime("%Y-%m-%d")
        n_ac = rng.randint(1, 3 if is_secondary else 5)
        n_sub = n_ac + rng.randint(1, 5)
        daily_sub[date_str] = n_sub
        total_sub += n_sub
        ac_sub += n_ac

        day_pkeys: list[str] = []
        day_max = 0
        for k in range(n_ac):
            cid = base_prob_id + rng.randint(0, 260)
            idx = rng.choice(["A", "B", "C", "D", "E", "F"])
            pkey = f"{cid}{idx}"
            raw_diff = int(
                max(800, min(2800, round((target_rating - 250 + rng.gauss(0, 320)) / 100) * 100))
            )
            bucket = str(min(2800, max(800, (raw_diff // 200) * 200)))
            ptags = rng.sample(CF_TAGS, k=rng.randint(1, 3))

            day_pkeys.append(pkey)
            day_max = max(day_max, raw_diff)

            if pkey not in solved_problems:
                ts = int(dt.timestamp())
                solved_problems[pkey] = [ts, raw_diff, ptags]
                diff_count[bucket] = diff_count.get(bucket, 0) + 1
                for tag in ptags:
                    tags_count[tag] = tags_count.get(tag, 0) + 1
                if day_offset <= 7:
                    solved_7d += 1
                if day_offset <= 30:
                    solved_30d += 1

        uniq_pkeys = sorted(set(day_pkeys))
        daily_ac[date_str] = len(uniq_pkeys)
        daily_ac_problems[date_str] = uniq_pkeys
        daily_max_diff[date_str] = day_max

    stats = {
        "total_solved": len(solved_problems),
        "total_submissions": total_sub,
        "ac_submissions": ac_sub,
        "solved_7d": solved_7d,
        "solved_30d": solved_30d,
        "daily_ac": daily_ac,
        "daily_ac_problems": daily_ac_problems,
        "daily_sub": daily_sub,
        "daily_max_diff": daily_max_diff,
        "tags": tags_count,
        "difficulties": diff_count,
        "solved_problems": solved_problems,
    }
    return cur, mx, cf_rank_from_rating(cur), history, stats


def _build_atcoder_mock_payload(
    rng: random.Random,
    target_rating: int,
) -> tuple[int, int, str, list[dict], dict]:
    """Generate realistic AtCoder history_json and stats_json."""
    contests_n = rng.randint(10, 16)
    cur = max(400, target_rating - rng.randint(180, 340))
    mx = cur
    history: list[dict] = []
    start_dt = REFERENCE_NOW - timedelta(days=contests_n * 21 + rng.randint(3, 14))

    for i in range(contests_n):
        step_dt = start_dt + timedelta(days=i * 21 + rng.randint(0, 4))
        pull = int((target_rating - cur) * 0.34)
        delta = pull + rng.randint(-55, 75)
        new_r = target_rating if i == contests_n - 1 else max(250, min(2400, cur + delta))
        mx = max(mx, new_r)
        perf = max(300, min(2600, new_r + rng.randint(-140, 160)))
        abc_no = 360 + i * 2
        history.append(
            {
                "contest_name": f"AtCoder Beginner Contest {abc_no}",
                "contest_screen": f"abc{abc_no}.contest.atcoder.jp",
                "rank": max(20, int(6500 * (2500 - perf) / 2200) + rng.randint(-50, 50)),
                "old_rating": cur,
                "new_rating": new_r,
                "performance": perf,
                "end_time": step_dt.isoformat(),
            }
        )
        cur = new_r

    daily_ac: dict[str, int] = {}
    daily_ac_problems: dict[str, list[str]] = {}
    daily_sub: dict[str, int] = {}
    daily_max_diff: dict[str, int] = {}
    diff_count: dict[str, int] = {}
    solved_problems: dict[str, list] = {}
    total_sub = 0
    ac_sub = 0
    solved_7d = 0
    solved_30d = 0

    activity_prob = min(0.42, 0.14 + (target_rating - 600) / 3500.0)
    for day_offset in range(365, -1, -1):
        if rng.random() > activity_prob:
            continue
        dt = REFERENCE_NOW - timedelta(days=day_offset)
        date_str = dt.strftime("%Y-%m-%d")
        n_ac = rng.randint(1, 4)
        n_sub = n_ac + rng.randint(0, 3)
        daily_sub[date_str] = n_sub
        total_sub += n_sub
        ac_sub += n_ac

        day_pkeys: list[str] = []
        day_max = 0
        for _ in range(n_ac):
            abc_no = rng.randint(280, 410)
            letter = rng.choice(["a", "b", "c", "d", "e", "f"])
            pid = f"abc{abc_no}_{letter}"
            raw_diff = int(max(100, min(2600, round(target_rating - 150 + rng.gauss(0, 300)))))
            bucket = str(min(2800, max(800, (raw_diff // 200) * 200)))

            day_pkeys.append(pid)
            day_max = max(day_max, raw_diff)

            if pid not in solved_problems:
                ts = int(dt.timestamp())
                solved_problems[pid] = [ts, raw_diff]
                diff_count[bucket] = diff_count.get(bucket, 0) + 1
                if day_offset <= 7:
                    solved_7d += 1
                if day_offset <= 30:
                    solved_30d += 1

        uniq_pkeys = sorted(set(day_pkeys))
        daily_ac[date_str] = len(uniq_pkeys)
        daily_ac_problems[date_str] = uniq_pkeys
        daily_max_diff[date_str] = day_max

    stats = {
        "total_solved": len(solved_problems),
        "total_submissions": total_sub,
        "ac_submissions": ac_sub,
        "solved_7d": solved_7d,
        "solved_30d": solved_30d,
        "daily_ac": daily_ac,
        "daily_ac_problems": daily_ac_problems,
        "daily_sub": daily_sub,
        "daily_max_diff": daily_max_diff,
        "tags": {},
        "difficulties": diff_count,
        "solved_problems": solved_problems,
    }
    return cur, mx, atcoder_color_from_rating(cur), history, stats


def _add_icpc_contest(
    db: Session,
    rng: random.Random,
    *,
    season: Season,
    slug: str,
    title: str,
    contest_time: datetime,
    participants: list[tuple[User, int]],
    weight: float = 1.0,
    is_rated: bool = True,
    source_type: str = "domjudge",
    total_problems: int = 12,
) -> Contest:
    contest = Contest(
        season_id=season.id,
        slug=slug,
        title=title,
        contest_time=contest_time,
        source_type=source_type,
        weight=weight,
        is_rated=is_rated,
        extra={"scoring_mode": "icpc"},
    )
    db.add(contest)
    db.flush()

    perf_rows: list[tuple[int, int, User]] = []
    for user, skill in participants:
        perf = skill + rng.gauss(0, 145)
        solved = max(1, min(total_problems, int(round((perf - 950) / 145))))
        penalty = solved * rng.randint(42, 95) + rng.randint(5, 60)
        perf_rows.append((solved, penalty, user))

    perf_rows.sort(key=lambda r: (-r[0], r[1], r[2].student_id or ""))

    prev_key: tuple[int, int] | None = None
    cur_rank = 1
    for idx, (solved, penalty, user) in enumerate(perf_rows, start=1):
        key = (solved, penalty)
        if key != prev_key:
            cur_rank = idx
            prev_key = key
        db.add(
            ContestEntry(
                contest_id=contest.id,
                user_id=user.id,
                rank=cur_rank,
                solved=solved,
                penalty=penalty,
                is_rated=is_rated,
                extra={},
            )
        )
    return contest


def _add_ioi_contest(
    db: Session,
    rng: random.Random,
    *,
    season: Season,
    slug: str,
    title: str,
    contest_time: datetime,
    participants: list[tuple[User, int]],
    weight: float = 1.0,
) -> Contest:
    contest = Contest(
        season_id=season.id,
        slug=slug,
        title=title,
        contest_time=contest_time,
        source_type="ioi",
        weight=weight,
        is_rated=True,
        extra={"scoring_mode": "ioi"},
    )
    db.add(contest)
    db.flush()

    rows: list[tuple[float, int, int, User]] = []
    for user, skill in participants:
        perf = skill + rng.gauss(0, 130)
        raw_score = max(40, min(400, int(round((perf - 900) / 3.2 / 5)) * 5))
        solved = raw_score // 100
        penalty = rng.randint(80, 220)
        rows.append((float(raw_score), solved, penalty, user))

    rows.sort(key=lambda r: (-r[0], r[2], r[3].student_id or ""))
    prev_score: float | None = None
    cur_rank = 1
    for idx, (score, solved, penalty, user) in enumerate(rows, start=1):
        if score != prev_score:
            cur_rank = idx
            prev_score = score
        db.add(
            ContestEntry(
                contest_id=contest.id,
                user_id=user.id,
                rank=cur_rank,
                solved=solved,
                penalty=penalty,
                is_rated=True,
                extra={"score": score},
            )
        )
    return contest


def _add_award_contest(
    db: Session,
    rng: random.Random,
    *,
    season: Season,
    slug: str,
    title: str,
    contest_time: datetime,
    participants: list[tuple[User, int]],
    weight: float = 1.2,
) -> Contest:
    contest = Contest(
        season_id=season.id,
        slug=slug,
        title=title,
        contest_time=contest_time,
        source_type="award",
        weight=weight,
        is_rated=True,
        extra={"scoring_mode": "award"},
    )
    db.add(contest)
    db.flush()

    scored = sorted(
        [(skill + rng.gauss(0, 120), user) for user, skill in participants],
        key=lambda x: -x[0],
    )
    n = len(scored)
    gold_cut = max(1, round(n * 0.15))
    silver_cut = max(gold_cut + 1, round(n * 0.40))
    bronze_cut = max(silver_cut + 1, round(n * 0.75))

    tiers: list[tuple[int, str, User]] = []
    for idx, (_, user) in enumerate(scored):
        if idx < gold_cut:
            tiers.append((1, "金奖", user))
        elif idx < silver_cut:
            tiers.append((gold_cut + 1, "银奖", user))
        elif idx < bronze_cut:
            tiers.append((silver_cut + 1, "铜奖", user))
        else:
            tiers.append((bronze_cut + 1, "铁牌/未获奖", user))

    for rank, label, user in tiers:
        db.add(
            ContestEntry(
                contest_id=contest.id,
                user_id=user.id,
                rank=rank,
                solved=0,
                penalty=0,
                is_rated=True,
                extra={"award": label},
            )
        )
    return contest


def _save_mock_scoreboard(contest: Contest) -> None:
    mode = contest.extra["scoring_mode"]
    items = [
        CanonicalStandingItem(
            student_id=entry.user.student_id, name=entry.user.display_name,
            rank=entry.rank, solved=entry.solved, penalty=entry.penalty,
            is_rated=entry.is_rated, **entry.extra,
        )
        for entry in contest.entries
    ]
    if contest.slug in {"mock-2026-r1", "mock-2026-r2"}:
        items.extend([
            CanonicalStandingItem(student_id="2026000901", name="陈未录", solved=6, penalty=320),
            CanonicalStandingItem(student_id="2026000902", name="林待补", solved=4, penalty=245),
        ])
    if contest.slug == "mock-2026-r3":
        items.append(CanonicalStandingItem(student_id=None, name="赵新星", solved=5, penalty=280))
    contest.raw_import_json = CanonicalContestPayload(
        contest_id=contest.slug, title=contest.title, contest_time=contest.contest_time,
        season_id=contest.season_id, source=contest.source_type, scoring_mode=mode,
        weight=contest.weight, is_rated=contest.is_rated,
        standings=normalize_canonical_standings(items, use_explicit_rank=mode == "award", scoring_mode=mode),
    ).model_dump(mode="json")


def _seed_honors(db: Session, users_by_sid: dict[str, User]) -> int:
    """Create purely fictional honor contests and awards across XCPC, GPLT, and Lanqiao."""
    award_count = 0

    def add_contest(
        *,
        category: str,
        subtype: str,
        title: str,
        contest_month: str,
        cutoffs: tuple[int, int, int] | None = None,
    ) -> HonorContest:
        hc = HonorContest(
            category=category,
            subtype=subtype,
            title=title,
            contest_month=contest_month,
            year=int(contest_month[:4]),
            gplt_cutoff_nat1=cutoffs[0] if cutoffs else None,
            gplt_cutoff_nat2=cutoffs[1] if cutoffs else None,
            gplt_cutoff_nat3=cutoffs[2] if cutoffs else None,
        )
        db.add(hc)
        db.flush()
        return hc

    def add_award(hc: HonorContest, member_sids: list[str], **kwargs) -> None:
        nonlocal award_count
        award = HonorAward(honor_contest_id=hc.id, **kwargs)
        db.add(award)
        db.flush()
        for seat, sid in enumerate(member_sids):
            db.add(
                HonorAwardMember(
                    award_id=award.id,
                    user_id=users_by_sid[sid].id,
                    seat_order=seat,
                )
            )
        award_count += 1

    # 1. XCPC 区域赛 (2025 & 2026, includes retired senior member 2023000103)
    reg_2025 = add_contest(
        category="xcpc",
        subtype="regional",
        title="2025 ICPC 亚洲区域赛（示例模拟站 A）",
        contest_month="2025-11",
    )
    add_award(
        reg_2025,
        ["2023000101", "2023000103", "2024000101"],
        award_level="gold",
        team_name="Demo Aurora",
        solved_count=9,
        total_problems=13,
        overall_rank=18,
        total_teams=380,
        official_rank=15,
        official_teams=340,
    )
    add_award(
        reg_2025,
        ["2023000102", "2024000102", "2024000103"],
        award_level="silver",
        team_name="Demo Polaris",
        solved_count=7,
        total_problems=13,
        overall_rank=64,
        total_teams=380,
        official_rank=56,
        official_teams=340,
    )
    add_award(
        reg_2025,
        ["2023000104", "2024000104", "2025000101"],
        award_level="bronze",
        team_name="Demo Comet",
        solved_count=5,
        total_problems=13,
        overall_rank=148,
        total_teams=380,
        official_rank=132,
        official_teams=340,
    )

    reg_2026 = add_contest(
        category="xcpc",
        subtype="regional",
        title="2026 CCPC 区域赛（示例模拟站 B）",
        contest_month="2026-10",
    )
    add_award(
        reg_2026,
        ["2023000101", "2024000101", "2025000101"],
        award_level="gold",
        team_name="Demo Horizon",
        solved_count=10,
        total_problems=13,
        overall_rank=4,
        total_teams=320,
        official_rank=4,
        podium_title="季军",
        official_teams=295,
    )
    add_award(
        reg_2026,
        ["2023000102", "2024000102", "2025000102"],
        award_level="silver",
        team_name="Demo Nebula",
        solved_count=7,
        total_problems=13,
        overall_rank=52,
        total_teams=320,
        official_rank=47,
        official_teams=295,
    )

    # 2. XCPC 邀请赛 & 市赛
    inv_2026 = add_contest(
        category="xcpc",
        subtype="invitational",
        title="2026 CCPC 全国邀请赛（示例模拟站）",
        contest_month="2026-05",
    )
    add_award(
        inv_2026,
        ["2024000101", "2024000102", "2025000101"],
        award_level="gold",
        team_name="Demo Solstice",
        solved_count=9,
        total_problems=12,
        overall_rank=3,
        total_teams=240,
        official_rank=2,
        podium_title="亚军",
        official_teams=220,
    )
    add_award(
        inv_2026,
        ["2024000103", "2024000105", "2025000103"],
        award_level="silver",
        team_name="Demo Orbit",
        solved_count=6,
        total_problems=12,
        overall_rank=41,
        total_teams=240,
        official_rank=36,
        official_teams=220,
    )

    city_2026 = add_contest(
        category="xcpc",
        subtype="city",
        title="2026 上海市大学生程序设计竞赛（模拟数据）",
        contest_month="2026-06",
    )
    add_award(
        city_2026,
        ["2023000101", "2023000102", "2024000101"],
        award_level="gold",
        team_name="Demo Zenith",
        solved_count=10,
        total_problems=12,
        overall_rank=1,
        total_teams=160,
        official_rank=1,
        podium_title="冠军",
        official_teams=145,
    )
    add_award(
        city_2026,
        ["2025000101", "2025000102", "2026000101"],
        award_level="silver",
        team_name="Demo Rising",
        solved_count=7,
        total_problems=12,
        overall_rank=24,
        total_teams=160,
        official_rank=20,
        official_teams=145,
    )
    add_award(
        city_2026,
        ["2025000104", "2026000102", "2026000103"],
        award_level="bronze",
        team_name="Demo Spark",
        solved_count=5,
        total_problems=12,
        overall_rank=66,
        total_teams=160,
        official_rank=58,
        official_teams=145,
    )

    # 3. 天梯赛 (GPLT)
    gplt_2026 = add_contest(
        category="gplt",
        subtype="national",
        title="2026 团体程序设计天梯赛全国总决赛（模拟数据）",
        contest_month="2026-04",
        cutoffs=(245, 205, 165),
    )
    for sid, level, score in [
        ("2023000101", "nat1", 272),
        ("2024000101", "nat1", 256),
        ("2023000102", "nat2", 231),
        ("2024000102", "nat2", 218),
        ("2025000101", "nat2", 212),
        ("2025000102", "nat3", 184),
        ("2024000105", "nat3", 173),
    ]:
        add_award(gplt_2026, [sid], award_level=level, score=score)

    # 4. 蓝桥杯（国赛 + 省赛，展示双行国/省统计）
    lq_nat_2026 = add_contest(
        category="lanqiao",
        subtype="national",
        title="第十七届蓝桥杯全国总决赛（模拟数据）",
        contest_month="2026-06",
    )
    for sid, level, division in [
        ("2024000101", "nat1", "C/C++ A组"),
        ("2025000101", "nat1", "C/C++ B组"),
        ("2024000102", "nat2", "C/C++ A组"),
        ("2025000102", "nat2", "C/C++ B组"),
        ("2024000105", "nat3", "Python A组"),
    ]:
        add_award(lq_nat_2026, [sid], award_level=level, division=division)

    lq_prov_2026 = add_contest(
        category="lanqiao",
        subtype="provincial",
        title="第十七届蓝桥杯上海赛区省赛（模拟数据）",
        contest_month="2026-04",
    )
    for sid, level, division in [
        ("2024000101", "prov1", "C/C++ A组"),
        ("2024000102", "prov1", "C/C++ A组"),
        ("2025000101", "prov1", "C/C++ B组"),
        ("2025000102", "prov1", "C/C++ B组"),
        ("2024000105", "prov1", "Python A组"),
        ("2025000103", "prov2", "C/C++ B组"),
        ("2025000104", "prov2", "Java B组"),
        ("2026000101", "prov2", "C/C++ B组"),
        ("2026000102", "prov3", "C/C++ B组"),
    ]:
        add_award(lq_prov_2026, [sid], award_level=level, division=division)

    return award_count


def _seed_nowcoder(db: Session, user: User, idx: int, skill: int) -> None:
    rng = random.Random(RNG_SEED + idx)
    user.nowcoder_handle = str(900000100 + idx)
    current = skill - 220
    history = []
    for week in range(12):
        delta = rng.randint(-37, 64)
        date = REFERENCE_NOW - timedelta(weeks=11 - week, days=1)
        history.append({
            "contest_id": 900100 + week, "contest_name": f"牛客周赛 Round {163 + week}",
            "rank": rng.randint(50, 1450), "old_rating": current, "new_rating": current + delta,
            "delta": delta, "time": int(date.timestamp()),
        })
        current += delta
    ac = {(REFERENCE_NOW - timedelta(days=i)).date().isoformat(): rng.randint(1, 6)
          for i in range(120) if rng.random() < 0.6}
    submissions = {day: count + rng.randint(0, 5) for day, count in ac.items()}
    db.add(ExternalRating(
        user_id=user.id, platform="nowcoder", handle=user.nowcoder_handle, is_primary=True,
        current_rating=current, max_rating=max(h["new_rating"] for h in history),
        rank_title=nowcoder_rank_from_rating(current), history_json=history, stats_json={
            "nickname": f"星河算法_{idx:02d}", "total_solved": sum(ac.values()),
            "total_submissions": sum(submissions.values()), "daily_sub": submissions,
            "daily_ac": ac, "ac_submissions": sum(ac.values()),
            **{f"solved_{n}d": sum(v for d, v in ac.items()
                                   if d > (REFERENCE_NOW - timedelta(days=n)).date().isoformat()) for n in (7, 30)},
        }, sync_status="ok", synced_at=REFERENCE_NOW,
    ))


def _seed_hydro(db: Session, user: User, idx: int, skill: int) -> None:
    rng = random.Random(RNG_SEED + 700 + idx)
    handle = f"demo_oj_{idx:02d}"
    user.hydro_handle = handle
    now = datetime.now(CN_TZ)
    ac: dict[str, int] = {}
    daily_probs: dict[str, list[str]] = {}
    solved_probs: dict[str, list] = {}
    for day_offset in range(90, -1, -1):
        if rng.random() > min(0.38, 0.14 + (skill - 1100) / 4000.0):
            continue
        dt = now - timedelta(days=day_offset)
        day_str = dt.date().isoformat()
        count = rng.randint(1, 3)
        pkeys = sorted({f"P{1000 + rng.randint(1, 180)}" for _ in range(count)})
        ac[day_str] = len(pkeys)
        daily_probs[day_str] = pkeys
        for pk in pkeys:
            if pk not in solved_probs:
                solved_probs[pk] = [int(dt.timestamp())]
    db.add(ExternalRating(
        user_id=user.id,
        platform="hydro",
        handle=handle,
        is_primary=True,
        current_rating=None,
        max_rating=None,
        rank_title="USSTOJ",
        history_json=[],
        stats_json={
            "total_solved": len(solved_probs),
            "total_submissions": len(solved_probs) * 2,
            "ac_submissions": len(solved_probs),
            "solved_7d": sum(v for d, v in ac.items() if d >= (now - timedelta(days=7)).date().isoformat()),
            "solved_30d": sum(v for d, v in ac.items() if d >= (now - timedelta(days=30)).date().isoformat()),
            "daily_ac": ac,
            "daily_ac_problems": daily_probs,
            "solved_problems": solved_probs,
        },
        sync_status="ok",
        synced_at=now,
    ))


def _seed_problems_and_sheets(
    db: Session,
    users_by_sid: dict[str, User],
    skills_by_sid: dict[str, int],
) -> tuple[int, int, int]:
    """Seed multi-platform curated problems, realistic member solves, and problem sheets."""
    rng = random.Random(RNG_SEED + 9001)
    now = datetime.now(CN_TZ).replace(microsecond=0)
    admin = db.scalar(select(User).where(User.role == "admin"))
    admin_id = admin.id if admin else None

    # Tuple: (platform, problem_key, title, url, contest_id, official_diff, official_score, manual_diff, tags)
    problem_specs: list[tuple[str, str, str, str, str | None, int | None, int | None, int | None, list[str]]] = [
        # USSTOJ (Hydro)
        ("hydro", "P1001", "校赛热身：区间求和与差分", "http://10.16.2.20:8080/p/P1001", None, None, None, 1400, ["基础", "前缀和"]),
        ("hydro", "P1004", "集训队排班贪心", "http://10.16.2.20:8080/p/P1004", None, None, None, 1600, ["贪心", "排序"]),
        ("hydro", "P1008", "校园导航最短路径", "http://10.16.2.20:8080/p/P1008", None, None, None, 1700, ["图论", "最短路"]),
        ("hydro", "P1012", "矩阵快速幂与递推", "http://10.16.2.20:8080/p/P1012", None, None, None, 1850, ["数学", "矩阵"]),
        ("hydro", "P1019", "树上路径异或查询", "http://10.16.2.20:8080/p/P1019", None, None, None, 2000, ["树", "数据结构"]),
        ("hydro", "P1026", "简单通信题（两轮编解码）", "http://10.16.2.20:8080/p/P1026", None, None, None, 2100, ["构造", "通信"]),
        ("hydro", "P1035", "动态维护区间最大子段和", "http://10.16.2.20:8080/p/P1035", None, None, None, 2200, ["线段树", "数据结构"]),
        ("hydro", "P1052", "蓝桥杯校选：子串统计", "http://10.16.2.20:8080/p/P1052", None, None, None, 1650, ["蓝桥杯", "字符串"]),
        ("hydro", "P1056", "蓝桥杯校选：状态压缩旅行", "http://10.16.2.20:8080/p/P1056", None, None, None, 1900, ["蓝桥杯", "状压DP"]),
        ("hydro", "P1061", "蓝桥杯校选：树上背包优化", "http://10.16.2.20:8080/p/P1061", None, None, None, None, ["蓝桥杯", "树形DP"]),
        ("hydro", "P2616", "蓝桥杯省赛：日期与周期枚举", "http://10.16.2.20:8080/p/P2616", None, None, None, 1500, ["蓝桥杯", "模拟"]),
        ("hydro", "P2624", "蓝桥杯国赛：双指针与滑窗", "http://10.16.2.20:8080/p/P2624", None, None, None, None, ["蓝桥杯", "双指针"]),
        ("hydro", "P1066", "NCPC 2024：几何凸包校验", "http://10.16.2.20:8080/p/P1066", None, None, None, 2400, ["计算几何", "ICPC"]),
        # Codeforces
        ("codeforces", "1900C", "Anji's Binary Tree", "https://codeforces.com/problemset/problem/1900/C", "1900", 1300, None, None, ["dfs and similar", "dp", "trees"]),
        ("codeforces", "1920C", "Partitioning the Array", "https://codeforces.com/problemset/problem/1920/C", "1920", 1600, None, None, ["math", "number theory"]),
        ("codeforces", "1955E", "Long Inversions", "https://codeforces.com/problemset/problem/1955/E", "1955", 1700, None, None, ["greedy", "data structures"]),
        ("codeforces", "1985G", "D-Function", "https://codeforces.com/problemset/problem/1985/G", "1985", 1600, None, None, ["combinatorics", "math"]),
        ("codeforces", "1996F", "Bomb", "https://codeforces.com/problemset/problem/1996/F", "1996", 1900, None, None, ["binary search", "greedy"]),
        ("codeforces", "2009F", "Firefly's Queries", "https://codeforces.com/problemset/problem/2009/F", "2009", 1700, None, None, ["implementation", "math"]),
        ("codeforces", "2025D", "Attribute Checks", "https://codeforces.com/problemset/problem/2025/D", "2025", 1800, None, None, ["dp", "data structures"]),
        ("codeforces", "2033F", "Kosuke's Sloth", "https://codeforces.com/problemset/problem/2033/F", "2033", 1800, None, None, ["math", "number theory"]),
        ("codeforces", "2044G1", "Medium Demon Problem (easy)", "https://codeforces.com/problemset/problem/2044/G1", "2044", 1700, None, None, ["graphs", "trees"]),
        ("codeforces", "1857G", "Counting Graphs", "https://codeforces.com/problemset/problem/1857/G", "1857", 2000, None, None, ["dsu", "graphs", "combinatorics"]),
        ("codeforces", "1974G", "Money Buys Less Happiness Now", "https://codeforces.com/problemset/problem/1974/G", "1974", 2100, None, None, ["greedy", "data structures"]),
        ("codeforces", "1946E", "Girl Permutation", "https://codeforces.com/problemset/problem/1946/E", "1946", 2200, None, None, ["combinatorics", "math"]),
        ("codeforces", "1919F1", "Wine Factory (Easy Version)", "https://codeforces.com/problemset/problem/1919/F1", "1919", 2400, None, None, ["data structures", "dp"]),
        # AtCoder (official score scale: 450->0.1, 550->0.3, 625->0.4, 750->0.5)
        ("atcoder", "abc350_d", "New Friends", "https://atcoder.jp/contests/abc350/tasks/abc350_d", "abc350", None, 400, None, ["dsu", "graphs"]),
        ("atcoder", "abc350_e", "Toward 0", "https://atcoder.jp/contests/abc350/tasks/abc350_e", "abc350", None, 475, None, ["dp", "expected value"]),
        ("atcoder", "abc362_e", "Count Arithmetic Subsequences", "https://atcoder.jp/contests/abc362/tasks/abc362_e", "abc362", None, 500, None, ["dp"]),
        ("atcoder", "abc370_e", "Avoid K Partition", "https://atcoder.jp/contests/abc370/tasks/abc370_e", "abc370", None, 525, None, ["dp", "prefix sum"]),
        ("atcoder", "abc375_f", "Road Closed", "https://atcoder.jp/contests/abc375/tasks/abc375_f", "abc375", None, 550, None, ["graphs", "shortest path"]),
        ("atcoder", "abc380_f", "Exchange Game", "https://atcoder.jp/contests/abc380/tasks/abc380_f", "abc380", None, 600, None, ["bitmask dp", "game"]),
        ("atcoder", "abc385_g", "Counting Buildings", "https://atcoder.jp/contests/abc385/tasks/abc385_g", "abc385", None, 625, None, ["combinatorics", "ntt"]),
        ("atcoder", "arc178_c", "Sum of Abs 2", "https://atcoder.jp/contests/arc178/tasks/arc178_c", "arc178", None, 650, None, ["dp", "math"]),
        ("atcoder", "arc180_d", "Division into 3", "https://atcoder.jp/contests/arc180/tasks/arc180_d", "arc180", None, 750, None, ["segment tree", "greedy"]),
        # NowCoder
        ("nowcoder", "274123", "小红的树上染色方案", "https://ac.nowcoder.com/acm/problem/274123", None, 1600, None, None, ["树", "DP"]),
        ("nowcoder", "275410", "区间反转与最长连续段", "https://ac.nowcoder.com/acm/problem/275410", None, 1800, None, None, ["线段树", "模拟"]),
        ("nowcoder", "278902", "蓝桥模拟：矩阵子块和", "https://ac.nowcoder.com/acm/problem/278902", None, None, None, 1750, ["前缀和", "蓝桥杯"]),
        ("nowcoder", "281330", "多源 BFS 与分层图", "https://ac.nowcoder.com/acm/problem/281330", None, 2000, None, None, ["图论", "BFS"]),
    ]

    problems_by_key: dict[tuple[str, str], Problem] = {}
    for platform, pkey, title, url, cid, off_diff, off_score, man_diff, tags in problem_specs:
        prob = Problem(
            platform=platform,
            problem_key=pkey,
            title=title,
            url=url,
            contest_external_id=cid,
            official_difficulty=off_diff,
            official_score=off_score,
            manual_difficulty=man_diff,
            manual_difficulty_by=admin_id if man_diff is not None else None,
            manual_difficulty_at=now - timedelta(days=5) if man_diff is not None else None,
            tags_json=tags,
            meta_synced_at=now,
        )
        db.add(prob)
        problems_by_key[(platform, pkey)] = prob

    db.flush()

    # Seed realistic UserProblemSolve rows across active members so both single-problem
    # 0.1-step practice points (today / this week / season) and sheet progress bars populate nicely.
    solve_count = 0
    all_probs = list(problems_by_key.values())
    for sid, user in users_by_sid.items():
        if not user.is_active:
            continue
        skill = skills_by_sid[sid]
        today_budget = 2 if skill >= 1650 else 1
        today_used = 0
        for idx_p, prob in enumerate(all_probs):
            # Skip platform if member has no handle bound for that platform
            if prob.platform == "codeforces" and not user.cf_handle:
                continue
            if prob.platform == "atcoder" and not user.atcoder_handle:
                continue
            if prob.platform == "nowcoder" and not user.nowcoder_handle:
                continue
            if prob.platform == "hydro" and not user.hydro_handle:
                continue

            est_diff = prob.manual_difficulty or prob.official_difficulty or (
                1200 + (prob.official_score - 300) * 3 if prob.official_score else 1600
            )
            solve_prob = max(0.08, min(0.88, 0.58 + (skill - est_diff) / 900.0))
            if rng.random() > solve_prob:
                continue

            if today_used < today_budget and est_diff >= 1600 and idx_p % 5 == 0:
                ac_at = now - timedelta(minutes=rng.randint(15, 240))
                today_used += 1
            elif idx_p == 0 and rng.random() < 0.35:
                # Pre-season AC (still marks solved on sheet, but excluded from 2026 season points)
                ac_at = datetime(2026, 8, rng.randint(5, 25), 15, 30, tzinfo=CN_TZ)
            else:
                days_ago = rng.randint(1, 35)
                ac_at = now - timedelta(days=days_ago, hours=rng.randint(1, 14), minutes=rng.randint(0, 59))

            handle = (
                user.cf_handle if prob.platform == "codeforces"
                else user.atcoder_handle if prob.platform == "atcoder"
                else user.nowcoder_handle if prob.platform == "nowcoder"
                else user.hydro_handle
            )
            db.add(UserProblemSolve(
                user_id=user.id,
                platform=prob.platform,
                problem_key=prob.problem_key,
                first_ac_at=ac_at,
                source_handle=handle,
                synced_at=now,
            ))
            solve_count += 1

    # Seed 3 published sheets + 1 draft sheet
    sheet_specs = [
        dict(
            slug="2026-freshman-foundation",
            title="2026 集训队基础入门题单",
            summary="面向新生与基础巩固，涵盖模拟、贪心、二分与基础图论，穿插 USSTOJ / CF / AtCoder / 牛客精选。",
            description_md="建议按章节顺序刷题。校内 USSTOJ 题目点击即可直接跳转做题，提交 AC 后同步账号即可自动点亮进度与计算 0.1 分单题训练分。",
            tags=["基础", "新生", "贪心", "图论"],
            sort_order=1,
            is_published=True,
            items=[
                ("一、校内热身与模拟", "hydro", "P1001", "差分模板，注意开 long long"),
                ("一、校内热身与模拟", "codeforces", "1900C", "二叉树基础 DFS，适合热身"),
                ("一、校内热身与模拟", "hydro", "P1004", "经典排序贪心，已手动定级 1600（+0.1）"),
                ("一、校内热身与模拟", "atcoder", "abc350_d", "并查集连通块计数"),
                ("二、二分与贪心策略", "codeforces", "1920C", "数论同余 + 枚举因数"),
                ("二、二分与贪心策略", "codeforces", "1955E", "差分维护翻转状态"),
                ("二、二分与贪心策略", "codeforces", "1985G", "数位进位性质 + 快速幂"),
                ("二、二分与贪心策略", "codeforces", "1996F", "二分阈值 + 等差数列求和"),
                ("三、基础搜索与最短路", "hydro", "P1008", "Dijkstra 模板，注意重边"),
                ("三、基础搜索与最短路", "atcoder", "abc375_f", "倒序加边 + Floyd（Score 550 → +0.3）"),
                ("三、基础搜索与最短路", "nowcoder", "281330", "分层图最短路经典建模"),
            ],
        ),
        dict(
            slug="dp-and-ds-core",
            title="动态规划与数据结构进阶",
            summary="针对 1700–2400 分段强化训练：状态压缩 DP、期望 DP、线段树与离线查询。",
            description_md="本题单大部分题目位于 1800+ 分段，完成后可稳定获得 0.3 ~ 0.5 单题训练分（若题目属于本赛季有效线上赛，则自动互斥不重复计分）。",
            tags=["DP", "数据结构", "进阶"],
            sort_order=2,
            is_published=True,
            items=[
                ("一、DP 建模与优化", "atcoder", "abc350_e", "记忆化期望 DP（Score 475 → +0.1）"),
                ("一、DP 建模与优化", "atcoder", "abc362_e", "公差状态转移"),
                ("一、DP 建模与优化", "atcoder", "abc370_e", "前缀和哈希优化 DP"),
                ("一、DP 建模与优化", "codeforces", "2025D", "差分优化二维状态"),
                ("一、DP 建模与优化", "atcoder", "abc380_f", "三进制状压博弈 DP（Score 600 → +0.3）"),
                ("二、树上与组合进阶", "nowcoder", "274123", "基础树形 DP 计数"),
                ("二、树上与组合进阶", "codeforces", "1857G", "按边权排序 + 并查集合并（2000 → +0.4）"),
                ("二、树上与组合进阶", "atcoder", "arc178_c", "完全背包转化（Score 650 → +0.4）"),
                ("二、树上与组合进阶", "codeforces", "1946E", "前后缀最大值组合计数"),
                ("三、线段树与高压数据结构", "hydro", "P1019", "树链剖分 / 欧拉序 + 异或"),
                ("三、线段树与高压数据结构", "hydro", "P1035", "GSS 经典线段树维护四元组"),
                ("三、线段树与高压数据结构", "atcoder", "arc180_d", "分情况讨论 + 线段树（Score 750 → +0.5）"),
                ("三、线段树与高压数据结构", "codeforces", "1919F1", "线段树维护分段线性函数（2400 → +0.5）"),
            ],
        ),
        dict(
            slug="lanqiao-and-school-sprint",
            title="蓝桥杯 & 校赛真题精选",
            summary="汇总 USSTOJ 校内历年蓝桥杯选拔赛与新生赛高频考点，含未定级题目示例供教练内联标定。",
            description_md="重点覆盖省赛 / 国赛高频模拟、双指针、状压与树形背包。标有「未定级」的题目可由管理员直接在题单页点击设定 CF 标尺难度。",
            tags=["蓝桥杯", "校赛", "USSTOJ"],
            sort_order=3,
            is_published=True,
            items=[
                ("一、历年校内选拔精选", "hydro", "P2616", "蓝桥杯日期枚举防坑指南"),
                ("一、历年校内选拔精选", "hydro", "P1052", "字符串哈希 / KMP 均可"),
                ("一、历年校内选拔精选", "hydro", "P1012", "矩阵快速幂求第 N 项"),
                ("一、历年校内选拔精选", "nowcoder", "278902", "二维前缀和枚举"),
                ("二、蓝桥杯高频压轴", "hydro", "P1056", "N <= 20 状压 DP 模板"),
                ("二、蓝桥杯高频压轴", "hydro", "P1061", "未定级示例：管理员可直接在页面内联定级"),
                ("二、蓝桥杯高频压轴", "hydro", "P2624", "未定级示例：滑动窗口维护频次"),
                ("二、蓝桥杯高频压轴", "nowcoder", "275410", "线段树维护 01 翻转"),
            ],
        ),
        dict(
            slug="winter-regional-draft",
            title="寒假区域赛模拟补题（草稿）",
            summary="尚未发布的内部草稿题单，用于演示管理员「包含草稿」筛选与发布前编辑。",
            description_md="仅管理员可见，整理完题解备注后再勾选「发布题单」。",
            tags=["区域赛", "草稿"],
            sort_order=4,
            is_published=False,
            items=[
                ("模拟赛补题", "hydro", "P1026", "校内两轮通信题机制演示"),
                ("模拟赛补题", "hydro", "P1066", "NCPC 2024 几何压轴（2400 → +0.5）"),
                ("模拟赛补题", "codeforces", "1974G", "反悔贪心模板"),
                ("模拟赛补题", "codeforces", "2033F", "斐波那契循环节"),
                ("模拟赛补题", "atcoder", "abc385_g", "第一类斯特林数 / 分治 NTT"),
            ],
        ),
    ]

    for spec in sheet_specs:
        sheet = ProblemSheet(
            slug=spec["slug"],
            title=spec["title"],
            summary=spec["summary"],
            description_md=spec["description_md"],
            tags_json=spec["tags"],
            sort_order=spec["sort_order"],
            is_published=spec["is_published"],
            created_by=admin_id,
        )
        db.add(sheet)
        db.flush()
        for order_idx, (sec_name, platform, pkey, note) in enumerate(spec["items"]):
            prob = problems_by_key[(platform, pkey)]
            db.add(ProblemSheetItem(
                sheet_id=sheet.id,
                problem_id=prob.id,
                section_name=sec_name,
                sort_order=order_idx,
                note=note,
            ))

    db.flush()
    return len(problems_by_key), solve_count, len(sheet_specs)


def _seed_calendar(db: Session) -> None:
    now = datetime.now(CN_TZ).replace(second=0, microsecond=0)
    db.add(UpcomingOfflineContest(
        title="2026 冬季集训队线下周赛 #8", location="图文信息中心 402 机房",
        start_time=(now + timedelta(days=3)).replace(hour=14, minute=0),
    ))
    schedule = [
        ("codeforces", "2297", "Codeforces Round 1141 (Div. 2)", "2298", "Codeforces Round 1142 (Div. 3)", 7200, ["A", "B", "C", "D1", "D2", "E", "F"]),
        ("atcoder", "abc488", "AtCoder Beginner Contest 488", "abc489", "AtCoder Beginner Contest 489", 6000, ["A", "B", "C", "D", "E", "F", "G"]),
        ("nowcoder", "900111", "牛客周赛 Round 174", "900112", "牛客周赛 Round 175", 7200, ["A", "B", "C", "D", "E", "F"]),
        ("codeforces", "2295", "Codeforces Global Round 31 (Div. 1 + Div. 2)", None, None, 9000, ["A", "B", "C", "D", "E", "F", "G"]),
        ("atcoder", "arc208", "AtCoder Regular Contest 208 (Div. 1)", None, None, 7200, ["A", "B", "C", "D", "E"]),
        ("atcoder", "arc207", "AtCoder Regular Contest 207 (Div. 2)", None, None, 7200, ["A", "B", "C", "D", "E"]),
        ("nowcoder", "900105", "牛客小白月赛 128", None, None, 7200, ["A", "B", "C", "D", "E", "F"]),
        ("atcoder", "agc072", "AtCoder Grand Contest 072", None, None, 9000, ["A", "B", "C", "D", "E", "F"]),
        ("nowcoder", "900100", "2026 牛客寒假算法基础集训营 1", None, None, 18000, ["A", "B", "C", "D", "E", "F", "G"]),
    ]
    titles = ["Lost Cards", "Binary Garden", "Longest Walk", "Flip the Grid", "Tree Queries", "Colorful Paths", "Min Cost"]
    for day, (platform, cid, title, future_id, future_title, duration, prob_indices) in enumerate(schedule, 1):
        base = URLS[platform]
        if future_id and future_title:
            db.add(ExternalContest(
                platform=platform, external_id=future_id, title=future_title, phase="BEFORE",
                start_time=(now + timedelta(days=day)).replace(hour=19 + (day % 3), minute=0),
                duration_seconds=duration, url=f"{base}/{future_id}", extra={"mock": True},
            ))
        problems = []
        for i, index in enumerate(prob_indices):
            pid = f"{cid}_{index.lower()}" if platform == "atcoder" else f"{cid}{index}"
            suffix = {"atcoder": f"tasks/{pid}", "codeforces": f"problem/{index}", "nowcoder": index}[platform]
            problems.append(dict(index=index, problem_id=pid, title=titles[i % len(titles)], url=f"{base}/{cid}/{suffix}",
                                 points=(i + 1) * 100, rating=800 + i * 250 if platform != "nowcoder" else None))
        contest_start = now - timedelta(days=day * 2 - 1)
        start_epoch = int(contest_start.timestamp())
        contest = ExternalContest(
            platform=platform, external_id=cid, title=title, phase="FINISHED", start_time=contest_start,
            duration_seconds=duration, url=f"{base}/{cid}", problems_json=problems,
            standings_synced_at=now, extra={"mock": True},
        )
        db.add(contest)
        db.flush()
        accounts = db.scalars(
            select(ExternalRating).join(User).where(
                User.is_active.is_(True), ExternalRating.platform == platform, ExternalRating.is_primary.is_(True),
            ).order_by(ExternalRating.current_rating.desc(), User.id).limit(14)
        )
        results = []
        for place, account in enumerate(accounts, 1):
            max_s = len(problems)
            solved = max(1, min(max_s, max_s - 1 - (place - 1) // 3))
            cells = {}
            for i, p in enumerate(problems):
                status = "ac" if i < solved else "upsolved" if i == solved and place % 2 else "wa" if i == solved else "none"
                elapsed = 150 + i * 835 + place * 49 if status == "ac" else None
                ac_time = (
                    start_epoch + elapsed
                    if status == "ac" and elapsed is not None
                    else (min(int(now.timestamp()), start_epoch + duration + 18 * 3600) if status == "upsolved" else None)
                )
                cells[p["index"]] = {
                    "status": status, "wrong_count": (i + place) % 3 if status == "ac" else int(status != "none"),
                    "time_seconds": elapsed, "ac_time": ac_time,
                    "points": p["points"] if status == "ac" else 0, "first_blood": place == 1 and i == 0,
                }
            delta = 52 - place * 7
            results.append(ExternalContestResult(
                contest_id=contest.id, user_id=account.user_id, handle=account.handle,
                handle_display=account.stats_json.get("nickname"), global_rank=place * 87 + day,
                solved_count=solved, points=sum(c["points"] for c in cells.values()),
                penalty_seconds=sum((c["time_seconds"] or 0) + 300 * c["wrong_count"]
                                    for c in cells.values() if c["status"] == "ac"),
                old_rating=account.current_rating - delta, new_rating=account.current_rating, rating_delta=delta,
                performance=account.current_rating + delta * 3 if platform == "atcoder" else None,
                problems_json=cells,
            ))
        db.add_all(rank_results(results))


def seed_mock_data(*, reset: bool = False) -> None:
    rng = random.Random(RNG_SEED)

    with SessionLocal() as db:
        existing_members = db.scalar(select(func.count(User.id)).where(User.role == "member")) or 0
        existing_contests = db.scalar(select(func.count(Contest.id))) or 0
        if (existing_members > 0 or existing_contests > 0) and not reset:
            print(
                f"Refusing to overwrite existing data ({existing_members} members, {existing_contests} contests). "
                "Pass --reset to wipe and re-seed mock data."
            )
            sys.exit(1)

        if reset:
            db.execute(
                text(
                    "TRUNCATE TABLE problem_sheet_items, problem_sheets, user_problem_solves, problems, "
                    "upcoming_offline_contests, external_contest_results, external_contests, "
                    "season_practice_ratings, season_leaderboard_snapshots, user_avatars, "
                    "honor_award_members, honor_awards, honor_contests, "
                    "external_ratings, season_ratings, rating_history, "
                    "contest_entries, contests, seasons, system_settings, users RESTART IDENTITY CASCADE"
                )
            )
            db.commit()

    # Bootstrap sole super-admin account using configured env settings.
    bootstrap_initial_data()

    with SessionLocal() as db:
        # Remove bootstrap empty season so we create clean ordered archived + current seasons.
        default_seasons = db.scalars(select(Season)).all()
        for s in default_seasons:
            db.delete(s)
        db.flush()

        # 1. Create fictional members (all start active during 2025 archived season).
        pw_hash = hash_password(DEMO_MEMBER_PASSWORD)
        users_by_sid: dict[str, User] = {}
        skills_by_sid: dict[str, int] = {}
        retire_sids: list[str] = []

        for idx, (sid, name, grade, skill, active_now, has_avatar, cf_base, ac_base, extra_cf) in enumerate(
            MOCK_MEMBERS, start=1
        ):
            cf_primary = f"demo_cf_{idx:02d}" if cf_base is not None else None
            ac_primary = f"demo_ac_{idx:02d}" if ac_base is not None else None

            user = User(
                username=sid,
                student_id=sid,
                display_name=name,
                grade=grade,
                password_hash=pw_hash,
                role="member",
                is_active=True,  # retired members are deactivated AFTER freezing 2025 archive
                cf_handle=cf_primary,
                atcoder_handle=ac_primary,
                avatar_version=1 if has_avatar else 0,
                extra={"mock": True},
            )
            db.add(user)
            db.flush()

            users_by_sid[sid] = user
            skills_by_sid[sid] = skill
            if not active_now:
                retire_sids.append(sid)

            if has_avatar:
                db.add(
                    UserAvatar(
                        user_id=user.id,
                        content_type="image/png",
                        data=_make_procedural_png(idx - 1),
                        updated_at=REFERENCE_NOW,
                    )
                )

            if idx <= 18:
                _seed_nowcoder(db, user, idx, skill)

            if idx <= 20:
                _seed_hydro(db, user, idx, skill)

            if cf_primary is not None and cf_base is not None:
                cur, mx, title, hist, stats = _build_cf_mock_payload(rng, cf_base, idx, is_secondary=False)
                db.add(
                    ExternalRating(
                        user_id=user.id,
                        platform="codeforces",
                        handle=cf_primary,
                        is_primary=True,
                        current_rating=cur,
                        max_rating=mx,
                        rank_title=title,
                        history_json=hist,
                        stats_json=stats,
                        sync_status="ok",
                        synced_at=REFERENCE_NOW,
                    )
                )
                if extra_cf:
                    alt_cur, alt_mx, alt_title, alt_hist, alt_stats = _build_cf_mock_payload(
                        rng, max(1200, cf_base - 180), idx + 50, is_secondary=True
                    )
                    db.add(
                        ExternalRating(
                            user_id=user.id,
                            platform="codeforces",
                            handle=f"demo_cf_{idx:02d}_alt",
                            is_primary=False,
                            current_rating=alt_cur,
                            max_rating=alt_mx,
                            rank_title=alt_title,
                            history_json=alt_hist,
                            stats_json=alt_stats,
                            sync_status="ok",
                            synced_at=REFERENCE_NOW,
                        )
                    )

            if ac_primary is not None and ac_base is not None:
                cur, mx, color, hist, stats = _build_atcoder_mock_payload(rng, ac_base)
                db.add(
                    ExternalRating(
                        user_id=user.id,
                        platform="atcoder",
                        handle=ac_primary,
                        is_primary=True,
                        current_rating=cur,
                        max_rating=mx,
                        rank_title=color,
                        history_json=hist,
                        stats_json=stats,
                        sync_status="ok",
                        synced_at=REFERENCE_NOW,
                    )
                )

        db.flush()

        # 2. Archived Season (2025 秋季集训赛季) — only 2023/2024/2025 grades participated.
        season_2025 = Season(
            name="2025 秋季集训赛季",
            is_current=False,
            initial_rating=1400,
            algorithm="elo_mmr",
            algorithm_config=dict(DEFAULT_ELO_CONFIG),
            start_at=datetime(2025, 9, 1, 0, 0, tzinfo=CN_TZ),
            end_at=datetime(2025, 12, 31, 23, 59, tzinfo=CN_TZ),
            created_at=datetime(2025, 9, 1, 10, 0, tzinfo=CN_TZ),
        )
        db.add(season_2025)
        db.flush()

        s2025_pool = [
            (u, skills_by_sid[sid])
            for sid, u in users_by_sid.items()
            if u.grade in ("2023级", "2024级", "2025级")
        ]

        s2025_schedule = [
            ("mock-2025-r1", "2025 秋季排位赛 #1", datetime(2025, 9, 20, 14, 0, tzinfo=CN_TZ), "icpc", 1.0),
            ("mock-2025-r2", "2025 秋季排位赛 #2", datetime(2025, 10, 11, 14, 0, tzinfo=CN_TZ), "icpc", 1.0),
            ("mock-2025-r3", "2025 期中 IOI 制测试赛", datetime(2025, 11, 1, 14, 0, tzinfo=CN_TZ), "ioi", 1.2),
            ("mock-2025-r4", "2025 秋季排位赛 #4", datetime(2025, 11, 22, 14, 0, tzinfo=CN_TZ), "icpc", 1.0),
            ("mock-2025-r5", "2025 赛季收官选拔赛", datetime(2025, 12, 13, 14, 0, tzinfo=CN_TZ), "icpc", 1.5),
        ]
        for slug, title, ctime, mode, weight in s2025_schedule:
            present = [p for p in s2025_pool if rng.random() < 0.88]
            if len(present) < 8:
                present = s2025_pool
            if mode == "ioi":
                _add_ioi_contest(
                    db, rng, season=season_2025, slug=slug, title=title, contest_time=ctime,
                    participants=present, weight=weight,
                )
            else:
                _add_icpc_contest(
                    db, rng, season=season_2025, slug=slug, title=title, contest_time=ctime,
                    participants=present, weight=weight,
                )

        db.flush()
        recalculate_season(db, season_2025.id)
        # Freeze 2025 leaderboard snapshot BEFORE retiring 2023 seniors (and excluding 2026 freshmen).
        # Temporarily mark 2026 freshmen inactive for the 2025 snapshot so the archive only captures 2025 roster.
        for sid, u in users_by_sid.items():
            if u.grade == "2026级":
                u.is_active = False
        db.flush()
        frozen_count = freeze_season_leaderboard(db, season_2025)
        for sid, u in users_by_sid.items():
            if u.grade == "2026级":
                u.is_active = True

        # Now retire the 2 seniors for the current 2026 season.
        for sid in retire_sids:
            users_by_sid[sid].is_active = False
        db.flush()

        # 3. Current Active Season (2026 秋季新生训练赛)
        season_2026 = Season(
            name="2026 秋季新生训练赛",
            is_current=True,
            initial_rating=1400,
            algorithm="elo_mmr",
            algorithm_config=dict(DEFAULT_ELO_CONFIG),
            start_at=datetime(2026, 9, 1, 0, 0, tzinfo=CN_TZ),
            end_at=None,
            created_at=datetime(2026, 9, 1, 10, 0, tzinfo=CN_TZ),
        )
        db.add(season_2026)
        db.flush()

        s2026_pool = [
            (u, skills_by_sid[sid])
            for sid, u in users_by_sid.items()
            if u.is_active
        ]

        s2026_schedule = [
            ("mock-2026-warmup", "2026 秋季热身赛（不计分）", datetime(2026, 9, 12, 14, 0, tzinfo=CN_TZ), "unrated", 1.0),
            ("mock-2026-r1", "2026 秋季训练赛 #1（DOMjudge）", datetime(2026, 9, 26, 14, 0, tzinfo=CN_TZ), "icpc", 1.0),
            ("mock-2026-r2", "2026 秋季训练赛 #2（国庆加练）", datetime(2026, 10, 10, 14, 0, tzinfo=CN_TZ), "icpc", 0.8),
            ("mock-2026-r3", "2026 秋季训练赛 #3（区域赛模拟）", datetime(2026, 10, 24, 14, 0, tzinfo=CN_TZ), "icpc", 1.2),
            ("mock-2026-ioi", "2026 秋季 IOI 赛制专题赛", datetime(2026, 11, 7, 14, 0, tzinfo=CN_TZ), "ioi", 1.0),
            ("mock-2026-award", "2026 校级程序设计竞赛（奖项分档）", datetime(2026, 11, 21, 13, 30, tzinfo=CN_TZ), "award", 1.2),
            ("mock-2026-r6", "2026 秋季训练赛 #6（综合选拔）", datetime(2026, 12, 5, 14, 0, tzinfo=CN_TZ), "icpc", 1.0),
            ("mock-2026-r7", "2026 冬季积分排位赛（高权重）", datetime(2026, 12, 12, 14, 0, tzinfo=CN_TZ), "icpc", 1.5),
        ]

        for slug, title, ctime, mode, weight in s2026_schedule:
            present = [p for p in s2026_pool if rng.random() < 0.86]
            if len(present) < 12:
                present = s2026_pool
            if mode == "unrated":
                contest = _add_icpc_contest(
                    db, rng, season=season_2026, slug=slug, title=title, contest_time=ctime,
                    participants=present, weight=weight, is_rated=False, source_type="excel",
                )
            elif mode == "ioi":
                contest = _add_ioi_contest(
                    db, rng, season=season_2026, slug=slug, title=title, contest_time=ctime,
                    participants=present, weight=weight,
                )
            elif mode == "award":
                contest = _add_award_contest(
                    db, rng, season=season_2026, slug=slug, title=title, contest_time=ctime,
                    participants=present, weight=weight,
                )
            else:
                contest = _add_icpc_contest(
                    db, rng, season=season_2026, slug=slug, title=title, contest_time=ctime,
                    participants=present, weight=weight,
                )

            db.flush()
            _save_mock_scoreboard(contest)

        db.flush()
        s2026_records = recalculate_season(db, season_2026.id)

        # 4. Seed Honors Wall, Online Contests, Problems & Sheets, and Practice Ratings
        awards_count = _seed_honors(db, users_by_sid)
        _seed_calendar(db)
        problems_count, solves_count, sheets_count = _seed_problems_and_sheets(
            db, users_by_sid, skills_by_sid
        )
        practice_users = recalculate_season_practice_ratings(db)

        db.commit()

    print("Mock data seeded successfully!")
    print(f"  - Members: {len(MOCK_MEMBERS)} ({len(MOCK_MEMBERS) - len(retire_sids)} active, {len(retire_sids)} retired)")
    print(f"  - Member demo password: {DEMO_MEMBER_PASSWORD}")
    print(f"  - Archived season: 2025 秋季集训赛季 (5 contests, frozen snapshot={frozen_count} rows)")
    print(f"  - Active season:   2026 秋季新生训练赛 (8 contests, {s2026_records} rating history rows, {practice_users} users with practice rating)")
    print(f"  - Honors wall:     {awards_count} awards across XCPC / GPLT / Lanqiao")
    print(f"  - Problem sheets:  {sheets_count} sheets (3 published + 1 draft), {problems_count} curated problems, {solves_count} member solves")


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed deterministic zero-PII mock data.")
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Truncate all tables before seeding (USE ONLY ON LOCAL/DEV DATABASES).",
    )
    args = parser.parse_args()
    seed_mock_data(reset=args.reset)


if __name__ == "__main__":
    main()
