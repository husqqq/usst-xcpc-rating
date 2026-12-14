"""End-to-end integration tests against real PostgreSQL."""

from __future__ import annotations

import json
from fastapi.testclient import TestClient

from app.platforms.base import PlatformRatingResult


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
                {"student_id": "202601001", "display_name": "张三", "grade": "2026级", "password": "pass123"},
                {"student_id": "202601002", "display_name": "李四", "grade": "2026级", "password": "pass123"},
                {"student_id": "202601003", "display_name": "王五", "grade": "2026级", "password": "pass123"},
                {"student_id": "202601004", "display_name": "赵六", "grade": "2026级", "password": "pass123"},
            ]
        },
    )
    assert batch_resp.status_code == 201, batch_resp.text
    assert len(batch_resp.json()["created"]) == 4

    # Duplicate student_id must be rejected
    dup = client.post(
        "/api/admin/users",
        headers=admin_hdrs,
        json={"student_id": "202601001", "display_name": "重复学号"},
    )
    assert dup.status_code == 409

    # Regular member cannot access admin endpoints
    member_hdrs = _login(client, "202601001", "pass123")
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
        {"id": "1", "icpc_id": "202601001", "display_name": "张三"},
        {"id": "2", "icpc_id": "202601002", "display_name": "李四"},
        {"id": "3", "icpc_id": "202601003", "display_name": "王五"},
        {"id": "4", "icpc_id": "202601004", "display_name": "赵六"},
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

    # Import Contest #2 where 202601004 wins and 202601001 places 4th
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
                {"student_id": "202601004", "solved": 7, "penalty": 280},
                {"student_id": "202601003", "solved": 5, "penalty": 300},
                {"student_id": "202601002", "solved": 4, "penalty": 290},
                {"student_id": "202601001", "solved": 2, "penalty": 150},
            ],
        },
    )
    assert imp2.status_code == 201, imp2.text

    # Verify leaderboard has all 4 active members
    lb = client.get("/api/leaderboard").json()
    assert len(lb["rows"]) == 4

    # 4. Mark 202601004 as INACTIVE -> hidden from public leaderboard, still viewable on profile & contest detail
    deact = client.patch(
        "/api/admin/users/202601004", headers=admin_hdrs, json={"is_active": False}
    )
    assert deact.status_code == 200
    lb_after_inactive = client.get("/api/leaderboard").json()
    lb_sids = [r["student_id"] for r in lb_after_inactive["rows"]]
    assert "202601004" not in lb_sids
    assert len(lb_sids) == 3

    prof4 = client.get("/api/users/202601004").json()
    assert prof4["user"]["is_active"] is False
    assert len(prof4["history"]) == 2

    # 5. Non-incremental Event Replay: delete Contest #1 -> Contest #2 MUST recalculate from 1400!
    del_resp = client.delete(f"/api/admin/contests/{c1_id}", headers=admin_hdrs)
    assert del_resp.status_code == 204
    prof1 = client.get("/api/users/202601001").json()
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
    p1_ext = client.get("/api/users/202601001").json()
    ext_map = {e["platform"]: e for e in p1_ext["external_ratings"]}
    assert ext_map["codeforces"]["current_rating"] == 1720
    assert ext_map["atcoder"]["current_rating"] == 1280

    # Another member cannot steal the same CF handle
    member2_hdrs = _login(client, "202601002", "pass123")
    conflict_resp = client.put(
        "/api/profile/handles",
        headers=member2_hdrs,
        json={"cf_handle": "ZHANGSAN_CF", "verify_online": False},
    )
    assert conflict_resp.status_code == 409
