from datetime import timedelta
from threading import Event

import pytest

from app.database import SessionLocal
from app.models import ExternalContest, utcnow
from app.platforms import season_practice_backfill as backfill
from app.practice_rating_service import current_season

URL = "/api/admin/practice-rating/backfill"
manager = backfill.season_backfill_manager


def login(client, username="admin", password="test-admin-secret"):
    token = client.post("/api/auth/login", json=dict(username=username, password=password)).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def admin(client, monkeypatch):
    for attr in ("cf_delay", "other_delay", "min_backoff"):
        monkeypatch.setattr(manager, attr, 0)
    monkeypatch.setattr(backfill, "sync_online_contest_list", lambda db: {})
    monkeypatch.setattr(backfill, "sync_online_contest_standings", lambda db, contest: 0)
    monkeypatch.setattr(backfill, "sync_all_bound_users", lambda db, **kwargs: {})
    monkeypatch.setattr(backfill, "recalculate_season_practice_ratings", lambda db: 7)
    with SessionLocal() as db:
        season = current_season(db)
        season.start_at = utcnow() - timedelta(days=10)
        for i, cid in enumerate(["abc1", "abc2", "agc3", "abc4", "abc5", "abc6"]):
            db.add(ExternalContest(
                platform="atcoder", external_id=cid, title=cid, url="https://example.org",
                phase="BEFORE" if i == 4 else "FINISHED", is_hidden=i == 3,
                start_time=season.start_at + timedelta(days=i if i != 5 else -1),
                standings_synced_at=utcnow() if i == 0 else None,
            ))
        db.commit()
    return login(client)


def test_access(client, admin):
    user = dict(student_id="2026010001", display_name="member", grade="2026级", password="test123")
    assert client.post("/api/admin/users/batch", headers=admin, json={"users": [user]}).is_success
    member = login(client, user["student_id"], user["password"])
    for method in (client.get, client.post):
        assert method(URL).status_code == 401
        assert method(URL, headers=member).status_code == 403
    assert client.get(URL, headers=admin).json()["status"] == "idle"


def test_single_flight(client, admin, monkeypatch):
    entered, release = Event(), Event()

    def schedule(db):
        entered.set()
        assert release.wait(10)

    monkeypatch.setattr(backfill, "sync_online_contest_list", schedule)
    try:
        first = client.post(URL, headers=admin)
        assert first.status_code == 202 and first.json()["status"] == "running"
        assert entered.wait(5)
        assert client.post(URL, headers=admin).status_code == 409
        assert client.get(URL, headers=admin).json()["job_id"] == first.json()["job_id"]
    finally:
        release.set()
    assert manager.wait_until_idle()
    job = client.get(URL, headers=admin).json()
    assert job["status"] == "completed" and job["finished_at"]
    assert job["total_contests"] == job["processed_contests"] == job["ok_contests"] == 2
    assert job["failed_contests"] == 0 and job["scored_users"] == 7
    second = client.post(URL, headers=admin)
    assert second.status_code == 202 and second.json()["job_id"] != job["job_id"]
    assert manager.wait_until_idle()


@pytest.mark.parametrize("force,include,expected", [
    (False, False, ["abc2"]), (True, False, ["abc1", "abc2"]),
    (False, True, ["abc2", "agc3"]), (True, True, ["abc1", "abc2", "agc3"]),
])
def test_filters(client, admin, monkeypatch, force, include, expected):
    seen, synced_accounts = [], []
    monkeypatch.setattr(backfill, "sync_online_contest_standings", lambda db, c: seen.append(c.external_id))
    monkeypatch.setattr(
        backfill,
        "sync_all_bound_users",
        lambda db, include_history=True, only_active=False: synced_accounts.append((include_history, only_active)) or {},
    )
    assert client.post(URL, headers=admin, json=dict(force=force, all_contests=include)).status_code == 202
    assert manager.wait_until_idle()
    assert seen == expected
    assert synced_accounts == [(True, False)]


@pytest.mark.parametrize("all_failed", [False, True])
def test_failure(client, admin, monkeypatch, all_failed):
    def sync(db, contest):
        if all_failed or contest.external_id == "abc1":
            raise backfill.StandingsUnavailable("unavailable")

    monkeypatch.setattr(backfill, "sync_online_contest_standings", sync)
    assert client.post(URL, headers=admin).status_code == 202
    assert manager.wait_until_idle()
    job = manager.get_status()
    assert job.status == ("failed" if all_failed else "completed")
    assert job.processed_contests == 2
    assert job.failed_contests == (2 if all_failed else 1)
    assert job.ok_contests == 2 - job.failed_contests


@pytest.mark.parametrize("frozen", [False, True])
def test_no_active_season(client, admin, frozen):
    with SessionLocal() as db:
        season = current_season(db)
        season.is_current = False
        season.frozen_at = utcnow() if frozen else None
        db.commit()
    assert client.post(URL, headers=admin).status_code == 400
    assert manager.get_status().status == "idle"
