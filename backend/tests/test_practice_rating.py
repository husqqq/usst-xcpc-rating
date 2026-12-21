"""Season practice rules, PostgreSQL persistence, public and administrative APIs."""
from datetime import datetime, timedelta, timezone

import httpx
import pytest
from sqlalchemy import select

from app import practice_rating_service as practice
from app.database import SessionLocal
from app.models import (
    ExternalContest, ExternalContestResult, SeasonPracticeRating, SeasonRating, User, utcnow,
)
from app.platforms import online_contests_service as sync
from app.platforms.online_standings import rank_results
from app.schemas import PracticeRatingConfig

START = datetime(2025, 12, 28, 15, tzinfo=timezone.utc)
CONFIG = "/api/admin/practice-rating/config"
RECALC = "/api/admin/practice-rating/recalculate"
PROFILE = "/api/users/2026010002"


@pytest.mark.parametrize("platform,cid,title,tier", [
    ("codeforces", "1", "Round (Div.1)", "cf_div1"),
    ("codeforces", "1", "Div.1 + Div. 2", "cf_div1_div2"),
    ("codeforces", "1", "Global Round", "cf_div1_div2"),
    ("codeforces", "1", "Educational Codeforces Round", "cf_div2"),
    ("codeforces", "1", "DIV 3", "cf_div3"),
    ("codeforces", "1", "Div. 4", "cf_div4"),
    ("codeforces", "1", "Unrated Div. 2", None),
    ("atcoder", "arc4", "ARC++", "atc_arc_div1"),
    ("atcoder", "arc230", "AtCoder Regular Contest++ 230", "atc_arc_div1"),
    ("atcoder", "arc232", "第三回 AtCoder Japan Open -予選-  (AtCoder Regular Contest++ 232)", "atc_arc_div1"),
    ("atcoder", "arc4", "ARC--", "atc_arc_div2"),
    ("atcoder", "arc229", "AtCoder Regular Contest-- 229", "atc_arc_div2"),
    ("atcoder", "arc4", "Regular Contest", "atc_arc"),
    ("atcoder", "abc4", "", "atc_abc"),
    ("atcoder", "agc4", "Regular Contest", None),
    ("nowcoder", "1", "牛客周赛", "nc_weekly"),
    ("nowcoder", "1", "牛客小白月赛", "nc_newbie"),
    ("nowcoder", "1", "牛客挑战赛", "nc_challenge"),
    ("nowcoder", "1", "牛客练习赛", "nc_practice"),
    ("nowcoder", "1", "暑假训练营周赛", None),
])
def test_classification(platform, cid, title, tier):
    assert practice.classify_online_contest(platform, cid, title) == tier


def test_default_thresholds_and_slots():
    tiers = PracticeRatingConfig().tiers
    assert len(tiers) == 13
    assert [practice._milestone(tiers["cf_div1"].steps, 6, k)[0] for k in range(7)] == [0, 0, 10, 20, 25, 25, 25]
    assert [practice._milestone(tiers["cf_div3"].steps, 4, k)[0] for k in range(5)] == [0, 0, 0, 10, 15]
    assert practice.normalize_problem_slot(" aa12 ") == "AA"
    assert practice.normalize_problem_slot("a1", False) == "A1"


def login(client, username="admin", password="test-admin-secret"):
    token = client.post("/api/auth/login", json=dict(username=username, password=password)).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def admin(client):
    headers = login(client)
    users = [dict(student_id=f"202601000{i}", display_name=f"user{i}", grade="2026级", password="test123")
             for i in (1, 2)]
    assert client.post("/api/admin/users/batch", headers=headers, json={"users": users}).is_success
    assert client.patch("/api/admin/seasons/1", headers=headers, json={"start_at": START.isoformat()}).is_success
    return headers


def add_result(db, cid="1", title="Div. 2", start=START, hidden=False):
    contest = ExternalContest(platform="codeforces", external_id=cid, title=title, phase="FINISHED",
                              start_time=start, duration_seconds=7200, url="https://example.org", is_hidden=hidden,
                              problems_json=[dict(index=i, problem_id=i, url="", title=i)
                                             for i in ("A", "B", "C", "D1", "D2", "E")])
    db.add(contest)
    db.flush()
    uid = db.scalar(select(User.id).where(User.student_id == "2026010002"))
    epoch = int(start.timestamp())
    cells = {i: dict(status="ac", time_seconds=60) for i in "ABC"}
    cells.update(D2=dict(status="upsolved", ac_time=epoch + 7200),
                 D1=dict(status="ac", ac_time=epoch + 3599),
                 E=dict(status="upsolved", ac_time=epoch + 3600))
    db.add(ExternalContestResult(contest_id=contest.id, user_id=uid, handle="u", problems_json=cells))
    return contest


