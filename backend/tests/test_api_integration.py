"""End-to-end integration tests against real PostgreSQL."""

from __future__ import annotations

import json
from fastapi.testclient import TestClient

from app.platforms.base import PlatformRatingResult
from app.rating.replay_worker import replay_manager


def _wait_replay() -> None:
    assert replay_manager.wait_until_idle(timeout=10.0), "Background replay timed out"


def _login(client: TestClient, username: str, password: str) -> dict[str, str]:
    resp = client.post("/api/auth/login", json={"username": username, "password": password})
    assert resp.status_code == 200, resp.text
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_full_lifecycle_admin_only_replay_inactive_season_reset_and_external_handles(
    client: TestClient, monkeypatch
) -> None:
    # 1. Confirm NO public registration endpoint exists
    assert client.post("/api/auth/register", json={"username": "hacker"}).status_code == 404

    # 2. Sole super-admin logs in and creates 4 freshmen by unique student_id
    admin_hdrs = _login(client, "admin", "test-admin-secret")
    batch_resp = client.post(
        "/api/admin/users/batch",
        headers=admin_hdrs,
        json={
            "users": [
                {"student_id": "2026010001", "display_name": "张三", "grade": "2026级", "password": "pass123"},
                {"student_id": "2026010002", "display_name": "李四", "grade": "2026级", "password": "pass123"},
                {"student_id": "2026010003", "display_name": "王五", "grade": "2026级", "password": "pass123"},
                {"student_id": "2026010004", "display_name": "赵六", "grade": "2026级", "password": "pass123"},
            ]
        },
    )
    assert batch_resp.status_code == 201, batch_resp.text
    assert len(batch_resp.json()["created"]) == 4

    # Duplicate student_id must be rejected
    dup = client.post(
        "/api/admin/users",
        headers=admin_hdrs,
        json={"student_id": "2026010001", "display_name": "重复学号"},
    )
    assert dup.status_code == 409

    # Regular member cannot access admin endpoints
    member_hdrs = _login(client, "2026010001", "pass123")
    assert client.get("/api/admin/users", headers=member_hdrs).status_code == 403

    # 3. Preview & import Contest #1 via DOMjudge JSON upload
    dj_sb = {
        "rows": [
            {"rank": 1, "team_id": "1", "score": {"num_solved": 6, "total_time": 300}, "problems": [{"num_judged": 1, "solved": True}]},
            {"rank": 2, "team_id": "2", "score": {"num_solved": 5, "total_time": 320}, "problems": [{"num_judged": 1, "solved": True}]},
            {"rank": 3, "team_id": "3", "score": {"num_solved": 3, "total_time": 200}, "problems": [{"num_judged": 1, "solved": True}]},
            {"rank": 4, "team_id": "4", "score": {"num_solved": 1, "total_time": 90}, "problems": [{"num_judged": 1, "solved": True}]},
        ]
    }
    dj_teams = [
        {"id": "1", "icpc_id": "2026010001", "display_name": "张三"},
        {"id": "2", "icpc_id": "2026010002", "display_name": "李四"},
        {"id": "3", "icpc_id": "2026010003", "display_name": "王五"},
        {"id": "4", "icpc_id": "2026010004", "display_name": "赵六"},
    ]
    prev_resp = client.post(
        "/api/admin/contests/preview",
        headers=admin_hdrs,
        data={
            "format": "domjudge",
            "contest_id": "2026-10-18-r1",
            "title": "新生训练赛 #1",
            "contest_time": "2026-10-18T14:00:00+08:00",
        },
        files={
            "file": ("scoreboard.json", json.dumps(dj_sb), "application/json"),
            "teams_file": ("teams.json", json.dumps(dj_teams), "application/json"),
        },
    )
    assert prev_resp.status_code == 200, prev_resp.text
    preview = prev_resp.json()
    assert preview["unmatched_student_ids"] == []

    imp1 = client.post("/api/admin/contests", headers=admin_hdrs, json=preview["canonical"])
    assert imp1.status_code == 201, imp1.text
    c1_id = imp1.json()["id"]

    # Import Contest #2 where 2026010004 wins and 2026010001 places 4th
    imp2 = client.post(
        "/api/admin/contests",
        headers=admin_hdrs,
        json={
            "schema_version": 1,
            "contest_id": "2026-10-25-r2",
            "title": "新生训练赛 #2",
            "contest_time": "2026-10-25T14:00:00+08:00",
            "source": "canonical_json",
            "weight": 1.0,
            "standings": [
                {"student_id": "2026010004", "solved": 7, "penalty": 280},
                {"student_id": "2026010003", "solved": 5, "penalty": 300},
                {"student_id": "2026010002", "solved": 4, "penalty": 290},
                {"student_id": "2026010001", "solved": 2, "penalty": 150},
            ],
        },
    )
    assert imp2.status_code == 201, imp2.text
    _wait_replay()

    # Verify leaderboard has all 4 active members
    lb = client.get("/api/leaderboard").json()
    assert len(lb["rows"]) == 4

    # 4. Mark 2026010004 as INACTIVE -> hidden from public leaderboard, still viewable on profile & contest detail
    deact = client.patch(
        "/api/admin/users/2026010004", headers=admin_hdrs, json={"is_active": False}
    )
    assert deact.status_code == 200
    lb_after_inactive = client.get("/api/leaderboard").json()
    lb_sids = [r["student_id"] for r in lb_after_inactive["rows"]]
    assert "2026010004" not in lb_sids
    assert len(lb_sids) == 3

    prof4 = client.get("/api/users/2026010004").json()
    assert prof4["user"]["is_active"] is False
    assert len(prof4["history"]) == 2

    # 5. Non-incremental Event Replay: delete Contest #1 -> Contest #2 MUST recalculate from 1400!
    del_resp = client.delete(f"/api/admin/contests/{c1_id}", headers=admin_hdrs)
    assert del_resp.status_code == 204
    _wait_replay()
    prof1 = client.get("/api/users/2026010001").json()
    assert len(prof1["history"]) == 1
    assert prof1["history"][0]["contest_slug"] == "2026-10-25-r2"
    assert prof1["history"][0]["old_rating"] == 1400  # replayed cleanly from scratch!
    assert prof1["history"][0]["delta"] < 0  # placed 4th in contest 2

    # 6. Season Reset: new season starts everyone back at 1400; old season archived
    old_season_id = lb["season"]["id"]
    reset_resp = client.post(
        "/api/admin/seasons/reset",
        headers=admin_hdrs,
        json={"name": "2027 春季选拔赛", "initial_rating": 1400},
    )
    assert reset_resp.status_code == 201, reset_resp.text
    new_season_id = reset_resp.json()["id"]

    new_lb = client.get("/api/leaderboard").json()
    assert new_lb["season"]["id"] == new_season_id
    assert all(r["current_rating"] == 1400 and r["contests_count"] == 0 for r in new_lb["rows"])

    # Old season archive is still queryable and unchanged
    old_lb = client.get(f"/api/leaderboard?season_id={old_season_id}").json()
    assert any(r["contests_count"] == 1 for r in old_lb["rows"])

    # 7. Member binds Codeforces & AtCoder handles (mocking network adapter)
    class FakeAdapter:
        def __init__(self, platform: str):
            self.platform = platform

        def fetch_one(self, handle: str, include_history: bool = True) -> PlatformRatingResult:
            if self.platform == "codeforces":
                return PlatformRatingResult(
                    platform="codeforces",
                    handle=handle,
                    canonical_handle="zhangsan_cf",
                    status="ok",
                    current_rating=1720,
                    max_rating=1750,
                    rank_title="expert",
                    history=[],
                )
            return PlatformRatingResult(
                platform="atcoder",
                handle=handle,
                canonical_handle="zhangsan_ac",
                status="ok",
                current_rating=1280,
                max_rating=1310,
                rank_title="Cyan",
                history=[],
            )

    monkeypatch.setattr(
        "app.platforms.sync_service.get_platform_adapter",
        lambda name, **kw: FakeAdapter(name),
    )

    bind_resp = client.put(
        "/api/profile/handles",
        headers=member_hdrs,
        json={"cf_handle": "zhangsan_cf", "atcoder_handle": "zhangsan_ac", "verify_online": True},
    )
    assert bind_resp.status_code == 200, bind_resp.text

    # Public profile shows synced CF & AtCoder ratings
    p1_ext = client.get("/api/users/2026010001").json()
    ext_map = {e["platform"]: e for e in p1_ext["external_ratings"]}
    assert ext_map["codeforces"]["current_rating"] == 1720
    assert ext_map["atcoder"]["current_rating"] == 1280

    # Another member cannot steal the same CF handle
    member2_hdrs = _login(client, "2026010002", "pass123")
    conflict_resp = client.put(
        "/api/profile/handles",
        headers=member2_hdrs,
        json={"cf_handle": "ZHANGSAN_CF", "verify_online": False},
    )
    assert conflict_resp.status_code == 409

    # 8. Preview & import an IOI contest AND an Award-tier contest in the new season
    ioi_csv = (
        "学号,姓名,总分,耗时\n"
        "2026010001,张三,400,180\n"
        "2026010002,李四,320,160\n"
        "2026010003,王五,320,160\n"
    )
    ioi_prev = client.post(
        "/api/admin/contests/preview",
        headers=admin_hdrs,
        data={
            "format": "ioi",
            "contest_id": "2027-03-01-ioi",
            "title": "春季 IOI 模拟赛",
            "contest_time": "2027-03-01T14:00:00+08:00",
        },
        files={"file": ("ioi.csv", ioi_csv.encode("utf-8"), "text/csv")},
    )
    assert ioi_prev.status_code == 200, ioi_prev.text
    assert ioi_prev.json()["canonical"]["scoring_mode"] == "ioi"
    ioi_imp = client.post("/api/admin/contests", headers=admin_hdrs, json=ioi_prev.json()["canonical"])
    assert ioi_imp.status_code == 201, ioi_imp.text
    _wait_replay()

    ioi_detail = client.get("/api/contests/2027-03-01-ioi").json()
    assert ioi_detail["contest"]["scoring_mode"] == "ioi"
    by_sid_ioi = {r["student_id"]: r for r in ioi_detail["standings"]}
    assert by_sid_ioi["2026010001"]["score"] == 400.0
    assert by_sid_ioi["2026010002"]["delta"] == by_sid_ioi["2026010003"]["delta"]

    award_csv = (
        "学号,姓名,奖项\n"
        "2026010003,王五,金奖\n"
        "2026010002,李四,银奖\n"
        "2026010001,张三,铜奖\n"
    )
    aw_prev = client.post(
        "/api/admin/contests/preview",
        headers=admin_hdrs,
        data={
            "format": "award",
            "contest_id": "2027-03-15-award",
            "title": "春季省赛（按奖项）",
            "contest_time": "2027-03-15T14:00:00+08:00",
            "weight": "0.8",
        },
        files={"file": ("awards.csv", award_csv.encode("utf-8"), "text/csv")},
    )
    assert aw_prev.status_code == 200, aw_prev.text
    assert aw_prev.json()["canonical"]["scoring_mode"] == "award"
    aw_imp = client.post("/api/admin/contests", headers=admin_hdrs, json=aw_prev.json()["canonical"])
    assert aw_imp.status_code == 201, aw_imp.text
    _wait_replay()

    aw_detail = client.get("/api/contests/2027-03-15-award").json()
    assert aw_detail["contest"]["scoring_mode"] == "award"
    by_sid_aw = {r["student_id"]: r for r in aw_detail["standings"]}
    assert by_sid_aw["2026010003"]["award"] == "金奖"
    assert by_sid_aw["2026010003"]["delta"] > 0
    assert by_sid_aw["2026010001"]["delta"] < 0



