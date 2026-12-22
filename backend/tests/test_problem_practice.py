from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock

from bson import ObjectId
import httpx
import pytest
from sqlalchemy import select

from app import practice_rating_service as practice, sheets_service
from app.database import SessionLocal
from app.models import (ExternalContest, ExternalContestResult, Problem,
                        SeasonPracticeRating, User, UserProblemSolve)
from app.platforms.base import PlatformRatingResult
from app.platforms.hydro import HydroAdapter
from app.platforms.nowcoder import NowCoderAdapter
from app.platforms import sync_service
from app.schemas import PracticeRatingConfig

START = datetime(2026, 1, 1, tzinfo=timezone.utc)


def login(client, username="admin", password="test-admin-secret"):
    token = client.post("/api/auth/login", json=dict(username=username, password=password)).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def admin(client):
    headers = login(client)
    member = dict(student_id="2026010001", display_name="Alice", grade="2026级", password="test123")
    assert client.post("/api/admin/users/batch", headers=headers, json={"users": [member]}).is_success
    assert client.patch("/api/admin/seasons/1", headers=headers, json={"start_at": START.isoformat()}).is_success
    return headers


@pytest.mark.parametrize("difficulty,score,expected", [
    (1599, 449, 0), (1600, 450, 1), (1799, 549, 1), (1800, 550, 3),
    (1999, 624, 3), (2000, 625, 4), (2399, 749, 4), (2400, 750, 5),
])
def test_thresholds(difficulty, score, expected):
    config = PracticeRatingConfig()
    p = Problem(platform="codeforces", problem_key="1A", official_difficulty=difficulty)
    assert practice.problem_points(p, config)[0] == expected
    p.platform, p.official_score = "atcoder", score
    p.official_difficulty = 3000
    assert practice.problem_points(p, config)[0] == expected
    p.manual_difficulty = 1800
    assert practice.problem_points(p, config)[0] == 3
    p.contest_external_id = "AHC123"
    assert practice.problem_points(p, config)[0] == 0
    p.problem_key, p.contest_external_id = "ahc001_a", None
    assert practice.problem_points(p, config)[0] == 0


@pytest.mark.parametrize("platform,cid,title,key,pid", [
    ("codeforces", "1900", "Div. 2", "1900C", None),
    ("atcoder", "abc350", "ABC", "abc350_d", "ABC350_D"),
    ("nowcoder", "10", "牛客周赛", "274123", " 274123 "),
])
def test_global_exclusion_even_without_participation(admin, platform, cid, title, key, pid):
    with SessionLocal() as db:
        uid = db.scalar(select(User.id).where(User.role == "member"))
        c = ExternalContest(platform=platform, external_id=cid, title=title, phase="FINISHED",
                            start_time=START, duration_seconds=3600, url="", problems_json=[
                                dict(index="c", problem_id=pid)])
        db.add_all([c, Problem(platform=platform, problem_key=key, manual_difficulty=2000),
                    UserProblemSolve(user_id=uid, platform=platform, problem_key=key, first_ac_at=START)])
        def points():
            practice.recalculate_season_practice_ratings(db)
            return practice.practice_summary(db, practice.current_season(db), uid)["total_points"]
        assert points() == 0
        c.practice_enabled = False
        assert points() == 0.4
        c.practice_enabled = True
        c.start_time = START - timedelta(seconds=1)
        assert points() == 0.4
        c.start_time = START
        assert points() == 0
        db.add(ExternalContestResult(user_id=uid, contest_id=c.id, handle="u",
                                     problems_json={"c": dict(status="upsolved", ac_time=int(START.timestamp()))}))
        c.practice_steps_override = [dict(match=dict(kind="exact", count=1), points=0.3)]
        sync_service.sync_user_problem_solves(db, uid, platform)
        assert points() == 0.3
        row = db.scalar(select(SeasonPracticeRating))
        assert (row.problems_scored_count, row.contests_scored_count) == (0, 1)
        assert row.details_json["contributions"][0]["source"] == "contest"