def test_midnight_milestones_progress_and_freeze(client, admin):
    with SessionLocal() as db:
        add_result(db)
        add_result(db, "2", start=START - timedelta(seconds=1))
        add_result(db, "3", hidden=True)
        db.commit()
    assert client.post(RECALC, headers=admin).json() == {"users_count": 1}
    profile = client.get(PROFILE).json()
    summary = profile["practice_summary"]
    assert profile["elo_rating"] == profile["current_rating"] == 1400
    assert profile["total_rating"] == 1401.5
    assert summary["contests_scored_count"] == 1
    assert [(e["ac_date"], e["week_key"], e["raw_points"]) for e in summary["contributions"]] == [
        ("2025-12-29", "2026-W01", 0.5), ("2025-12-28", "2025-W52", 1)]
    rows = client.get("/api/leaderboard").json()["rows"]
    assert rows[0]["practice_rating"] == 1.5 and rows[0]["practice_contests_count"] == 1
    assert rows[0]["elo_rating"] == rows[0]["current_rating"] == 1400
    assert client.get("/api/leaderboard?sort_by=contest").json()["rows"][0]["student_id"] == "2026010001"
    assert client.get("/api/leaderboard?sort_by=practice").json()["rows"] == rows
    assert client.get("/api/leaderboard?sort_by=bad").status_code == 422
    member = login(client, "2026010002", "test123")
    contests = client.get("/api/online-contests?current_season_only=true", headers=member).json()
    assert len(contests) == 1
    progress = contests[0]["my_progress"]
    assert progress["total_slots"] == progress["merged_slots"] == 5
    assert progress["solved_count"] == 6 and progress["has_merged_subproblems"]
    assert progress["earned_points"] == 1.5
    detail = client.get("/api/online-contests/codeforces/1").json()
    assert detail["contest"]["practice_tier"] == "cf_div2"
    assert detail["results"][0]["merged_solved_slots"] == 5
    assert detail["results"][0]["practice_points"] == 1.5
    assert client.post("/api/admin/seasons/reset", headers=admin, json={"name": "next"}).status_code == 201
    assert client.put(CONFIG, headers=admin, json={"enabled": False}).is_success
    assert client.get(PROFILE).json()["practice_rating"] == 0
    archived = client.get(PROFILE + "?season_id=1").json()
    assert archived["season"]["end_at"] and archived["practice_summary"] == summary
    assert client.get("/api/leaderboard?season_id=1").json()["rows"] == rows
    with SessionLocal() as db:
        assert not db.scalar(select(SeasonRating))
        assert db.scalar(select(SeasonPracticeRating)).practice_deci_points == 15


def test_config_overrides_and_dedup(client, admin):
    with SessionLocal() as db:
        add_result(db)
        add_result(db, "2", "Div. 1")
        db.commit()
    assert client.get(CONFIG).status_code == 401
    config = client.get(CONFIG, headers=admin).json()
    assert config == client.get("/api/practice-rating/config").json()
    assert client.post(RECALC, headers=admin).is_success
    assert client.get(PROFILE).json()["practice_rating"] == 2.5
    for cap in (-1, 0.25):
        assert client.put(CONFIG, headers=admin, json={"daily_cap": cap}).status_code == 422
    config["tiers"]["cf_div1"]["enabled"] = False
    assert client.put(CONFIG, headers=admin, json=config).is_success
    assert client.get(PROFILE).json()["practice_rating"] == 1.5
    path = "/api/admin/online-contests/2"
    assert client.patch(path, headers=admin, json={"practice_enabled": True}).is_success
    assert client.get(PROFILE).json()["practice_rating"] == 2.5
    for match, value in [({"kind": "exact", "count": 0}, 1), ({"kind": "from_top", "offset": -1}, 1),
                         ({"kind": "exact", "count": 1}, 0.25)]:
        assert client.patch(path, headers=admin, json={
            "practice_steps_override": [dict(match=match, points=value)]}).status_code == 422
    custom = [dict(match=dict(kind="exact", count=1), points=4)]
    assert client.patch(path, headers=admin, json={"practice_enabled": None, "practice_steps_override": custom}).is_success
    assert client.get(PROFILE).json()["practice_rating"] == 4
    assert client.patch(path, headers=admin, json={"practice_steps_override": None}).is_success
    assert client.get(PROFILE).json()["practice_rating"] == 1.5
    assert client.patch("/api/admin/seasons/1", headers=admin, json={"end_at": None}).status_code == 422
    config["season_start_at"] = (START + timedelta(seconds=1)).isoformat()
    assert client.put(CONFIG, headers=admin, json=config).is_success
    assert client.get(PROFILE).json()["practice_rating"] == 0