def test_member_ids_and_partial_batch_creation(client: TestClient) -> None:
    admin = _login(client, "admin", "test-admin-secret")
    path = "/api/admin/users"
    invalid = ["", "         ", "202601001", "20260100011", "202601000A", "１２３４５６７８９０", "01234 6789"]
    for sid in invalid:
        response = client.post(path, headers=admin, json={"student_id": sid, "display_name": "测试"})
        assert response.status_code == 422
        assert "10 位数字" in response.json()["detail"]

    first = {"student_id": " 0123456789 ", "display_name": "原姓名", "password": "pass123"}
    created = client.post(path, headers=admin, json=first)
    assert created.status_code == 201
    assert created.json()["user"]["student_id"] == "0123456789"

    batch = client.post(
        f"{path}/batch",
        headers=admin,
        json={"users": [
            {"student_id": "0123456789", "display_name": "不能覆盖"},
            {"student_id": "012345678", "display_name": "短学号"},
            {"student_id": "012345678A", "display_name": "包含字母"},
            {"student_id": "2026010001", "display_name": "   "},
            {"student_id": "2026010001", "display_name": "新队员"},
            {"student_id": " 2026010001 ", "display_name": "同批重复"},
            {"student_id": "", "display_name": "空学号"},
        ]},
    )
    assert batch.status_code == 201, batch.text
    assert [m["user"]["student_id"] for m in batch.json()["created"]] == ["2026010001"]
    assert [m["row"] for m in batch.json()["skipped"]] == [1, 2, 3, 4, 6, 7]
    assert "本批次" in batch.json()["skipped"][4]["reason"]
    members = client.get(path, headers=admin).json()
    assert [m["display_name"] for m in members] == ["原姓名", "新队员"]
    _login(client, "0123456789", "pass123")


def test_delete_only_unused_members_and_protect_reused_ids(client: TestClient) -> None:
    admin = _login(client, "admin", "test-admin-secret")
    path = "/api/admin/users"
    sid = "0000000001"
    member = {"student_id": sid, "display_name": "误建队员", "password": "pass123"}
    original = client.post(path, headers=admin, json=member).json()["user"]
    account = f"{path}/{sid}"
    member_auth = _login(client, sid, "pass123")
    assert client.delete(account).status_code == 401
    assert client.delete(account, headers=member_auth).status_code == 403
    assert client.delete(f"{path}/admin", headers=admin).status_code == 404
    assert client.get(path, headers=admin).json()[0]["participation_count"] == 0

    delete_url = f"{account}?expected_user_id={original['id']}"
    assert client.delete(delete_url, headers=admin).status_code == 204
    assert client.get(f"/api/users/{sid}").status_code == 404
    assert client.get(path, headers=admin).json() == []
    assert client.delete(account, headers=admin).status_code == 404
    assert client.post(path, headers=admin, json={**member, "display_name": "更正后"}).status_code == 201
    assert client.delete(delete_url, headers=admin).status_code == 409
    assert client.get(f"/api/users/{sid}").json()["user"]["display_name"] == "更正后"
    assert client.get("/api/auth/me", headers=member_auth).status_code == 401


def test_deletion_checks_all_seasons_and_unrated_entries(client: TestClient) -> None:
    admin = _login(client, "admin", "test-admin-secret")
    path = "/api/admin/users"
    sids = ["2026010001", "2026010002", "2026010003", "2026010004", "2026010005"]
    response = client.post(
        f"{path}/batch", headers=admin,
        json={"users": [{"student_id": sid, "display_name": sid} for sid in sids]},
    )
    assert response.status_code == 201
    contest = {
        "contest_id": "rated",
        "title": "校赛",
        "contest_time": "2026-10-25T14:00:00+08:00",
        "standings": [
            {"student_id": sids[0], "solved": 5},
            {"student_id": sids[1], "solved": 2},
            {"student_id": sids[2], "solved": 1, "is_rated": False},
        ],
    }
    assert client.post("/api/admin/contests", headers=admin, json=contest).status_code == 201
    assert client.delete(f"{path}/{sids[0]}", headers=admin).status_code == 409
    unrated = {
        **contest, "contest_id": "unrated", "is_rated": False,
        "standings": [{"student_id": sids[0]}, {"student_id": sids[3]}],
    }
    assert client.post("/api/admin/contests", headers=admin, json=unrated).status_code == 201
    assert client.patch(f"{path}/{sids[3]}", headers=admin, json={"is_active": False}).status_code == 200
    assert client.post("/api/admin/seasons/reset", headers=admin, json={"name": "次年"}).status_code == 201
    _wait_replay()
    before = client.get("/api/contests/rated").json()
    members = client.get(path, headers=admin).json()
    assert [m["participation_count"] for m in members] == [2, 1, 1, 1, 0]
    for sid in sids[:4]:
        rejected = client.delete(f"{path}/{sid}", headers=admin)
        assert rejected.status_code == 409
        assert "参赛记录" in rejected.json()["detail"]
    assert client.delete(f"{path}/{sids[4]}", headers=admin).status_code == 204
    assert client.get("/api/contests/rated").json() == before
    assert len(client.get(path, headers=admin).json()) == 4


def test_preview_flags_malformed_ids_but_keeps_existing_legacy_members(client: TestClient) -> None:
    from app.database import SessionLocal
    from app.models import User
    from app.security import hash_password

    admin = _login(client, "admin", "test-admin-secret")
    with SessionLocal() as db:
        db.add(User(
            username="202601001", student_id="202601001", display_name="历史队员",
            password_hash=hash_password("pass123"), role="member",
        ))
        db.commit()

    _login(client, "202601001", "pass123")
    csv = "学号,姓名,过题数\n202601001,历史队员,4\n202601002,待核对,2\n"
    response = client.post(
        "/api/admin/contests/preview",
        headers=admin,
        data={"format": "excel", "contest_id": "format-check", "title": "预检"},
        files={"file": ("test.csv", csv.encode(), "text/csv")},
    )
    assert response.status_code == 200, response.text
    preview = response.json()
    assert preview["unmatched_student_ids"] == ["202601002"]
    assert any("10 位数字" in message for message in preview["warnings"])
    assert any("当前已匹配的计分人数少于 2 人" in message for message in preview["warnings"])
    result = client.post("/api/admin/contests", headers=admin, json=preview["canonical"])
    assert result.status_code == 201
    assert result.json()["participants_count"] == 1
    _wait_replay()
    from app.models import Contest

    with SessionLocal() as db:
        raw = db.get(Contest, result.json()["id"]).raw_import_json
        assert raw["standings"] == preview["canonical"]["standings"]