def test_problem_cap_before_shared_cap():
    config = PracticeRatingConfig(problem_daily_cap=0.3, daily_cap=0.6, weekly_cap=0.5, season_cap=0.4)
    event = dict(ac_time=1, ac_date="2026-01-01", week_key="2026-W01", title="Test")
    events = [dict(event, source="problem", raw_points=0.5, id="p"),
              dict(event, source="contest", contest_id=1, raw_points=0.4, id="c")]
    row = practice._ledger(events, config, START)
    assert [row[k + "_deci_points"] for k in ("raw", "today", "week", "practice")] == [7, 6, 5, 4]


def test_hydro():
    db = {key: MagicMock() for key in ("record", "user", "document")}
    db["user"].find_one.side_effect = [None, {"_id": 2, "uname": "Alice"}]
    oid = ObjectId.from_datetime(START)
    db["record"].aggregate.return_value = [{"_id": 7, "first_oid": oid}]
    db["record"].find.return_value = [dict(_id=oid, pid=7, status=s) for s in [1, 2]]
    db["document"].find.return_value = [dict(docId=7, pid="P1001", title="Sum", difficulty=1800, tag=["dp"])]
    result = HydroAdapter(db=db).fetch_one("alice")
    assert result.canonical_handle == "Alice"
    assert db["record"].aggregate.call_args.args[0][0]["$match"] == dict(uid=2, domainId="system", status=1)
    assert result.stats["daily_sub"] == {"2026-01-01": 2}
    assert result.stats["daily_ac"] == {"2026-01-01": 1}
    item, = result.stats["solved_items"]
    assert item["problem_key"] == "system:P1001" and item["first_ac_at"] == START.timestamp()
    assert item["url"].endswith("/p/P1001") and item["official_difficulty"] == 1800


def test_nowcoder_incremental():
    def page(request):
        n = int(request.url.params.get("page", 1))
        return httpx.Response(200, text=f'<tr><a href="/acm/problem/123">Sum</a>AC 2026-01-0{3-n} 08:00:00</tr>?page={n+1}')
    with httpx.Client(transport=httpx.MockTransport(page)) as http:
        stats = NowCoderAdapter(http)._practice("1", START.timestamp() + 1)
    assert stats["solved_items"][0]["first_ac_at"] == START.timestamp()
    assert len(stats["daily_sub"]) == 2