def test_three_caps_and_rollover():
    now = START + timedelta(days=2)
    config = PracticeRatingConfig(daily_cap=2, weekly_cap=3, season_cap=4)
    events = []
    for i, days in enumerate([0, 1, 1, 2]):
        stamp = START + timedelta(days=days)
        events.append(dict(ac_date=stamp.date().isoformat(), ac_time=int(stamp.timestamp()), id=str(i),
                           contest_id=i, week_key=practice._week(stamp), raw_points=2, title=str(i)))
    row = practice._ledger(events, config, now)
    assert (row["raw_deci_points"], row["today_deci_points"], row["week_deci_points"],
            row["practice_deci_points"]) == (80, 20, 30, 40)
    assert row["details_json"]["daily_ledger"][1]["daily_capped"]
    assert row["details_json"]["weekly_ledger"][0]["weekly_capped"]


def test_merge_best_accounts():
    rows = [ExternalContestResult(user_id=1, handle=str(i), global_rank=i, solved_count=1, penalty_seconds=0,
                                  problems_json={"A": dict(status="ac", ac_time=t, time_seconds=t)})
            for i, t in [(1, 30), (2, 10)]]
    rows[1].problems_json["B"] = dict(status="upsolved", ac_time=40)
    best, = rank_results(rows)
    assert best.handle == "1" and best.problems_json["A"]["ac_time"] == 10
    assert best.problems_json["B"]["ac_time"] == 40


@pytest.mark.parametrize("age,hours,due", [(3, 12, True), (3, 11, False), (4, 12, False), (14, 72, True),
                                          (15, 72, False), (30, 168, True), (31, 200, False)])
def test_schedule(age, hours, due):
    contest = ExternalContest(start_time=START - timedelta(days=age, hours=1), duration_seconds=3600,
                              standings_synced_at=START - timedelta(hours=hours))
    assert sync.is_contest_due_for_auto_refresh(contest, PracticeRatingConfig().sync_schedule, START) is due


def test_auto_refresh_scope(client, admin, monkeypatch):
    calls = []

    def refresh(db, contest, *, client):
        calls.append(contest.external_id)
        contest.standings_synced_at = utcnow()

    monkeypatch.setattr(sync, "sync_online_contest_standings", refresh)
    with SessionLocal() as db:
        add_result(db)
        add_result(db, "2", start=START - timedelta(days=1))
        add_result(db, "3", hidden=True)
        db.add(ExternalContest(platform="codeforces", external_id="4", title="Div. 2", phase="BEFORE",
                               start_time=utcnow() + timedelta(days=1), url=""))
        db.commit()
        assert sync.auto_refresh_due_online_contests(db, client=object()) == 1
        assert sync.auto_refresh_due_online_contests(db, client=object()) == 0
        assert calls == ["1"]
        assert db.scalar(select(SeasonPracticeRating)).practice_deci_points == 15


def test_long_schedule_and_nowcoder_pagination(client, admin):
    pages = []
    epoch = int(START.timestamp())

    def handler(request):
        path = request.url.path
        if path.endswith("contest.list"):
            return httpx.Response(200, json={"result": [
                dict(id=i, name="Div. 2", startTimeSeconds=epoch + i * 3600, durationSeconds=3600)
                for i in range(-5, 31)
            ]})
        if path.endswith("vip-end-index"):
            number = int(request.url.params["page"])
            pages.append(number)
            start = (epoch + (3 - number) * 3600) * 1000
            return httpx.Response(200, text="".join(
                f"""<div data-id="{number * 10 + i}" data-json='{{"contestName":"周赛","startTime":{start}}}'></div>"""
                for i in range(10)))
        return httpx.Response(200, text="")

    with SessionLocal() as db, httpx.Client(transport=httpx.MockTransport(handler)) as http:
        counts = sync.sync_online_contest_list(db, client=http)
        assert counts["codeforces"] == 31
        assert counts["nowcoder"] == 30
        assert pages == [1, 2, 3, 4]