def test_full_scoreboard_backfill_and_roster_replay(client: TestClient) -> None:
    from app.database import SessionLocal
    from app.models import Contest

    client.headers.update(_login(client, "admin", "test-admin-secret"))
    a, b, c, d, e, outside = [f"202600090{i}" for i in range(1, 7)]
    users = "/api/admin/users"
    assert client.post(users + "/batch", json={
        "users": [{"student_id": sid, "display_name": sid} for sid in (a, b, c, outside)],
    }).status_code == 201
    result = client.post("/api/admin/contests", json={
        "contest_id": "full", "title": "Full", "contest_time": "2026-10-01T12:00:00Z",
        "standings": [{"student_id": sid, "name": "Raw " + sid, "solved": solved}
                      for sid, solved in zip([a, b, c, d, e], [6, 4, 2, 7, 5])],
    })
    assert result.status_code == 201, result.text
    contest = result.json()
    assert contest["participants_count"] == 3
    cid = contest["id"]
    season = f"/api/admin/seasons/{contest['season_id']}"
    pending = season + "/pending-backfills"
    backfill = season + "/backfill-members"
    roster = f"/api/admin/contests/{cid}/roster"

    def ranks():
        _wait_replay()
        with SessionLocal() as db:
            obj = db.get(Contest, cid)
            assert [(r["student_id"], r["rank"]) for r in obj.raw_import_json["standings"]] == [
                (d, 1), (a, 2), (e, 3), (b, 4), (c, 5),
            ]
            return {row.user.student_id: row.rank for row in obj.entries}

    def rating(sid):
        return client.get("/api/users/" + sid).json()["current_rating"]

    assert ranks() == {a: 1, b: 2, c: 3}
    original = rating(a)
    assert client.get(pending).json()["members"] == []
    assert client.post(users, json={"student_id": d, "display_name": "New"}).status_code == 201
    assert rating(d) == 1400
    waiting = client.get(pending).json()
    assert waiting["contest_pending_counts"] == {str(cid): 1}
    assert [m["student_id"] for m in waiting["members"]] == [d]
    assert waiting["members"][0]["contests"][0]["solved"] == 7
    assert client.post(backfill, json={"student_ids": [d, e]}).status_code == 400
    assert client.post(backfill, json={"student_ids": [d]}).json() == {
        "season_id": contest["season_id"], "updated_contests_count": 1,
        "added_entries_count": 1, "replay_queued": True,
    }
    assert ranks() == {d: 1, a: 2, b: 3, c: 4}
    assert rating(d) > 1400 and rating(a) < original
    assert client.get(pending).json()["members"] == []
    assert not client.post(backfill, json={"student_ids": [d]}).json()["replay_queued"]
    data = client.get(roster).json()
    assert data["has_raw_import"]
    rows = {row["student_id"]: row for row in data["rows"]}
    assert rows[d]["raw_name"] == "Raw " + d and rows[d]["matched_display_name"] == "New"
    assert not rows[e]["included"] and not rows[e]["matched_user"]
    for ids, status in [([a, a], 422), ([e], 400), ([outside], 400)]:
        assert client.put(roster, json={"included_student_ids": ids}).status_code == status
    assert client.put(roster, json={
        "included_student_ids": [a, b, c], "entry_rated_overrides": {b: False},
    }).json()["participants_count"] == 3
    assert set(ranks()) == {a, b, c}
    assert rating(b) == rating(d) == 1400
    assert client.post(backfill, json={"student_ids": [d]}).json()["added_entries_count"] == 1
    _wait_replay()
    assert rating(b) == 1400
    rows = {row["student_id"]: row for row in client.get(roster).json()["rows"]}
    assert rows[b]["included"] and not rows[b]["is_rated"]
    assert client.put(roster, json={"included_student_ids": []}).json()["participants_count"] == 0
    assert ranks() == {}
    assert rating(a) == 1400
    assert client.put(roster, json={"included_student_ids": [a, b, c]}).status_code == 200
    assert ranks() == {a: 1, b: 2, c: 3}
    assert rating(a) == original


def test_backfill_explicit_ties_and_legacy_roster(client: TestClient) -> None:
    from app.database import SessionLocal
    from app.models import Contest

    client.headers.update(_login(client, "admin", "test-admin-secret"))
    a, b, c = "2026000101", "2026000102", "2026000103"
    payload = {
        "contest_id": "tiers", "title": "Tiers", "contest_time": "2026-09-01T12:00:00Z",
        "scoring_mode": "award", "is_rated": False,
        "standings": [
            {"student_id": a, "rank": 1, "award": "Gold"},
            {"student_id": b, "rank": 1, "award": "Gold"},
            {"student_id": c, "rank": 3, "award": "Silver"},
        ],
    }
    empty = client.post("/api/admin/contests", json=payload).json()
    assert empty["participants_count"] == 0
    for sid in (b, c):
        assert client.post("/api/admin/users", json={"student_id": sid, "display_name": sid}).is_success
    second = client.post("/api/admin/contests", json={**payload, "contest_id": "tiers2"}).json()
    assert second["participants_count"] == 2
    assert client.post("/api/admin/users", json={"student_id": a, "display_name": a}).is_success
    season = f"/api/admin/seasons/{second['season_id']}"
    pending = client.get(season + "/pending-backfills").json()
    assert [m["student_id"] for m in pending["members"]] == [a, b, c]
    assert [r["slug"] for r in pending["members"][0]["contests"]] == ["tiers", "tiers2"]
    result = client.post(season + "/backfill-members", json={"student_ids": [a, b, c]}).json()
    assert result["updated_contests_count"] == 2 and result["added_entries_count"] == 4
    _wait_replay()
    with SessionLocal() as db:
        obj = db.get(Contest, second["id"])
        assert {e.user.student_id: e.rank for e in obj.entries} == {a: 1, b: 1, c: 3}
        obj.raw_import_json = None
        db.commit()
    roster = f"/api/admin/contests/{second['id']}/roster"
    data = client.get(roster).json()
    assert not data["has_raw_import"]
    assert [row["award"] for row in data["rows"]] == ["Gold", "Gold", "Silver"]
    assert client.put(roster, json={"included_student_ids": [c]}).json()["participants_count"] == 1
    _wait_replay()
    assert client.get(roster).json()["rows"][0]["raw_rank"] == 1


def test_edit_weight_replays_only_the_target_season(client: TestClient) -> None:
    admin = _login(client, "admin", "test-admin-secret")
    ids = ["2026010001", "2026010002", "2026010003"]
    batch = client.post(
        "/api/admin/users/batch",
        headers=admin,
        json={"users": [{"student_id": sid, "display_name": sid, "password": "pass123"} for sid in ids]},
    )
    assert batch.status_code == 201
    member = _login(client, ids[0], "pass123")

    def add_round(day: int, solved: list[int]) -> dict:
        result = client.post(
            "/api/admin/contests",
            headers=admin,
            json={
                "contest_id": f"round-{day}",
                "title": f"第 {day} 场",
                "contest_time": f"2026-10-{day:02d}T14:00:00+08:00",
                "standings": [
                    {"student_id": sid, "solved": count} for sid, count in zip(ids, solved)
                ],
            },
        )
        assert result.status_code == 201, result.text
        return result.json()

    first = add_round(1, [6, 4, 2])
    add_round(2, [3, 5, 2])
    _wait_replay()
    profile = f"/api/users/{ids[0]}?season_id={first['season_id']}"
    endpoint = f"/api/admin/contests/{first['id']}"
    original = client.get(profile).json()["history"]
    standings = client.get("/api/contests/round-1").json()["standings"]
    assert client.patch(endpoint, headers=member, json={"weight": 2}).status_code == 403
    for invalid in [0, 0.09, 5.1]:
        assert client.patch(endpoint, headers=admin, json={"weight": invalid}).status_code == 422
    assert client.get(profile).json()["history"] == original

    assert client.post("/api/admin/seasons/reset", headers=admin, json={"name": "新赛季"}).status_code == 201
    add_round(3, [1, 3, 4])
    _wait_replay()
    current = client.get("/api/leaderboard").json()

    update = client.patch(endpoint, headers=admin, json={"weight": 0.25})
    assert update.status_code == 200
    assert update.json() == {**first, "weight": 0.25}
    _wait_replay()
    changed = client.get(profile).json()
    history = {row["contest_slug"]: row for row in changed["history"]}
    assert len(history) == 2
    assert history["round-1"]["delta"] != standings[0]["delta"]
    assert history["round-2"]["old_rating"] == history["round-1"]["new_rating"]
    assert changed["current_rating"] == history["round-2"]["new_rating"]
    detail = client.get("/api/contests/round-1").json()
    assert detail["contest"]["weight"] == 0.25
    for before, after in zip(standings, detail["standings"], strict=True):
        for key in ["student_id", "rank", "solved", "penalty"]:
            assert before[key] == after[key]
    assert client.get("/api/leaderboard").json() == current

    # Reverting the weight must yield exactly the original rating history.
    assert client.patch(endpoint, headers=admin, json={"weight": first["weight"]}).status_code == 200
    _wait_replay()
    assert client.get(profile).json()["history"] == original


def test_update_member_grade_does_not_affect_rating(client: TestClient) -> None:
    admin = _login(client, "admin", "test-admin-secret")
    sids = ["2024010001", "2024010002", "2025010003"]
    batch = client.post(
        "/api/admin/users/batch",
        headers=admin,
        json={
            "users": [
                {"student_id": sids[0], "display_name": "降转队员", "grade": "2024级", "password": "pass123"},
                {"student_id": sids[1], "display_name": "对照队员A", "grade": "2024级", "password": "pass123"},
                {"student_id": sids[2], "display_name": "对照队员B", "grade": "2025级", "password": "pass123"},
            ]
        },
    )
    assert batch.status_code == 201
    contest = client.post(
        "/api/admin/contests",
        headers=admin,
        json={
            "contest_id": "grade-check-round",
            "title": "年级变更对照赛",
            "contest_time": "2026-10-12T14:00:00+08:00",
            "standings": [
                {"student_id": sids[0], "solved": 6, "penalty": 180},
                {"student_id": sids[1], "solved": 4, "penalty": 200},
                {"student_id": sids[2], "solved": 2, "penalty": 120},
            ],
        },
    )
    assert contest.status_code == 201
    _wait_replay()

    before_lb = client.get("/api/leaderboard").json()["rows"]
    before_profile = client.get(f"/api/users/{sids[0]}").json()
    assert before_profile["user"]["grade"] == "2024级"

    # Change grade (e.g. 降转 2024级 -> 2025级)
    member_auth = _login(client, sids[0], "pass123")
    assert client.patch(f"/api/admin/users/{sids[0]}", headers=member_auth, json={"grade": "2025级"}).status_code == 403
    res = client.patch(f"/api/admin/users/{sids[0]}", headers=admin, json={"grade": "  2025级  "})
    assert res.status_code == 200
    assert res.json()["grade"] == "2025级"

    after_lb = client.get("/api/leaderboard").json()["rows"]
    after_profile = client.get(f"/api/users/{sids[0]}").json()
    assert after_profile["user"]["grade"] == "2025级"
    assert after_profile["current_rating"] == before_profile["current_rating"]
    assert after_profile["max_rating"] == before_profile["max_rating"]
    assert after_profile["contests_count"] == before_profile["contests_count"]
    assert after_profile["history"] == before_profile["history"]

    # Every member's rank and rating on leaderboard must be identical; only target grade changed.
    assert len(after_lb) == len(before_lb)
    for b, a in zip(before_lb, after_lb, strict=True):
        expected_grade = "2025级" if b["student_id"] == sids[0] else b["grade"]
        assert a == {**b, "grade": expected_grade}

    # Empty string clears grade without touching rating.
    clear_res = client.patch(f"/api/admin/users/{sids[0]}", headers=admin, json={"grade": ""})
    assert clear_res.status_code == 200
    assert clear_res.json()["grade"] is None
    assert client.get(f"/api/users/{sids[0]}").json()["current_rating"] == before_profile["current_rating"]