def test_sync_unbind_sheet_and_override(client, admin, monkeypatch):
    member = login(client, "2026010001", "test123")
    def fetch(self, handle, include_history=True):
        stamp = int(START.timestamp()) + (-1 if handle == "old" else 1)
        items = [dict(problem_key="system:P1001", first_ac_at=stamp, official_difficulty=1800,
                      title="Sum", url="http://example.org/p/P1001")]
        if handle == "old":
            items.append(dict(problem_key="system:P2", first_ac_at=stamp))
        return PlatformRatingResult("hydro", handle, "ok", stats=dict(solved_items=items))
    monkeypatch.setattr(HydroAdapter, "fetch_one", fetch)
    bind = "/api/profile/handles"
    assert client.put(bind, headers=member, json=dict(hydro_handles=["old", "new"])).is_success
    with SessionLocal() as db:
        assert not db.scalar(select(SeasonPracticeRating))
        assert db.scalar(select(UserProblemSolve).filter_by(problem_key="system:P1001")).source_handle == "old"
    assert client.put(bind, headers=member, json=dict(hydro_handle="new")).is_success
    with SessionLocal() as db:
        assert db.scalars(select(UserProblemSolve)).one().source_handle == "new"
        assert db.scalar(select(SeasonPracticeRating)).practice_deci_points == 3
    for platform in ("atcoder", "codeforces", "hydro"):
        monkeypatch.setattr(sheets_service, "lookup_" + platform + "_problem", lambda key: None)
    monkeypatch.setattr(sheets_service, "fetch_nowcoder_problem_meta", lambda key: None)
    path = "/api/admin/sheets"
    assert client.post(path, headers=member, json=dict(title="A", slug="a")).status_code == 403
    sheet = client.post(path, headers=admin, json=dict(title="A", slug="a", is_published=False)).json()
    url = path + "/" + str(sheet["id"])
    assert client.get("/api/sheets/a").status_code == 404
    assert not client.get("/api/sheets?include_unpublished=true").json()
    assert len(client.get("/api/sheets?include_unpublished=true", headers=admin).json()) == 1
    assert client.patch(url, headers=admin, json=dict(is_published=True)).is_success
    text = """## Intro
P1001 | 2400 | note
CF1900C
abc350_d | note
NC274123
# Second
http://localhost/d/system/p/P1001
https://codeforces.com/contest/1900/problem/C
https://atcoder.jp/contests/abc350/tasks/abc350_d
https://ac.nowcoder.com/acm/problem/274123
bad"""
    rows = client.post(path + "/parse-import", headers=admin, json=dict(text=text)).json()["items"]
    assert [r["problem_key"] for r in rows[:-1]] == ["system:P1001", "1900C", "abc350_d", "274123"] * 2
    assert not rows[-1]["valid"] and rows[4]["section_name"] == "Second"
    assert rows[0]["suggested_points"] == 0.5 and rows[2]["note"] == "note"
    assert client.put(url + "/items", headers=admin, json=dict(items=rows[:4])).json()["total_count"] == 4
    assert client.post(url + "/items/append", headers=admin, json=dict(items=rows[4:8])).json()["total_count"] == 4
    assert client.get("/api/sheets", headers=member).json()[0]["solved_count"] == 1
    item = client.get("/api/sheets/a", headers=member).json()["items"][0]
    assert item["team_solved_count"] == 1 and item["solved"] and item["first_ac_at"]
    assert len(item["solvers"]) == 1 and item["solvers"][0]["student_id"] == "2026010001" and item["solvers"][0]["first_ac_at"]
    assert client.post("/api/admin/sync-external", headers=admin).json()["practice_recalculated_users"] == 1
    with SessionLocal() as db:
        assert db.scalar(select(SeasonPracticeRating)).practice_deci_points == 5
    p = client.get("/api/admin/problems?q=Sum&platform=hydro", headers=admin).json()["items"][0]
    assert p["manual_difficulty"] == 2400
    changed = client.patch(f"/api/admin/problems/{p['id']}/difficulty", headers=admin,
                           json=dict(manual_difficulty=None, recalculate=True)).json()
    assert changed["effective_points"] == 0.3 and changed["recalculated_users"] == 1
    with SessionLocal() as db:
        assert db.scalar(select(SeasonPracticeRating)).practice_deci_points == 3
    assert client.delete(url, headers=admin).is_success
    assert not client.get("/api/sheets").json()


