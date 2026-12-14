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
    assert client.post("/api/admin/contests", headers=admin, json=preview["canonical"]).status_code == 400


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