def test_leaderboard_grade_filter_overall_rank_and_external_metadata(
    client: TestClient, monkeypatch
) -> None:
    admin = _login(client, "admin", "test-admin-secret")
    batch = client.post(
        "/api/admin/users/batch",
        headers=admin,
        json={
            "users": [
                {"student_id": "2026010001", "display_name": "新生甲", "grade": "2026级", "password": "pass123"},
                {"student_id": "2025010002", "display_name": "老生乙", "grade": "2025级", "password": "pass123"},
                {"student_id": "2026010003", "display_name": "新生丙", "grade": "2026级", "password": "pass123"},
                {"student_id": "2025010004", "display_name": "老生丁", "grade": "2025级", "password": "pass123"},
            ]
        },
    )
    assert batch.status_code == 201

    contest = client.post(
        "/api/admin/contests",
        headers=admin,
        json={
            "contest_id": "grade-filter-round",
            "title": "年级筛选测试赛",
            "contest_time": "2026-10-15T14:00:00+08:00",
            "standings": [
                {"student_id": "2026010001", "solved": 7, "penalty": 200},
                {"student_id": "2025010002", "solved": 6, "penalty": 220},
                {"student_id": "2026010003", "solved": 5, "penalty": 240},
                {"student_id": "2025010004", "solved": 3, "penalty": 180},
            ],
        },
    )
    assert contest.status_code == 201
    _wait_replay()

    class FakeAdapter:
        def __init__(self, platform: str):
            self.platform = platform

        def fetch_one(self, handle: str, include_history: bool = True) -> PlatformRatingResult:
            if self.platform == "codeforces":
                return PlatformRatingResult(
                    platform="codeforces",
                    handle=handle,
                    canonical_handle="fresh_cf",
                    status="ok",
                    current_rating=1520,
                    max_rating=1610,
                    rank_title="specialist",
                    history=[],
                )
            return PlatformRatingResult(
                platform="atcoder",
                handle=handle,
                canonical_handle="fresh_ac",
                status="ok",
                current_rating=980,
                max_rating=1050,
                rank_title="Green",
                history=[],
            )

    monkeypatch.setattr(
        "app.platforms.sync_service.get_platform_adapter",
        lambda name, **kw: FakeAdapter(name),
    )

    member1 = _login(client, "2026010001", "pass123")
    bind_resp = client.put(
        "/api/profile/handles",
        headers=member1,
        json={"cf_handle": "fresh_cf", "atcoder_handle": "fresh_ac", "verify_online": True},
    )
    assert bind_resp.status_code == 200

    # Full leaderboard exposes grades sorted newest-first, counts, and CF/AtCoder metadata.
    full = client.get("/api/leaderboard").json()
    assert full["available_grades"] == ["2026级", "2025级"]
    assert full["grade_counts"] == {"2026级": 2, "2025级": 2}
    assert full["total_count"] == 4
    top1 = full["rows"][0]
    assert top1["student_id"] == "2026010001"
    assert top1["rank"] == 1
    assert top1["overall_rank"] == 1
    assert top1["cf_handle"] == "fresh_cf"
    assert top1["cf_rating"] == 1520
    assert top1["cf_max_rating"] == 1610
    assert top1["cf_rank_title"] == "specialist"
    assert top1["atcoder_handle"] == "fresh_ac"
    assert top1["atcoder_rating"] == 980
    assert top1["atcoder_max_rating"] == 1050
    assert top1["atcoder_rank_title"] == "Green"

    # Filtering by grade preserves available_grades / total_count and exposes both grade rank & overall_rank.
    g25 = client.get("/api/leaderboard?grade=2025级").json()
    assert g25["available_grades"] == ["2026级", "2025级"]
    assert g25["total_count"] == 4
    assert [(r["student_id"], r["rank"], r["overall_rank"]) for r in g25["rows"]] == [
        ("2025010002", 1, 2),
        ("2025010004", 2, 4),
    ]

    # Searching preserves true rank and overall_rank instead of resetting to 1.
    searched = client.get("/api/leaderboard?search=老生丁").json()
    assert len(searched["rows"]) == 1
    assert searched["rows"][0]["rank"] == 4
    assert searched["rows"][0]["overall_rank"] == 4

    searched_in_grade = client.get("/api/leaderboard?grade=2025级&search=老生丁").json()
    assert len(searched_in_grade["rows"]) == 1
    assert searched_in_grade["rows"][0]["rank"] == 2
    assert searched_in_grade["rows"][0]["overall_rank"] == 4


def test_multi_account_binding_dedup_search_and_primary_switching(
    client: TestClient, monkeypatch
) -> None:
    from datetime import datetime, timedelta, timezone

    admin = _login(client, "admin", "test-admin-secret")
    batch = client.post(
        "/api/admin/users/batch",
        headers=admin,
        json={
            "users": [
                {"student_id": "2026010011", "display_name": "多号选手", "grade": "2026级", "password": "pass123"},
                {"student_id": "2026010012", "display_name": "同队同学", "grade": "2026级", "password": "pass123"},
            ]
        },
    )
    assert batch.status_code == 201

    now_cn = datetime.now(timezone(timedelta(hours=8)))
    t_now = int(now_cn.timestamp()) - 1800
    d0 = now_cn.date().isoformat()

    class FakeMultiAdapter:
        def __init__(self, platform: str):
            self.platform = platform

        def fetch_one(self, handle: str, include_history: bool = True) -> PlatformRatingResult:
            if self.platform == "codeforces":
                if handle.lower() == "alice_main":
                    return PlatformRatingResult(
                        platform="codeforces",
                        handle="alice_main",
                        canonical_handle="alice_main",
                        status="ok",
                        current_rating=1950,
                        max_rating=2010,
                        rank_title="candidate master",
                        history=[],
                        stats={
                            "total_solved": 2,
                            "total_submissions": 4,
                            "ac_submissions": 2,
                            "daily_sub": {d0: 4},
                            "daily_ac_problems": {d0: ["1900C", "1900D"]},
                            "daily_max_diff": {d0: 1600},
                            "solved_problems": {
                                "1900C": [t_now, 1400, ["dp"]],
                                "1900D": [t_now, 1600, ["graphs"]],
                            },
                        },
                    )
                if handle.lower() == "alice_alt":
                    return PlatformRatingResult(
                        platform="codeforces",
                        handle="alice_alt",
                        canonical_handle="alice_alt",
                        status="ok",
                        current_rating=1520,
                        max_rating=1580,
                        rank_title="specialist",
                        history=[],
                        stats={
                            "total_solved": 2,
                            "total_submissions": 3,
                            "ac_submissions": 2,
                            "daily_sub": {d0: 3},
                            "daily_ac_problems": {d0: ["1900C", "1900E"]},
                            "daily_max_diff": {d0: 1800},
                            "solved_problems": {
                                "1900C": [t_now, 1400, ["dp"]],
                                "1900E": [t_now, 1800, ["dp"]],
                            },
                        },
                    )
                return PlatformRatingResult(platform="codeforces", handle=handle, status="not_found", error="not found")
            if handle.lower() in ("alice_ac1", "alice_ac2"):
                is_first = handle.lower() == "alice_ac1"
                return PlatformRatingResult(
                    platform="atcoder",
                    handle=handle,
                    canonical_handle=handle,
                    status="ok",
                    current_rating=1620 if is_first else 900,
                    max_rating=1650 if is_first else 950,
                    rank_title="Blue" if is_first else "Green",
                    history=[],
                    stats={
                        "total_solved": 1 if is_first else 2,
                        "total_submissions": 2,
                        "ac_submissions": 1 if is_first else 2,
                        "daily_sub": {d0: 2},
                        "daily_ac_problems": {d0: ["abc350_c"] if is_first else ["abc350_c", "abc350_d"]},
                        "daily_max_diff": {d0: 1200 if is_first else 1400},
                        "solved_problems": (
                            {"abc350_c": [t_now, 1200]}
                            if is_first
                            else {"abc350_c": [t_now, 1200], "abc350_d": [t_now, 1400]}
                        ),
                    },
                )
            return PlatformRatingResult(platform="atcoder", handle=handle, status="not_found", error="not found")

    monkeypatch.setattr(
        "app.platforms.sync_service.get_platform_adapter",
        lambda name, **kw: FakeMultiAdapter(name),
    )

    m1 = _login(client, "2026010011", "pass123")
    m2 = _login(client, "2026010012", "pass123")

    # Reject more than 5 handles on one platform
    too_many = client.put(
        "/api/profile/handles",
        headers=m1,
        json={"cf_handles": ["a1", "a2", "a3", "a4", "a5", "a6"], "verify_online": False},
    )
    assert too_many.status_code == 422

    # Bind 2 CF accounts + 2 AtCoder accounts (with duplicate case-insensitive entry auto-cleaned)
    bind_res = client.put(
        "/api/profile/handles",
        headers=m1,
        json={
            "cf_handles": ["alice_main", "alice_alt", "ALICE_MAIN"],
            "atcoder_handles": ["alice_ac1", "alice_ac2"],
            "verify_online": True,
        },
    )
    assert bind_res.status_code == 200, bind_res.text
    assert len(bind_res.json()) == 4

    # /api/auth/me exposes full ordered handle lists
    me = client.get("/api/auth/me", headers=m1).json()
    assert me["cf_handle"] == "alice_main"
    assert me["cf_handles"] == ["alice_main", "alice_alt"]
    assert me["atcoder_handle"] == "alice_ac1"
    assert me["atcoder_handles"] == ["alice_ac1", "alice_ac2"]

    # Another member cannot steal a secondary handle either
    steal = client.put(
        "/api/profile/handles",
        headers=m2,
        json={"cf_handles": ["ALICE_ALT"], "verify_online": False},
    )
    assert steal.status_code == 409

    # Public profile returns all 4 external accounts + strictly deduplicated training summary
    prof = client.get("/api/users/2026010011").json()
    assert len(prof["external_ratings"]) == 4
    ts = prof["training_summary"]
    assert ts["cf_solved"] == 3  # {1900C, 1900D, 1900E} (1900C deduped!)
    assert ts["atcoder_solved"] == 2  # {abc350_c, abc350_d} (abc350_c deduped!)
    assert ts["total_solved"] == 5
    tag_map = {t["tag"]: t["count"] for t in ts["tags"]}
    assert tag_map == {"dp": 2, "graphs": 1}  # 1900C dp counted once!

    # Leaderboard shows primary handle + full handle list, and searching by secondary handle finds the member
    lb = client.get("/api/leaderboard?search=alice_alt").json()
    assert len(lb["rows"]) == 1
    row = lb["rows"][0]
    assert row["cf_handle"] == "alice_main"
    assert row["cf_handles"] == ["alice_main", "alice_alt"]
    assert row["cf_rating"] == 1950

    # Switching primary handle order updates primary displayed on leaderboard without losing secondary
    switch = client.put(
        "/api/profile/handles",
        headers=m1,
        json={
            "cf_handles": ["alice_alt", "alice_main"],
            "atcoder_handles": ["alice_ac1", "alice_ac2"],
            "verify_online": True,
        },
    )
    assert switch.status_code == 200, switch.text
    lb_after = client.get("/api/leaderboard?search=2026010011").json()
    assert lb_after["rows"][0]["cf_handle"] == "alice_alt"
    assert lb_after["rows"][0]["cf_rating"] == 1520
    assert lb_after["rows"][0]["cf_handles"] == ["alice_alt", "alice_main"]