def test_inactive_bound_member_practice_private_visibility(client, admin, monkeypatch):
    sid_inactive = "2026010001"
    sid_other = "2026010002"
    assert client.post(
        "/api/admin/users",
        headers=admin,
        json={"student_id": sid_other, "display_name": "Bob", "password": "test123"},
    ).is_success
    member_inactive = login(client, sid_inactive, "test123")
    member_other = login(client, sid_other, "test123")

    def fetch(self, handle, include_history=True):
        stamp = int(START.timestamp()) + 120
        items = [dict(problem_key="system:P2001", first_ac_at=stamp, official_difficulty=2000,
                      title="Hard", url="http://example.org/p/P2001")]
        return PlatformRatingResult("hydro", handle, "ok", stats=dict(solved_items=items))

    monkeypatch.setattr(HydroAdapter, "fetch_one", fetch)
    assert client.put("/api/profile/handles", headers=member_inactive, json=dict(hydro_handles=["ret_oj"])).is_success
    assert client.patch(f"/api/admin/users/{sid_inactive}", headers=admin, json={"is_active": False}).is_success

    # Admin batch sync (default only_active=False) still syncs inactive bound members & recalculates practice rating.
    sync_res = client.post("/api/admin/sync-external", headers=admin).json()
    assert sync_res["hydro"] == {"total": 1, "ok": 1, "failed": 0}
    assert sync_res["practice_recalculated_users"] == 1

    # Inactive member is NOT shown on the leaderboard.
    lb = client.get("/api/leaderboard").json()
    assert all(row["student_id"] != sid_inactive for row in lb["rows"])

    # Guest & other members cannot see inactive member's practice rating or breakdown.
    for hdrs in ({}, member_other):
        prof = client.get(f"/api/users/{sid_inactive}", headers=hdrs).json()
        assert prof["season_rating_visible"] is False
        assert prof["practice_rating_visible"] is False
        assert prof["practice_rating"] == 0
        assert prof["practice_summary"]["total_points"] == 0
        assert prof["practice_summary"]["contributions"] == []

    # Inactive member themselves & admin CAN see their practice rating and full breakdown.
    for hdrs in (member_inactive, admin):
        prof = client.get(f"/api/users/{sid_inactive}", headers=hdrs).json()
        assert prof["season_rating_visible"] is False
        assert prof["practice_rating_visible"] is True
        assert prof["practice_rating"] == 0.4
        assert prof["practice_summary"]["total_points"] == 0.4
        assert len(prof["practice_summary"]["contributions"]) == 1

    # On problem sheets: inactive member is excluded from team_solved_count and public solvers,
    # but inactive member still sees own solved=True, and admin receives inactive_solvers.
    sheet = client.post("/api/admin/sheets", headers=admin, json=dict(title="S1", slug="s1", tags=["基础", "DP"])).json()
    assert client.put(
        f"/api/admin/sheets/{sheet['id']}/items",
        headers=admin,
        json=dict(items=[dict(platform="hydro", problem_key="system:P2001")], recalculate=False),
    ).is_success

    # Guest & other member see 0 team solvers and no inactive_solvers.
    for hdrs in ({}, member_other):
        item = client.get("/api/sheets/s1", headers=hdrs).json()["items"][0]
        assert item["team_solved_count"] == 0
        assert item["solvers"] == []
        assert "inactive_solvers" not in item
        assert item["solved"] is False

    # Inactive member sees own solved=True & solved_count=1, still 0 in public team_solved_count.
    self_sheet = client.get("/api/sheets/s1", headers=member_inactive).json()
    assert self_sheet["solved_count"] == 1
    assert self_sheet["items"][0]["solved"] is True
    assert self_sheet["items"][0]["team_solved_count"] == 0
    assert self_sheet["items"][0]["solvers"] == []
    assert "inactive_solvers" not in self_sheet["items"][0]

    # Admin sees team_solved_count=0 (active only) plus inactive_solvers for inspection.
    admin_item = client.get("/api/sheets/s1", headers=admin).json()["items"][0]
    assert admin_item["team_solved_count"] == 0
    assert admin_item["solvers"] == []
    assert [s["student_id"] for s in admin_item["inactive_solvers"]] == [sid_inactive]

    # Sheet tag management: list (lexicographical), create, rename across sheets, delete across sheets.
    assert [t["name"] for t in client.get("/api/admin/sheet-tags", headers=admin).json()] == ["DP", "基础"]
    assert any(t["name"] == "图论" for t in client.post("/api/admin/sheet-tags", headers=admin, json={"name": "图论"}).json())
    renamed = client.patch("/api/admin/sheet-tags/DP", headers=admin, json={"new_name": "动态规划"}).json()
    assert renamed["updated_sheets"] == 1
    assert "动态规划" in client.get("/api/sheets/s1").json()["tags"]
    assert "DP" not in client.get("/api/sheets/s1").json()["tags"]
    deleted = client.delete("/api/admin/sheet-tags/基础", headers=admin).json()
    assert deleted["updated_sheets"] == 1
    assert client.get("/api/sheets/s1").json()["tags"] == ["动态规划"]


