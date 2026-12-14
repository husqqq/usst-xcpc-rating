"""Frozen standings use the original roster, even across full background replays."""

import pytest
from sqlalchemy import select, update

from app.database import SessionLocal
from app.models import ExternalRating, Season, SeasonLeaderboardSnapshot, User
from app.rating.replay_worker import replay_manager

A, B, C, D = ("2026000001", "2026000002", "2026000003", "2026000004")
SEASONS = "/api/admin/seasons"


@pytest.fixture
def admin(client):
    token = client.post("/api/auth/login", json={
        "username": "admin", "password": "test-admin-secret",
    }).json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}
    result = client.post("/api/admin/users/batch", headers=headers, json={"users": [
        {"student_id": sid, "display_name": f"姓名{i}", "grade": grade, "is_active": sid != D}
        for i, (sid, grade) in enumerate(zip((A, B, C, D), ("2026级", "2025级", "2025级", "2024级")))
    ]})
    assert len(result.json()["created"]) == 4
    return headers


def add_round(client, admin, day=1, order=(A, B), season_id=None):
    result = client.post("/api/admin/contests", headers=admin, json={
        "season_id": season_id, "contest_id": f"match-{day}", "title": "训练赛",
        "contest_time": f"2026-10-{day:02d}T14:00:00+08:00",
        "standings": [{"student_id": sid, "solved": 5 - i} for i, sid in enumerate(order)],
    })
    assert result.status_code == 201, result.text
    assert replay_manager.wait_until_idle(timeout=10)
    return result.json()


def board(client, **params):
    result = client.get("/api/leaderboard", params=params)
    assert result.status_code == 200, result.text
    return result.json()


def create_season(client, admin, current=True):
    result = client.post(f"{SEASONS}/reset", headers=admin, json={
        "name": "新赛季", "set_as_current": current,
    })
    assert result.status_code == 201, result.text
    assert not result.json()["is_frozen"] and result.json()["frozen_at"] is None
    return result.json()["id"]


def retire_all():
    with SessionLocal.begin() as db:
        db.execute(update(User).where(User.role == "member").values(is_active=False))


def test_reset_preserves_grades_filters_and_identity_but_uses_latest_avatar(client, admin):
    old = add_round(client, admin)["season_id"]
    with SessionLocal.begin() as db:
        uid = db.scalar(select(User.id).where(User.student_id == B))
        for platform in ("codeforces", "atcoder"):
            db.add(ExternalRating(user_id=uid, platform=platform, handle="MyHandle",
                                  current_rating=1700, max_rating=1800, rank_title="expert"))
    filters = [{}, {"grade": "2025级", "search": "myhandle"}, {"only_played": True}]
    before = [board(client, **params) for params in filters]
    assert before[0]["grade_counts"] == {"2026级": 1, "2025级": 2}
    assert before[1]["rows"][0]["rank"] == 2
    assert before[1]["rows"][0]["overall_rank"] == 3
    assert before[2]["total_count"] == 2
    create_season(client, admin)
    retire_all()
    now = board(client)
    assert now["rows"] == now["available_grades"] == []
    assert now["grade_counts"] == {} and now["total_count"] == 0
    with SessionLocal.begin() as db:
        db.execute(update(User).where(User.id == uid).values(
            display_name="新名", grade="其他", avatar_version=42,
        ))
        db.execute(update(ExternalRating).values(current_rating=2000, handle="changed"))
    for params, original in zip(filters, before):
        frozen = board(client, season_id=old, **params)
        assert frozen["is_frozen"] and frozen["season"]["is_frozen"]
        assert frozen["frozen_at"] and frozen["frozen_at"] == frozen["season"]["frozen_at"]
        for row in original["rows"]:
            if row["student_id"] == B:
                row["avatar_url"] = f"/api/avatars/{uid}?v=42"
        for key in ("rows", "grade_counts", "available_grades", "total_count"):
            assert frozen[key] == original[key]


def test_history_visibility_depends_on_original_membership(client, admin):
    old = add_round(client, admin, order=(A, B, D))["season_id"]
    before = client.get(f"/api/users/{A}").json()
    create_season(client, admin)
    retire_all()
    assert not client.get(f"/api/users/{A}").json()["season_rating_visible"]
    profile = client.get(f"/api/users/{A}?season_id={old}").json()
    assert profile["season_rating_visible"] and not profile["user"]["is_active"]
    assert profile["history"] and profile["current_rating"] > 1400
    for key in ("current_rating", "max_rating", "contests_count", "history"):
        assert profile[key] == before[key]
    standings = client.get("/api/contests/match-1").json()["standings"]
    assert [r["rating_visible"] for r in standings] == [True, True, False]
    assert standings[0]["perf_rating"] is not None and standings[0]["delta"] > 0
    assert client.patch(f"/api/admin/users/{D}", headers=admin, json={"is_active": True}).is_success
    assert not client.get(f"/api/users/{D}?season_id={old}").json()["season_rating_visible"]
    assert client.get("/api/contests/match-1").json()["standings"][-1]["rating_visible"]