def test_async_background_replay_nonblocking_coalescing_and_failure_recovery(
    client: TestClient, monkeypatch
) -> None:
    import threading
    import time
    from app.rating import replay as replay_mod

    admin = _login(client, "admin", "test-admin-secret")
    sids = ["2026010021", "2026010022", "2026010023"]
    assert (
        client.post(
            "/api/admin/users/batch",
            headers=admin,
            json={"users": [{"student_id": sid, "display_name": sid} for sid in sids]},
        ).status_code
        == 201
    )

    real_recalc = replay_mod.recalculate_season
    calls = 0
    started = threading.Event()
    gate = threading.Event()
    should_fail = False

    def controlled_recalc(db, season_id: int) -> int:
        nonlocal calls
        calls += 1
        started.set()
        gate.wait(timeout=5.0)
        if should_fail:
            raise RuntimeError("simulated replay failure")
        return real_recalc(db, season_id)

    monkeypatch.setattr(replay_mod, "recalculate_season", controlled_recalc)

    # 1. Import returns immediately even while background replay is blocked on `gate`.
    t0 = time.monotonic()
    imp = client.post(
        "/api/admin/contests",
        headers=admin,
        json={
            "contest_id": "async-r1",
            "title": "异步测试赛 #1",
            "contest_time": "2026-10-10T14:00:00+08:00",
            "standings": [
                {"student_id": sids[0], "solved": 5, "penalty": 100},
                {"student_id": sids[1], "solved": 3, "penalty": 120},
                {"student_id": sids[2], "solved": 1, "penalty": 80},
            ],
        },
    )
    elapsed_import = time.monotonic() - t0
    assert imp.status_code == 201, imp.text
    assert elapsed_import < 1.0
    contest_id = imp.json()["id"]
    season_id = imp.json()["season_id"]

    # Wait until the worker actually starts replay #1 (still held on `gate`).
    assert started.wait(timeout=5.0)
    st = client.get(f"/api/admin/seasons/{season_id}/replay-status", headers=admin).json()
    assert st["status"] in ("queued", "running")

    # 2. Rapid burst of 4 weight edits while replay #1 is running must return immediately
    #    AND coalesce into a single follow-up replay with the final weight (2.0).
    t1 = time.monotonic()
    for w in (0.5, 0.8, 1.5, 2.0):
        resp = client.patch(f"/api/admin/contests/{contest_id}", headers=admin, json={"weight": w})
        assert resp.status_code == 200
        assert resp.json()["weight"] == w
    assert (time.monotonic() - t1) < 1.0

    # Release the gate and let the worker finish coalesced replay.
    gate.set()
    _wait_replay()

    # 1 initial replay + 1 coalesced replay (NOT 1 + 4 = 5!).
    assert calls == 2
    st_done = client.get(f"/api/admin/seasons/{season_id}/replay-status", headers=admin).json()
    assert st_done["status"] == "idle"
    assert st_done["last_recalculated_records"] == 3
    assert st_done["last_error"] is None

    # 3. Title-only edit must NOT trigger any unnecessary replay.
    calls_before_title = calls
    title_resp = client.patch(
        f"/api/admin/contests/{contest_id}",
        headers=admin,
        json={"title": "异步测试赛 #1（改名）"},
    )
    assert title_resp.status_code == 200
    _wait_replay()
    assert calls == calls_before_title

    # 4. Forced recalculate returns 202 immediately; failures record `failed` + error and can recover.
    should_fail = True
    rec_fail = client.post(f"/api/admin/seasons/{season_id}/recalculate", headers=admin)
    assert rec_fail.status_code == 202
    assert rec_fail.json()["status"] == "queued"
    _wait_replay()

    st_failed = client.get(f"/api/admin/seasons/{season_id}/replay-status", headers=admin).json()
    assert st_failed["status"] == "failed"
    assert "simulated replay failure" in (st_failed["last_error"] or "")

    # Retry succeeds and clears failure status.
    should_fail = False
    rec_ok = client.post(f"/api/admin/seasons/{season_id}/recalculate", headers=admin)
    assert rec_ok.status_code == 202
    _wait_replay()
    st_recovered = client.get(f"/api/admin/seasons/{season_id}/replay-status", headers=admin).json()
    assert st_recovered["status"] == "idle"
    assert st_recovered["last_error"] is None


def _import_replay_round(client, admin, *, rated=True):
    ids = ["2026110001", "2026110002"]
    created = client.post(
        "/api/admin/users/batch", headers=admin,
        json={"users": [{"student_id": sid, "display_name": sid} for sid in ids]},
    )
    assert created.status_code == 201, created.text
    response = client.post(
        "/api/admin/contests", headers=admin,
        json={
            "contest_id": "replay-round",
            "title": "Replay round",
            "contest_time": "2026-11-01T12:00:00+08:00",
            "is_rated": rated,
            "standings": [
                {"student_id": ids[0], "solved": 5},
                {"student_id": ids[1], "solved": 2},
            ],
        },
    )
    assert response.status_code == 201, response.text
    _wait_replay()
    return response.json()


def test_move_rated_contest_target_replays_first(client: TestClient) -> None:
    from sqlalchemy import select
    from app.database import SessionLocal
    from app.models import RatingHistory, Season, SeasonRating

    admin = _login(client, "admin", "test-admin-secret")
    target = client.get("/api/leaderboard").json()["season"]["id"]
    source = client.post("/api/admin/seasons", headers=admin, json={"name": "S2"}).json()["id"]
    contest = _import_replay_round(client, admin)
    assert contest["season_id"] == source > target
    with SessionLocal() as db:
        assert list(db.scalars(select(RatingHistory.season_id))) == [source, source]
    moved = client.patch(
        f"/api/admin/contests/{contest['id']}", headers=admin, json={"season_id": target}
    )
    assert moved.status_code == 200, moved.text
    _wait_replay()
    with SessionLocal() as db:
        assert list(db.scalars(select(RatingHistory.season_id))) == [target, target]
        assert list(db.scalars(select(SeasonRating.season_id))) == [target, target]
        for sid in (source, target):
            season = db.get(Season, sid)
            assert season.replay_status == "idle"
            assert season.replay_requested_version == season.replay_applied_version