def test_direct_atcoder_verify_and_sheet_refresh(client, admin, monkeypatch):
    from app.models import ExternalRating, ProblemSheet, ProblemSheetItem
    from app.platforms.atcoder_session import AtCoderSessionHandle

    member = login(client, "2026010001", "test123")

    def verify(text):
        return client.post("/api/profile/atcoder-verify", headers=member, json={"text": text})

    assert verify("abc290").status_code == 400
    assert verify("https://example.org/contests/abc290").status_code == 400
    assert verify(" ".join(f"abc{i}" for i in range(11))).json()["detail"] == "单次最多校验 10 场 AtCoder 比赛"
    session = AtCoderSessionHandle()
    monkeypatch.setattr(sync_service, "load_atcoder_session", lambda db: session)
    with SessionLocal() as db:
        uid = db.scalar(select(User.id).where(User.role == "member"))
        row = ExternalRating(user_id=uid, platform="atcoder", handle="Alice",
                             stats_json={"solved_problems": {"dp_a": [100, 800]}})
        db.add(row)
        db.commit()
        rid = row.id
    assert verify("abc290_e").status_code == 503
    session.token = "mock"
    calls = []

    def handler(request):
        assert request.url.params["f.User"] in {"Alice", "Bob"}
        assert request.url.params["f.Status"] == "AC"
        assert "REVEL_SESSION=mock" in request.headers["cookie"]
        cid = request.url.path.split("/")[2]
        calls.append(cid)
        if cid == "abc999":
            return httpx.Response(302, headers={"location": "/login"})
        if request.url.params["f.User"] == "Bob":
            return httpx.Response(200, text="<tbody></tbody>")
        if cid != "abc290":
            return httpx.Response(200, text="<tbody></tbody>")
        second = "page" in request.url.params
        more = '' if second else '<a href="?f.User=Alice&amp;page=2">2</a>'
        return httpx.Response(200, text=f"""
            <tbody><tr><time>2026-01-0{2 if second else 3} 12:00:00+0900</time>
            <a href="/users/Alice">Alice</a><a href="/contests/abc290/tasks/abc290_e">E - Test</a>
            <td class="submission-score" data-id="{1 if second else 2}">450.0</td>
            <span class="label label-success">AC</span></tr></tbody>{more}""")

    monkeypatch.setattr(sync_service, "_client", lambda _: httpx.Client(transport=httpx.MockTransport(handler)))
    result = verify("https://atcoder.jp/contests/abc290/tasks/abc290_e, ABC290_e dp_a "
                    "https://atcoder.jp/contests/arc178 abc350").json()
    assert result["checked_contests"] == ["abc290", "dp", "arc178", "abc350"]
    assert result["matched_count"] == 1
    problem = result["verified_problems"][0]
    assert problem["title"] == "E - Test" and problem["official_score"] == 450
    assert datetime.fromisoformat(problem["first_ac_at"]) == START + timedelta(days=1, hours=3)
    assert problem["effective_points"] == result["practice_rating_after"] == 0.1
    assert verify("dp").json()["matched_count"] == 0
    adapter = MagicMock()
    adapter.fetch_one.return_value = PlatformRatingResult("atcoder", "Alice", "ok",
                                                         stats={"solved_items": [], "solved_problems": {}})
    monkeypatch.setattr(sync_service, "get_platform_adapter", lambda _: adapter)
    with SessionLocal() as db:
        accounts = [(rid, uid, "atcoder", "Alice")]
        calls.clear()
        sync_service.refresh_accounts(db, accounts, True, batch=False)
        assert not calls
        stats = db.get(ExternalRating, rid).stats_json
        assert set(stats["solved_problems"]) == {"dp_a", "abc290_e"}
        assert stats["total_solved"] == 2
        pid = db.scalar(select(Problem.id).where(Problem.problem_key == "abc290_e"))
        db.add(ProblemSheet(title="ABC", slug="abc", items=[ProblemSheetItem(problem_id=pid)]))
        db.commit()
        sync_service.refresh_accounts(db, accounts, True, batch=False)
        assert calls == ["abc290", "abc290"]
        calls.clear()
        sync_service.sync_user_platform_handles(db, db.get(User, uid), "atcoder", ["Alice", "Bob"],
                                               verify_online=False)
        assert calls == ["abc290"]
        db.rollback()
    assert verify("abc999").status_code == 503


def test_atcoder_older_feed_keeps_direct_score():
    direct = dict(problem_key="abc290_e", first_ac_at=200, official_score=450)
    older = dict(problem_key="abc290_e", first_ac_at=100, official_score=None)
    merged = sync_service.merge_atcoder_stats({"solved_items": [direct]}, {"solved_items": [older]})
    assert merged["solved_items"] == [dict(direct, first_ac_at=100)]
    assert merged["solved_problems"] == {"abc290_e": [100, None]}