def test_season_end_and_fallback_times(client, admin):
    with SessionLocal() as db:
        contest = add_result(db)
        db.flush()
        result = db.scalar(select(ExternalContestResult))
        result.problems_json = {i: dict(status="upsolved") for i in "ABCE"}
        season = practice.current_season(db)
        season.end_at = START + timedelta(seconds=7199)
        practice.recalculate_season_practice_ratings(db)
        assert db.scalar(select(SeasonPracticeRating)).practice_deci_points == 0
        season.end_at = START + timedelta(seconds=7200)
        practice.recalculate_season_practice_ratings(db)
        row = db.scalar(select(SeasonPracticeRating))
        assert row.practice_deci_points == 10
        assert row.details_json["contributions"][0]["ac_time"] == int(contest.start_time.timestamp()) + 7200
        season.is_current = False
        season.frozen_at = utcnow()
        contest.is_hidden = True
        assert practice.recalculate_season_practice_ratings(db) == 0
        assert row.practice_deci_points == 10
        assert sync.auto_refresh_due_online_contests(db) == 0


def test_reactivation_keeps_roster_and_updates_totals(client, admin):
    with SessionLocal() as db:
        add_result(db)
        db.commit()
    assert client.post("/api/admin/seasons/reset", headers=admin, json={"name": "next"}).is_success
    assert client.put(CONFIG, headers=admin, json={"season_cap": 0.5}).is_success
    archived = "/api/leaderboard?season_id=1"
    assert client.get(archived).json()["rows"][0]["total_rating"] == 1401.5
    assert client.post("/api/admin/seasons/1/activate", headers=admin).json()["end_at"] is None
    assert client.post("/api/admin/seasons/2/activate", headers=admin).is_success
    assert client.get(archived).json()["rows"][0]["total_rating"] == 1400.5
    assert client.get(PROFILE + "?season_id=1").json()["practice_summary"]["total_points"] == 0.5


def test_practice_leaderboard_periods(client, admin):
    now_bj = utcnow().astimezone(practice.BEIJING)
    today_ts = int(now_bj.timestamp())
    today_iso = now_bj.date().isoformat()
    today_week = practice._week(now_bj.date())
    # Earlier day in the same month (or same day if 1st of month)
    first_of_month = now_bj.replace(day=1, hour=10, minute=0, second=0, microsecond=0)
    prev_month_day = (first_of_month - timedelta(days=5)).date()
    prev_month_iso = prev_month_day.isoformat()
    prev_month_week = practice._week(prev_month_day)

    with SessionLocal() as db:
        season = practice.current_season(db)
        u1 = db.scalar(select(User).where(User.student_id == "2026010001"))
        u2 = db.scalar(select(User).where(User.student_id == "2026010002"))
        # u1: high season total (from previous month), 0 today/this month
        db.add(SeasonPracticeRating(
            season_id=season.id, user_id=u1.id,
            practice_deci_points=100, raw_deci_points=100, today_deci_points=0, week_deci_points=0,
            contests_scored_count=5, updated_at=utcnow(),
            details_json={
                "season_cap": 200.0,
                "daily_ledger": [{"date": prev_month_iso, "week_key": prev_month_week, "raw_points": 10.0, "after_daily_cap": 10.0, "daily_capped": False, "contests": ["old"]}],
                "weekly_ledger": [{"week_key": prev_month_week, "week_label": "prev", "sum_daily_points": 10.0, "after_weekly_cap": 10.0, "weekly_capped": False, "days_count": 1}],
                "contributions": [],
            },
        ))
        # u2: lower season total (3.0), all earned today (same week & same month)
        db.add(SeasonPracticeRating(
            season_id=season.id, user_id=u2.id,
            practice_deci_points=30, raw_deci_points=30, today_deci_points=30, week_deci_points=30,
            contests_scored_count=2, updated_at=utcnow(),
            details_json={
                "season_cap": 200.0,
                "daily_ledger": [{"date": today_iso, "week_key": today_week, "raw_points": 3.0, "after_daily_cap": 3.0, "daily_capped": False, "contests": ["today"]}],
                "weekly_ledger": [{"week_key": today_week, "week_label": "now", "sum_daily_points": 3.0, "after_weekly_cap": 3.0, "weekly_capped": False, "days_count": 1}],
                "contributions": [],
            },
        ))
        db.commit()

    all_rows = client.get("/api/leaderboard?sort_by=practice&practice_period=all").json()["rows"]
    assert all_rows[0]["student_id"] == "2026010001"
    assert all_rows[0]["practice_rating"] == 10.0

    for period in ("month", "week", "day"):
        rows = client.get(f"/api/leaderboard?sort_by=practice&practice_period={period}").json()["rows"]
        assert rows[0]["student_id"] == "2026010002"
        assert rows[0]["practice_month"] == 3.0
        assert rows[0]["practice_week"] == 3.0
        assert rows[0]["practice_today"] == 3.0
        assert rows[1]["practice_month"] == 0.0