def test_slow_replay_cannot_overwrite_new_weight(client: TestClient, monkeypatch) -> None:
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event
    from sqlalchemy import select
    from app.database import SessionLocal
    from app.models import RatingHistory, Season, SeasonRating
    from app.rating import EloMMRAlgorithm
    from app.rating.replay import recalculate_season

    admin = _login(client, "admin", "test-admin-secret")
    contest = _import_replay_round(client, admin)
    sid = contest["season_id"]
    with SessionLocal() as db:
        version = db.get(Season, sid).replay_requested_version

    ready, release = Event(), Event()
    original = EloMMRAlgorithm.replay_season

    def slow_snapshot(self, rounds):
        if rounds[0].weight == 1:
            ready.set()
            assert release.wait(10)
        return original(self, rounds)

    def stale_worker():
        with SessionLocal.begin() as db:
            return recalculate_season(db, sid, expected_version=version)

    def snapshot():
        with SessionLocal() as db:
            history = db.execute(
                select(RatingHistory.id, RatingHistory.new_rating).order_by(RatingHistory.id)
            ).all()
            ratings = db.execute(
                select(SeasonRating.user_id, SeasonRating.current_rating).order_by(SeasonRating.user_id)
            ).all()
            return history, ratings

    monkeypatch.setattr(EloMMRAlgorithm, "replay_season", slow_snapshot)
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(stale_worker)
        try:
            assert ready.wait(5)
            response = client.patch(
                f"/api/admin/contests/{contest['id']}", headers=admin, json={"weight": 2.0}
            )
            assert response.status_code == 200
            _wait_replay()
            with SessionLocal() as db:
                assert db.get(Season, sid).replay_applied_version == version + 1
            latest = snapshot()
            assert all(latest)
        finally:
            release.set()
        assert future.result(timeout=5) is None
        assert snapshot() == latest


def test_recover_idle_version_gap_and_persist_zero_records(client: TestClient) -> None:
    from app.database import SessionLocal
    from app.models import Season

    admin = _login(client, "admin", "test-admin-secret")
    sid = client.get("/api/leaderboard").json()["season"]["id"]
    replay_manager.stop()
    try:
        with SessionLocal.begin() as db:
            season = db.get(Season, sid)
            assert season.replay_status == "idle"
            season.replay_requested_version += 1
        assert replay_manager.recover_pending() == [sid]
    finally:
        replay_manager.start()
    _wait_replay()
    replay_manager.reset_state()
    with SessionLocal() as db:
        season = db.get(Season, sid)
        assert season.replay_applied_version == season.replay_requested_version == 1
    url = f"/api/admin/seasons/{sid}"
    assert client.get(url + "/replay-status", headers=admin).json()["last_recalculated_records"] == 0
    assert client.post(url + "/recalculate", headers=admin).json()["last_recalculated_records"] == 0
    _wait_replay()


def test_unrated_contest_does_not_request_replay(client: TestClient) -> None:
    from app.database import SessionLocal
    from app.models import Season

    admin = _login(client, "admin", "test-admin-secret")
    contest = _import_replay_round(client, admin, rated=False)
    url = f"/api/admin/contests/{contest['id']}"
    assert client.patch(url, headers=admin, json={"weight": 2.0}).status_code == 200
    assert client.delete(url, headers=admin).status_code == 204
    with SessionLocal() as db:
        assert db.get(Season, contest["season_id"]).replay_requested_version == 0


def test_invalid_algorithm_config_rejected(client: TestClient) -> None:
    admin = _login(client, "admin", "test-admin-secret")
    for key, value in (
        ("history_len", 0), ("sig_0", "NaN"), ("beta", 0), ("sig_limit", -1),
        ("weight_limit", "inf"), ("drift_per_day", -1), ("history_len", None),
    ):
        response = client.post(
            "/api/admin/seasons", headers=admin,
            json={"name": "invalid", "algorithm_config": {key: value}},
        )
        assert response.status_code == 422, response.text


def _external_members(client):
    admin = _login(client, "admin", "test-admin-secret")
    users = [
        {"student_id": sid, "display_name": sid, "password": "pass123"}
        for sid in ("2026010001", "2026010002")
    ]
    response = client.post("/api/admin/users/batch", headers=admin, json={"users": users})
    assert response.status_code == 201, response.text
    return admin, _login(client, users[0]["student_id"], "pass123")


def test_exact_handle_and_canonical_conflicts(client, monkeypatch):
    admin, member = _external_members(client)
    assert client.patch("/api/admin/users/2026010002", headers=admin, json={"cf_handle": "abcXdef"}).is_success
    url = "/api/profile/handles"
    assert client.put(url, headers=member, json={"cf_handle": "abc_def", "verify_online": False}).is_success

    closed = []

    class Adapter:
        def fetch_one(self, handle, include_history):
            canonical = {"alias": "Canonical", "second": "CANONICAL", "taken": "ABCXDEF"}[handle]
            return PlatformRatingResult("codeforces", handle, "ok", canonical_handle=canonical)

        def close(self):
            closed.append(True)

    monkeypatch.setattr("app.platforms.sync_service.get_platform_adapter", lambda _: Adapter())
    response = client.put(url, headers=member, json={"cf_handles": ["alias", "second"]})
    assert [(r["handle"], r["is_primary"]) for r in response.json()] == [("Canonical", True)]
    assert client.put(url, headers=member, json={"cf_handle": "taken"}).status_code == 409
    assert len(closed) == 2
    assert client.get("/api/auth/me", headers=member).json()["cf_handles"] == ["Canonical"]


def test_admin_promote_preserves_secondary_and_list_precedence(client):
    admin, _ = _external_members(client)
    url = "/api/admin/users/2026010001"
    response = client.patch(url, headers=admin, json={
        "cf_handles": [" first ", "second", "FIRST"], "cf_handle": "ignored",
        "atcoder_handles": ["one", "two"],
    })
    assert response.json()["cf_handles"] == ["first", "second"]
    response = client.patch(url, headers=admin, json={"cf_handle": "third", "atcoder_handle": "two"})
    assert response.json()["cf_handles"] == ["third", "first", "second"]
    assert response.json()["atcoder_handles"] == ["two", "one"]
    assert client.patch("/api/admin/users/2026010002", headers=admin, json={"cf_handle": "SECOND"}).status_code == 409
    response = client.patch(url, headers=admin, json={
        "clear_cf_handle": True, "cf_handles": ["ignored"], "atcoder_handle": " ",
    })
    assert response.json()["cf_handles"] == response.json()["atcoder_handles"] == []


def test_manual_refresh_keeps_failed_account_and_continues(client, monkeypatch):
    _, member = _external_members(client)

    class Adapter:
        refreshing = False

        def fetch_one(self, handle, include_history):
            if not self.refreshing:
                return PlatformRatingResult("codeforces", handle, "ok", current_rating=1200, stats={"total_solved": 40})
            if handle == "gone":
                return PlatformRatingResult("codeforces", handle, "not_found", error="missing")
            return PlatformRatingResult("codeforces", handle, "ok", current_rating=1800)

    adapter = Adapter()
    monkeypatch.setattr("app.platforms.sync_service.get_platform_adapter", lambda _: adapter)
    assert client.put("/api/profile/handles", headers=member, json={"cf_handles": ["gone", "live"]}).is_success
    adapter.refreshing = True
    response = client.post("/api/profile/refresh-external", headers=member)
    gone, live = response.json()
    assert (gone["handle"], gone["sync_status"], gone["last_error"]) == ("gone", "not_found", "missing")
    assert gone["is_primary"] and gone["current_rating"] == 1200
    assert live["handle"] == "live" and live["current_rating"] == 1800
    assert gone["stats_json"] == live["stats_json"] == {"total_solved": 40}


def test_batch_sync_rechecks_identity_and_primary_after_http(client, monkeypatch):
    from sqlalchemy import select
    from app.database import SessionLocal
    from app.models import ExternalRating, User
    from app.platforms.sync_service import sync_all_bound_users

    admin, member = _external_members(client)
    url = "/api/admin/users/2026010001"
    assert client.patch(url, headers=admin, json={"cf_handles": ["first", "drop", "promote"]}).is_success
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.student_id == "2026010002"))
        user.cf_handle = "legacy"
        db.commit()
        stale = list(db.scalars(select(ExternalRating)))
        assert len(stale) == 3

        class Adapter:
            def fetch_many(self, handles, include_history):
                assert include_history and not db.in_transaction()
                assert set(handles) == {"first", "drop", "promote", "legacy"}
                assert client.patch(url, headers=admin, json={"cf_handles": ["promote", "first"]}).is_success
                return {h: PlatformRatingResult("codeforces", h, "ok", current_rating=1700) for h in handles}

        monkeypatch.setattr("app.platforms.sync_service.get_platform_adapter", lambda _: Adapter())
        summary = sync_all_bound_users(db)
        assert summary["codeforces"] == {"total": 4, "ok": 3, "failed": 1}
        assert not db.in_transaction()
    me = client.get("/api/auth/me", headers=member).json()
    assert me["cf_handles"] == ["promote", "first"]
    assert me["cf_handle"] == "promote"
    with SessionLocal() as db:
        assert {r.handle: (r.current_rating, r.is_primary) for r in db.scalars(select(ExternalRating))} == {
            "first": (1700, False), "promote": (1700, True), "legacy": (1700, True),
        }


def test_periodic_sync_lock_survives_commit_and_releases(client, monkeypatch):
    from app import main

    calls = []

    def sync(db, include_history, only_active):
        calls.append((include_history, only_active))
        db.commit()
        if len(calls) == 1:
            main._run_external_sync()

    monkeypatch.setattr(main, "sync_all_bound_users", sync)
    main._run_external_sync()
    assert calls == [(True, False)]
    main._run_external_sync()
    assert calls == [(True, False), (True, False)]