def test_published_sheet_floor_points(client, admin):
    from app.practice_rating_service import recalculate_season_practice_ratings
    member = login(client, "2026010001", "test123")
    with SessionLocal() as db:
        uid = db.scalar(select(User.id).where(User.student_id == "2026010001"))
        p_low = Problem(platform="codeforces", problem_key="1200A", title="Easy", official_difficulty=1400)
        p_high = Problem(platform="codeforces", problem_key="2000D", title="Hard", official_difficulty=2000)
        p_unrated = Problem(platform="hydro", problem_key="system:P999", title="Unrated")
        db.add_all([p_low, p_high, p_unrated])
        db.flush()
        for p in (p_low, p_high, p_unrated):
            db.add(UserProblemSolve(user_id=uid, platform=p.platform, problem_key=p.problem_key,
                                    first_ac_at=START + timedelta(hours=2)))
        recalculate_season_practice_ratings(db)
        db.commit()
        # Before adding to any published sheet: only p_high (2000 -> 0.4) scores.
        assert db.scalar(select(SeasonPracticeRating)).practice_deci_points == 4

    # Add to an UNPUBLISHED draft sheet: still no floor points.
    draft = client.post("/api/admin/sheets", headers=admin,
                        json=dict(title="Floor", slug="floor-test", is_published=False)).json()
    assert client.put(
        f"/api/admin/sheets/{draft['id']}/items",
        headers=admin,
        json=dict(items=[
            dict(platform="codeforces", problem_key="1200A"),
            dict(platform="codeforces", problem_key="2000D"),
            dict(platform="hydro", problem_key="system:P999"),
        ], recalculate=True),
    ).is_success
    with SessionLocal() as db:
        assert db.scalar(select(SeasonPracticeRating)).practice_deci_points == 4

    # Publish the sheet: p_low (+0.1) + p_unrated (+0.1) + p_high (+0.4) = 0.6 (deci=6).
    pub = client.patch(f"/api/admin/sheets/{draft['id']}", headers=admin, json=dict(is_published=True)).json()
    by_key = {it["problem_key"]: it["effective_points"] for it in pub["items"]}
    assert by_key == {"1200A": 0.1, "2000D": 0.4, "system:P999": 0.1}
    assert pub["total_points"] == 0.6 and pub["earned_points"] == 0.0
    member_list = client.get("/api/sheets", headers=member).json()
    assert member_list[0]["total_points"] == 0.6 and member_list[0]["earned_points"] == 0.6
    member_detail = client.get("/api/sheets/floor-test", headers=member).json()
    assert member_detail["total_points"] == 0.6 and member_detail["earned_points"] == 0.6
    with SessionLocal() as db:
        row = db.scalar(select(SeasonPracticeRating))
        assert row.practice_deci_points == 6
        assert row.problems_scored_count == 3

    # Setting sheet_min_points=0 disables the floor cleanly.
    cfg = client.get("/api/admin/practice-rating/config", headers=admin).json()
    cfg["sheet_min_points"] = 0
    assert client.put("/api/admin/practice-rating/config", headers=admin, json=cfg).is_success
    with SessionLocal() as db:
        assert db.scalar(select(SeasonPracticeRating)).practice_deci_points == 4

    # Re-enable 0.1 and verify deleting the published sheet drops floor points back to 0.4.
    cfg["sheet_min_points"] = 0.1
    assert client.put("/api/admin/practice-rating/config", headers=admin, json=cfg).is_success
    assert client.delete(f"/api/admin/sheets/{draft['id']}", headers=admin).is_success
    with SessionLocal() as db:
        assert db.scalar(select(SeasonPracticeRating)).practice_deci_points == 4
    assert client.get("/api/sheets", headers=member).json() == []