def test_replay_refreshes_only_frozen_scores_and_ranks(client, admin):
    first = add_round(client, admin)
    old = first["season_id"]
    second = add_round(client, admin, 2, (B, A))
    create_season(client, admin)
    retire_all()
    before = board(client, season_id=old)
    endpoint = f"/api/admin/contests/{first['id']}"
    assert client.patch(endpoint, headers=admin, json={"weight": 5}).is_success
    assert replay_manager.wait_until_idle(timeout=10)
    after = board(client, season_id=old)
    assert after["season"]["replay_status"] == "idle"
    assert before["frozen_at"] == after["frozen_at"]
    assert before["rows"] != after["rows"]
    assert {r["student_id"] for r in after["rows"]} == {A, B, C}
    assert after["rows"][0]["student_id"] == A
    for rank, row in enumerate(after["rows"], 1):
        history = client.get(f"/api/users/{row['student_id']}?season_id={old}").json()["history"]
        ratings = [1400] + [h["new_rating"] for h in history]
        assert row["current_rating"] == ratings[-1] and row["max_rating"] == max(ratings)
        assert row["contests_count"] == len(history)
        assert row["last_delta"] == (history[-1]["delta"] if history else None)
        assert row["overall_rank"] == rank
    with SessionLocal() as db:
        stored = db.scalars(select(SeasonLeaderboardSnapshot).where(
            SeasonLeaderboardSnapshot.season_id == old
        ).order_by(SeasonLeaderboardSnapshot.overall_rank)).all()
        assert [(s.student_id, s.overall_rank) for s in stored] == [
            (r["student_id"], r["rank"]) for r in after["rows"]
        ]
    late = add_round(client, admin, 3, (D, B), old)
    assert {r["student_id"] for r in board(client, season_id=old)["rows"]} == {A, B, C}
    for contest in (first, second, late):
        assert client.delete(f"/api/admin/contests/{contest['id']}", headers=admin).status_code == 204
        assert replay_manager.wait_until_idle(timeout=10)
    reset = board(client, season_id=old)["rows"]
    assert [r["student_id"] for r in reset] == [A, B, C]
    assert all(r["current_rating"] == r["max_rating"] == 1400 and
               r["contests_count"] == 0 and r["last_delta"] is None for r in reset)


@pytest.mark.parametrize("state", ["queued", "running"])
def test_busy_seasons_reject_freeze_and_switch(client, admin, state):
    old = board(client)["season"]["id"]
    target = create_season(client, admin, current=False)
    with SessionLocal.begin() as db:
        db.execute(update(Season).values(replay_status=state))
    result = client.post(f"{SEASONS}/reset", headers=admin, json={"name": "blocked"})
    assert result.status_code == 409
    assert result.json()["detail"] == "请等待当前赛季后台重算完成后再开启新赛季"
    for action in ("activate", "freeze"):
        assert client.post(f"{SEASONS}/{target}/{action}", headers=admin).status_code == 409
    seasons = client.get("/api/seasons").json()
    assert len(seasons) == 2 and seasons[0]["id"] == old and seasons[0]["is_current"]
    assert all(s["frozen_at"] is None for s in seasons)


def test_activation_preserves_archive_until_explicit_manual_rebuild(client, admin):
    old = board(client)["season"]["id"]
    target = create_season(client, admin, current=False)
    url = f"{SEASONS}/{target}/freeze"
    assert client.post(url).status_code in (401, 403)
    assert client.post(f"{SEASONS}/{old}/freeze", headers=admin).status_code == 409
    assert not board(client, season_id=target)["is_frozen"]
    frozen = client.post(url, headers=admin).json()
    assert frozen["is_frozen"] and frozen["frozen_at"]
    live = client.post(f"{SEASONS}/{target}/activate", headers=admin).json()
    assert not live["is_frozen"] and live["frozen_at"] == frozen["frozen_at"]
    retire_all()
    assert board(client)["rows"] == []
    assert board(client, season_id=old)["total_count"] == 3
    assert client.post(f"{SEASONS}/{old}/activate", headers=admin).is_success
    assert board(client, season_id=target)["total_count"] == 3
    refreshed = client.post(url, headers=admin).json()
    assert refreshed["frozen_at"] != frozen["frozen_at"]
    assert board(client, season_id=target)["rows"] == []