def test_batch_write_failure_isolated_per_account(client, monkeypatch):
    from sqlalchemy import select
    from app.database import SessionLocal
    from app.models import ExternalRating
    from app.platforms.sync_service import sync_all_bound_users

    admin, _ = _external_members(client)
    assert client.patch("/api/admin/users/2026010001", headers=admin, json={
        "cf_handles": ["before", "bad", "after"],
    }).is_success

    class Adapter:
        def fetch_many(self, handles, include_history):
            return {
                h: PlatformRatingResult("codeforces", h, "ok", current_rating=1600,
                                        rank_title="x" * 65 if h == "bad" else "expert")
                for h in handles
            }

    monkeypatch.setattr("app.platforms.sync_service.get_platform_adapter", lambda _: Adapter())
    with SessionLocal() as db:
        assert sync_all_bound_users(db)["codeforces"] == {"total": 3, "ok": 2, "failed": 1}
        assert {r.handle: r.current_rating for r in db.scalars(select(ExternalRating))} == {
            "before": 1600, "bad": None, "after": 1600,
        }


def test_multi_account_migration_repeat_and_downgrade_guard(client):
    from pathlib import Path
    import pytest
    from alembic.config import Config
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from alembic.script import ScriptDirectory
    from sqlalchemy import select
    from app.database import SessionLocal
    from app.models import ExternalRating

    admin, _ = _external_members(client)
    assert client.patch("/api/admin/users/2026010001", headers=admin, json={
        "cf_handles": ["first", "second"],
    }).is_success
    cfg = Config()
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parents[1] / "alembic"))
    migration = ScriptDirectory.from_config(cfg).get_revision("0003_multi_external_accounts").module
    with SessionLocal() as db, Operations.context(MigrationContext.configure(db.connection())):
        migration.upgrade()
        with pytest.raises(RuntimeError, match="Refusing lossy downgrade"):
            migration.downgrade()
        assert {r.handle: r.is_primary for r in db.scalars(select(ExternalRating))} == {
            "first": True, "second": False,
        }


def test_unrated_preview_and_import(client):
    admin, _ = _external_members(client)
    url = "/api/admin/contests"

    def ratings():
        return [client.get(f"/api/users/{sid}").json()["current_rating"]
                for sid in ("2026010001", "2026010002")]

    before = ratings()
    preview = client.post(
        url + "/preview", headers=admin, data={"format": "csv", "is_rated": "false"},
        files={"file": ("unrated.csv", b"student_id,solved\n2026010001,2\n2026010002,1\n")},
    )
    assert preview.status_code == 200, preview.text
    canonical = preview.json()["canonical"]
    assert canonical["is_rated"] is False
    warning = "本场比赛已设为 Unrated（不计分），导入后仅记录成绩，不会触发 Rating 变动"
    assert preview.json()["warnings"] == [warning]

    for file_flag, form, expected in [(False, {}, False), (True, {"is_rated": "false"}, False),
                                      (False, {"is_rated": "true"}, True)]:
        payload = dict(canonical, is_rated=file_flag, standings=[{"student_id": "2026010001", "solved": 2}])
        response = client.post(
            url + "/preview", headers=admin, data={"format": "canonical_json", **form},
            files={"file": ("contest.json", json.dumps(payload).encode())},
        )
        assert response.status_code == 200, response.text
        assert response.json()["canonical"]["is_rated"] is expected
        if not expected:
            assert response.json()["warnings"] == [warning]

    created = client.post(url, headers=admin, json=canonical)
    assert created.status_code == 201, created.text
    assert created.json()["is_rated"] is False
    _wait_replay()
    detail = client.get("/api/contests/unrated").json()
    assert detail["contest"]["is_rated"] is False
    assert len(detail["standings"]) == 2
    assert ratings() == before


def test_explicit_rank_preview_import_and_edit(client):
    admin, _ = _external_members(client)
    url = "/api/admin/contests"
    preview = client.post(
        url + "/preview", headers=admin, data={"format": "csv", "use_explicit_rank": "true"},
        files={"file": ("rank-only.csv", b"student_id,rank\n2026010001,2\n2026010002,1\n")},
    )
    assert preview.status_code == 200, preview.text
    canonical = preview.json()["canonical"]
    assert canonical["rank_mode"] == "explicit"
    assert [r["rank"] for r in canonical["standings"]] == [1, 2]
    created = client.post(url, headers=admin, json=canonical)
    assert created.status_code == 201, created.text
    _wait_replay()
    rows = client.get("/api/contests/rank-only").json()["standings"]
    assert [r["rank"] for r in rows] == [1, 2]
    assert rows[0]["student_id"] == "2026010002"
    assert rows[0]["delta"] > 0 > rows[1]["delta"]

    edited = client.patch(
        f"{url}/{created.json()['id']}", headers=admin,
        json={"standings": [{"student_id": r["student_id"], "rank": 3 - r["rank"]} for r in rows]},
    )
    assert edited.status_code == 200, edited.text
    _wait_replay()
    rows = client.get("/api/contests/rank-only").json()["standings"]
    assert [r["rank"] for r in rows] == [1, 2]
    assert rows[0]["student_id"] == "2026010001"
    assert rows[0]["delta"] > 0 > rows[1]["delta"]


def test_preview_malformed_and_oversized_uploads(client, monkeypatch):
    admin = _login(client, "admin", "test-admin-secret")
    url = "/api/admin/contests/preview"
    for fmt, filename, content, message in [
        ("canonical_json", "x.json", b'{"standings":[{"student_id":"a","solved":null}]}', "solved"),
        ("domjudge", "x.tsv", b"", "文件内容为空"),
        ("domjudge", "x.tsv", b" \n\t", "文件内容为空"),
        ("excel", "x.xlsx", b"invalid", "无法解析"),
        ("csv", "x.csv", b"student_id\n" + b"x" * 150_000, "无法解析"),
    ]:
        response = client.post(url, headers=admin, data={"format": fmt}, files={"file": (filename, content)})
        assert response.status_code == 400, response.text
        assert message in response.json()["detail"]

    monkeypatch.setattr("app.routers.admin.MAX_IMPORT_FILE_BYTES", 16)
    for key in ("file", "teams_file", "groups_file"):
        files = {"file": ("x.json", b"{}"), key: ("large.json", b"x" * 17)}
        response = client.post(url, headers=admin, files=files)
        assert response.status_code == 413, response.text


def test_public_queries_omit_blobs_and_return_last_delta(client):
    from sqlalchemy import event, select
    from app.database import SessionLocal
    from app.models import ExternalRating, User

    admin = _login(client, "admin", "test-admin-secret")
    _import_replay_round(client, admin)
    sid = "2026110001"
    with SessionLocal() as db:
        engine = db.get_bind()
        uid = db.scalar(select(User.id).where(User.student_id == sid))
        for platform, rating in [("codeforces", 1800), ("atcoder", 1600)]:
            db.add(ExternalRating(
                user_id=uid, platform=platform, handle="test", current_rating=rating,
                is_primary=True, stats_json={"solved": 10}, history_json=[{"rating": rating}],
            ))
        db.commit()

    expected = client.get("/api/contests/replay-round").json()["standings"][0]["delta"]
    statements = []

    def capture(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement.lower())

    event.listen(engine, "before_cursor_execute", capture)
    try:
        rows = client.get("/api/leaderboard").json()["rows"]
        contests = client.get("/api/contests").json()
    finally:
        event.remove(engine, "before_cursor_execute", capture)
    row = next(r for r in rows if r["student_id"] == sid)
    assert row["last_delta"] == expected > 0
    assert (row["cf_rating"], row["atcoder_rating"]) == (1800, 1600)
    assert contests[0]["participants_count"] == 2
    sql = " ".join(statements)
    assert "external_ratings" in sql and "rating_history" in sql
    assert all(column not in sql for column in ("stats_json", "history_json", "raw_import_json"))


def test_preview_parser_runs_outside_event_loop(client, monkeypatch):
    import asyncio
    from app.importers import ExcelCSVImporter

    original = ExcelCSVImporter.parse
    calls = []

    def checked_parse(self, *args):
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            loop = None
        calls.append(loop)
        return original(self, *args)

    monkeypatch.setattr(ExcelCSVImporter, "parse", checked_parse)
    admin = _login(client, "admin", "test-admin-secret")
    response = client.post(
        "/api/admin/contests/preview", headers=admin, data={"format": "csv"},
        files={"file": ("x.csv", b"student_id,solved\n2026010001,1\n")},
    )
    assert response.status_code == 200, response.text
    assert calls == [None]