def test_quick_sync_today_and_sheets(client, admin, monkeypatch):
    from app.models import ExternalRating, utcnow
    member = login(client, "2026010001", "test123")
    with SessionLocal() as db:
        uid = db.scalar(select(User.id).where(User.student_id == "2026010001"))
        db.add(ExternalRating(
            user_id=uid,
            platform="codeforces",
            handle="cf_alice",
            is_primary=True,
            stats_json={"solved_items": [dict(problem_key="1500A", first_ac_at=int(START.timestamp()) - 3600, official_difficulty=1500)]},
            sync_status="ok",
        ))
        db.commit()

    calls = []

    class FakeCfAdapter:
        def fetch_recent_ac_items(self, handle, *, count=100, since_epoch=None):
            calls.append((handle, count, since_epoch is not None))
            return [
                dict(
                    problem_key="1900D",
                    first_ac_at=int(utcnow().timestamp()) - 60,
                    title="Small GCD",
                    contest_external_id="1900",
                    official_difficulty=2000,
                    tags=["math"],
                    url="https://codeforces.com/problemset/problem/1900/D",
                )
            ]

    monkeypatch.setattr(sync_service, "get_platform_adapter", lambda p: FakeCfAdapter())

    # 1. Quick sync today: fetches recent CF submissions (count=100, since_epoch set), preserves old 1500A, scores 1900D (+0.4).
    r_today = client.post("/api/profile/sync-today", headers=member)
    assert r_today.status_code == 200, r_today.text
    body = r_today.json()
    assert body["mode"] == "today"
    assert body["synced_platforms"] == ["codeforces"]
    assert body["new_solves_count"] >= 1
    assert body["practice_rating_after"] == 0.4
    assert body["today_points"] == 0.4
    assert calls[-1] == ("cf_alice", 100, True)

    # 2. Quick sync sheets scoped to a CF sheet: fetches count=500 with since_epoch=None.
    s = client.post("/api/admin/sheets", headers=admin, json=dict(title="CF", slug="cf-quick", is_published=True)).json()
    assert client.put(
        f"/api/admin/sheets/{s['id']}/items",
        headers=admin,
        json=dict(items=[dict(platform="codeforces", problem_key="1900D")], recalculate=False),
    ).is_success
    r_sheet = client.post("/api/profile/sync-sheets", headers=member, json={"sheet_slug": "cf-quick"})
    assert r_sheet.status_code == 200, r_sheet.text
    assert r_sheet.json()["mode"] == "sheets"
    assert r_sheet.json()["sheet_slug"] == "cf-quick"
    assert calls[-1] == ("cf_alice", 500, False)


def test_sheet_ordering_by_tag_points_and_count(client, admin):
    with SessionLocal() as db:
        db.add_all([
            Problem(platform="codeforces", problem_key="100A", title="Easy1", official_difficulty=1200),  # floor 0.1
            Problem(platform="codeforces", problem_key="100B", title="Easy2", official_difficulty=1300),  # floor 0.1
            Problem(platform="codeforces", problem_key="100C", title="Easy3", official_difficulty=1400),  # floor 0.1
            Problem(platform="codeforces", problem_key="100D", title="Mid1", official_difficulty=1800),   # 0.3
            Problem(platform="codeforces", problem_key="100E", title="Hard1", official_difficulty=2400),  # 0.5
        ])
        db.commit()

    def make(slug, tags, keys):
        s = client.post("/api/admin/sheets", headers=admin,
                        json=dict(title=slug, slug=slug, tags=tags, is_published=True)).json()
        if keys:
            assert client.put(
                f"/api/admin/sheets/{s['id']}/items",
                headers=admin,
                json=dict(items=[dict(platform="codeforces", problem_key=k) for k in keys], recalculate=False),
            ).is_success
        return s

    # Same tag "Beta":
    # - beta-high: 0.5 pts, 1 prob
    # - beta-3prob: 0.3 pts (3 x 0.1), 3 probs
    # - beta-1prob: 0.3 pts (1 x 0.3), 1 prob
    # Expected order within Beta: beta-1prob (0.3, 1) -> beta-3prob (0.3, 3) -> beta-high (0.5, 1)
    make("untagged", [], ["100A"])
    make("beta-high", ["Beta"], ["100E"])
    make("beta-3prob", ["Beta"], ["100A", "100B", "100C"])
    make("beta-1prob", ["Beta"], ["100D"])
    make("alpha-two", ["Gamma", "Alpha"], ["100E"])  # normalized tags -> ["Alpha", "Gamma"]
    make("alpha-one", ["Alpha"], ["100E"])

    sheets = client.get("/api/sheets").json()
    assert [s["slug"] for s in sheets] == [
        "alpha-one",
        "alpha-two",
        "beta-1prob",
        "beta-3prob",
        "beta-high",
        "untagged",
    ]
    assert sheets[1]["tags"] == ["Alpha", "Gamma"]
    tags = [t["name"] for t in client.get("/api/admin/sheet-tags", headers=admin).json()]
    assert tags == ["Alpha", "Beta", "Gamma"]