def test_name_only_import_bindings_and_backfill(client: TestClient):
    from app.database import SessionLocal
    from app.models import Contest

    client.headers.update(_login(client, "admin", "test-admin-secret"))
    users, url = "/api/admin/users", "/api/admin/contests"
    a, b, c, d, e = [f"202600080{i}" for i in range(1, 6)]
    assert client.post(users + "/batch", json={"users": [
        {"student_id": sid, "display_name": name, "grade": "2026级"}
        for sid, name in [(a, "Alice"), (b, "王明"), (c, "王明"), (d, "张三")]
    ]}).is_success
    for sid in (b, d):
        assert client.patch(f"{users}/{sid}", json={"is_active": False}).is_success

    for fmt, column, values in [
        ("ioi", "score", [75, 80, 90, 95]),
        ("award", "award", ["铜奖", "银奖", "金奖", "金奖"]),
        ("csv", "solved", [3, 4, 5, 6]),
    ]:
        csv = f"name,{column}\n" + "".join(
            f"{name},{value}\n" for name, value in zip(["aLiCe", "王明", "* 张三", "赵新星"], values)
        )
        response = client.post(url + "/preview", data={"format": fmt}, files={"file": ("test.csv", csv.encode())})
        assert response.status_code == 200, response.text
        preview = response.json()
        rows = {r["raw_name"]: r for r in preview["rows"]}
        assert all(r["student_id"] is None for r in rows.values())
        assert rows["aLiCe"]["match_status"] == "matched_name"
        assert rows["aLiCe"]["matched_student_id"] == a
        assert rows["aLiCe"]["matched_grade"] == "2026级"
        assert rows["王明"]["match_status"] == "ambiguous_name"
        assert [u["student_id"] for u in rows["王明"]["candidates"]] == [c, b]
        assert rows["* 张三"]["user_is_active"] is False
        assert rows["赵新星"]["match_status"] == "unmatched"
        assert not preview["unmatched_student_ids"]
        warnings = " ".join(preview["warnings"])
        assert all(token in warnings for token in ["姓名", "重名", "王明", "停用", d, "张三", "未匹配"])
        assert "10 位数字" not in warnings

    payload = preview["canonical"]
    ka, kb, kd, ke = [rows[name]["row_key"] for name in ["aLiCe", "王明", "* 张三", "赵新星"]]
    for invalid in [{ka: a, kb: a}, {kb: e}, {"bogus": a}]:
        assert client.post(url, json={**payload, "row_bindings": invalid}).status_code == 400
    result = client.post(url, json={**payload, "row_bindings": {kb: b, kd: None}}).json()
    assert result["participants_count"] == 2
    _wait_replay()
    cid = result["id"]
    roster = f"{url}/{cid}/roster"
    season = f"/api/admin/seasons/{result['season_id']}"
    pending = season + "/pending-backfills"

    def read_rows():
        return {r["row_key"]: r for r in client.get(roster).json()["rows"]}

    saved = read_rows()
    assert len(saved) == 4 and saved[kb]["match_status"] == "manual"
    assert saved[kb]["bound_student_id"] == b and not saved[kb]["user_is_active"]
    assert not saved[kd]["included"] and not client.get(pending).json()["members"]
    assignments = [{"row_key": ka, "student_id": a}, {"row_key": kb, "student_id": c, "is_rated": False}]
    for key, sid, code in [(ke, a, 422), (ka, d, 422), ("bogus", d, 400), (ke, e, 400)]:
        assert client.put(roster, json={"assignments": assignments + [
            {"row_key": key, "student_id": sid},
        ]}).status_code == code
    assert client.put(roster, json={"assignments": assignments}).is_success
    _wait_replay()
    saved = read_rows()
    assert saved[kb]["bound_student_id"] == c and not saved[kb]["is_rated"]
    assert client.post(users, json={"student_id": e, "display_name": "赵新星"}).is_success
    assert [m["student_id"] for m in client.get(pending).json()["members"]] == [e]
    response = client.post(season + "/backfill-members", json={"student_ids": [d, e]}).json()
    assert response["added_entries_count"] == 1 and response["replay_queued"]
    _wait_replay()
    assert client.get("/api/users/" + e).json()["current_rating"] > 1400
    assert client.get(pending).json()["members"] == []
    with SessionLocal() as db:
        contest = db.get(Contest, cid)
        assert contest.raw_import_json["standings"] == payload["standings"]
        assert contest.raw_import_json["row_bindings"] == {ka: a, kb: c, kd: None, ke: e}
        assert {entry.user.student_id: entry.rank for entry in contest.entries if entry.is_rated} == {e: 1, a: 2}


def test_name_claim_priority_and_roster_exclusion(client: TestClient):
    client.headers.update(_login(client, "admin", "test-admin-secret"))
    sid = "2026000888"
    assert client.post("/api/admin/users", json={"student_id": sid, "display_name": "李明"}).is_success
    url = "/api/admin/contests"
    result = client.post(url, json={
        "contest_id": "claims", "title": "Claims", "contest_time": "2026-10-01T12:00:00Z",
        "standings": [
            {"name": "李明", "solved": 9}, {"name": "李明", "student_id": "9999999999", "solved": 8},
            {"student_id": sid, "solved": 1},
        ],
    }).json()
    assert result["participants_count"] == 1
    _wait_replay()
    roster = f"{url}/{result['id']}/roster"
    pending = f"/api/admin/seasons/{result['season_id']}/pending-backfills"
    rows = client.get(roster).json()["rows"]
    assert [r["match_status"] for r in rows] == ["ambiguous_name", "unmatched", "matched_id"]
    assert rows[0]["candidates"][0]["student_id"] == sid
    assert client.get(pending).json()["contest_ambiguous_counts"] == {str(result["id"]): 1}
    assert client.put(roster, json={"assignments": [{"row_key": "row:1", "student_id": sid}]}).is_success
    _wait_replay()
    assert client.get(roster).json()["rows"][0]["included"]
    assert client.put(roster, json={"assignments": []}).is_success
    _wait_replay()
    assert not client.get(pending).json()["members"]


def test_reuse_verified_external_handles(client, monkeypatch):
    from app.schemas import ExternalRatingOut

    _, member = _external_members(client)
    calls = []

    class Adapter:
        def fetch_one(self, handle, include_history):
            calls.append(handle)
            return PlatformRatingResult("codeforces", handle, "ok", current_rating=1500,
                                        canonical_handle=handle.title())

    monkeypatch.setattr("app.platforms.sync_service.get_platform_adapter", lambda _: Adapter())

    def save(handles):
        response = client.put("/api/profile/handles", headers=member, json={"cf_handles": handles})
        assert response.is_success, response.text
        # PostgreSQL can return the same instant in the server's local timezone.
        return [ExternalRatingOut.model_validate(row).model_dump() for row in response.json()]

    initial = save(["alpha", "beta"])
    assert calls == ["alpha", "beta"]
    calls.clear()
    assert save(["ALPHA", "Beta"]) == initial
    reordered = save(["beta", "Alpha"])
    assert calls == []
    assert [row["handle"] for row in reordered] == ["Beta", "Alpha"]
    assert reordered[0]["synced_at"] == initial[1]["synced_at"]
    assert reordered[0]["is_primary"] and not reordered[1]["is_primary"]
    rows = save(["BETA", "gamma"])
    assert calls == ["gamma"]
    assert [row["handle"] for row in rows] == ["Beta", "Gamma"]
    assert client.get("/api/auth/me", headers=member).json()["cf_handle"] == "Beta"


def test_login_limiter_per_account_and_expiry(client, monkeypatch):
    from app.config import get_settings

    settings = get_settings()
    monkeypatch.setattr(settings, "login_max_failures", 2)
    monkeypatch.setattr(settings, "login_window_seconds", 100)
    monkeypatch.setattr(settings, "login_lockout_seconds", 30)
    now = 1000.0
    monkeypatch.setattr("app.login_limiter.monotonic", lambda: now)

    def fail(username):
        return client.post("/api/auth/login", json={"username": username, "password": "wrong"})

    assert fail("admin").status_code == 401
    _login(client, "admin", "test-admin-secret")
    assert fail("admin").status_code == 401
    now += 101
    assert fail("admin").status_code == 401
    assert fail(" ADMIN ").status_code == 401
    locked = client.post("/api/auth/login", json={"username": "admin", "password": "test-admin-secret"})
    assert locked.status_code == 429 and locked.headers["Retry-After"] == "30"
    assert "30 秒" in locked.json()["detail"]
    now += 1.5
    assert fail("admin").headers["Retry-After"] == "29"
    assert fail("unknown").status_code == 401
    assert fail("UNKNOWN").status_code == 401
    assert fail("unknown").status_code == 429
    now += 29
    _login(client, "admin", "test-admin-secret")
    assert fail("unknown").status_code == 429
    monkeypatch.setattr(settings, "login_max_failures", 0)
    assert fail("unknown").status_code == 401


def test_token_rotation_and_legacy_tokens(client):
    import jwt
    from app.config import get_settings
    from app.security import decode_access_token

    admin, member = _external_members(client)
    settings = get_settings()
    payload = decode_access_token(member["Authorization"].split()[1])
    assert payload.pop("tv") == 0
    assert payload["student_id"] == payload["display_name"] == "2026010001"

    def signed(claims):
        token = jwt.encode(claims, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)
        return {"Authorization": f"Bearer {token}"}

    legacy = signed(payload)
    assert client.get("/api/auth/me", headers=legacy).status_code == 200
    for version in ("0", False, None, 0.0, 1):
        invalid = client.get("/api/auth/me", headers=signed({**payload, "tv": version}))
        assert invalid.status_code == 401 and invalid.json()["detail"] == "Invalid or expired token"
    change = "/api/auth/change-password"
    body = {"old_password": "pass123", "new_password": "changed123"}
    assert client.post(change, headers=member, json={**body, "old_password": "wrong"}).status_code == 400
    response = client.post(change, headers=member, json=body)
    assert response.status_code == 200
    fresh = {"Authorization": "Bearer " + response.json()["access_token"]}
    assert decode_access_token(response.json()["access_token"])["tv"] == 1
    for old in (member, legacy):
        assert client.get("/api/auth/me", headers=old).status_code == 401
    assert client.get("/api/auth/me", headers=fresh).status_code == 200
    assert client.post("/api/admin/users/2026010001/reset-password", headers=admin,
                       json={"new_password": "reset123"}).is_success
    assert client.get("/api/auth/me", headers=fresh).status_code == 401
    _login(client, "2026010001", "reset123")


def test_season_errors_only_for_authenticated_admins(client):
    from app.database import SessionLocal
    from app.models import Season

    admin, member = _external_members(client)
    with SessionLocal() as db:
        db.query(Season).one().replay_error = "private traceback"
        db.commit()
    updated = client.post("/api/auth/change-password", headers=admin,
                          json={"old_password": "test-admin-secret", "new_password": "new-admin-secret"})
    assert updated.is_success
    fresh = {"Authorization": "Bearer " + updated.json()["access_token"]}
    for headers in ({}, member, admin, fresh):
        for path in ("/api/seasons", "/api/leaderboard", "/api/users/2026010001"):
            data = client.get(path, headers=headers).json()
            season = data[0] if path == "/api/seasons" else data["season"]
            assert season["replay_error"] == ("private traceback" if headers == fresh else None)
