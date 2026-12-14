"""Integration tests with real PostgreSQL and isolated HTTP transports."""

from datetime import timedelta
import html
import json

import httpx
import pytest

from app.database import SessionLocal
from app.models import ExternalContest, ExternalRating, User, utcnow
from app.platforms import online_contests_service as service
from app.platforms.nowcoder import NowCoderAdapter
from app.season_snapshot_service import freeze_season_leaderboard


def _login(client, username="admin", password="test-admin-secret"):
    response = client.post("/api/auth/login", json=dict(username=username, password=password))
    assert response.is_success, response.text
    return {"Authorization": "Bearer " + response.json()["access_token"]}


@pytest.fixture
def members(client):
    admin = _login(client)
    users = [dict(student_id=f"202601000{i}", grade="2026级", display_name=f"Member {i}", password="test123")
             for i in range(1, 5)]
    response = client.post("/api/admin/users/batch", headers=admin, json={"users": users})
    assert response.is_success, response.text
    return admin, _login(client, users[0]["student_id"], "test123")


def _mock(monkeypatch, handler):
    monkeypatch.setattr(service, "_client", lambda _: httpx.Client(transport=httpx.MockTransport(handler)))


def _contest(platform, cid, start):
    return ExternalContest(platform=platform, external_id=cid, start_time=start, url=f"https://example.org/{cid}",
                           title=cid, phase=service.phase_at(start, 7200, utcnow()), duration_seconds=7200)


def test_nowcoder_binding_leaderboard_profile_and_freeze(client, members, monkeypatch):
    from app.models import Season

    admin, member = members

    def handler(request):
        if request.url.path.endswith("/practice-coding"):
            return httpx.Response(200, text="<span>42</span>题已通过 81次提交")
        if request.url.path.endswith("/rating-history"):
            return httpx.Response(200, json={"data": [dict(contestId=14, rating=1888, changeValue=50, time=1700000000000)]})
        return httpx.Response(200, text='<a class="coder-name">阿星</a>')

    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        monkeypatch.setattr("app.platforms.sync_service.get_platform_adapter", lambda _: NowCoderAdapter(http, 0))
        url = "/api/profile/handles"
        assert client.put(url, headers=member, json={"nowcoder_handle": "x", "verify_online": False}).status_code == 422
        response = client.put(url, headers=member, json={"nowcoder_handles": ["123", " 456 ", "123"]})
        assert response.is_success, response.text
    profile = client.get("/api/users/2026010001").json()
    assert profile["user"]["nowcoder_handles"] == ["123", "456"]
    assert profile["training_summary"]["total_solved"] == profile["training_summary"]["nowcoder_solved"] == 84
    assert profile["external_ratings"][0]["stats_json"]["nickname"] == "阿星"
    assert client.patch("/api/admin/users/2026010002", headers=admin, json={"nowcoder_handle": "456"}).status_code == 409
    row = client.get("/api/leaderboard?search=456").json()["rows"][0]
    assert (row["nowcoder_handle"], row["nowcoder_rating"], row["nowcoder_rank_title"]) == ("123", 1888, "Purple")
    with SessionLocal() as db:
        season = db.get(Season, profile["season"]["id"])
        season.is_current = False
        db.flush()
        freeze_season_leaderboard(db, season)
        db.commit()
    cleared = client.patch("/api/admin/users/2026010001", headers=admin, json={"clear_nowcoder_handle": True})
    assert cleared.json()["nowcoder_handles"] == []
    assert client.get("/api/leaderboard?search=456").json()["rows"][0]["nowcoder_handles"] == ["123", "456"]


def test_schedule_sync_repeated_and_partial_failure(client, monkeypatch):
    admin = _login(client)
    now = int(utcnow().timestamp())
    blocked = False

    def handler(request):
        path = request.url.path
        if path.endswith("contest.list"):
            assert request.url.params == httpx.QueryParams(gym="false")
            rows = [dict(id=i, name=f"Round {i}", startTimeSeconds=now - i * 9000, durationSeconds=7200)
                    for i in range(-1, 29)]
            return httpx.Response(200, json={"result": rows})
        if path.endswith("contests.json"):
            return httpx.Response(200, json=[
                dict(id=cid, title=cid, start_epoch_second=now - 9000, duration_second=6000)
                for cid in ("abc300", "ahc20", "adt_1", "awc2")
            ])
        if path.endswith("/contests/"):
            if blocked:
                return httpx.Response(403)
            stamp = (utcnow() + timedelta(days=5)).strftime("%Y-%m-%d %H:%M:%S%z")
            return httpx.Response(200, text=f"""
                <div id="contest-table-upcoming"><table>
                <tr><td><time>{stamp}</time></td><td><a href="/contests/abc400">ABC 400</a></td><td>01:40</td></tr>
                <tr><td><time>{stamp}</time></td><td><a href="/contests/ahc100">AHC</a></td><td>03:00</td></tr>
                </table></div>""")
        assert path.endswith("vip-index")
        data = dict(contestName="牛客周赛", contestStartTime=(now + 5000) * 1000, contestDuration=7200000)
        raw = html.escape(html.escape(json.dumps(data)))
        return httpx.Response(200, text=f'<div data-id="67" data-json="{raw}"></div>')

    _mock(monkeypatch, handler)
    url = "/api/admin/online-contests/sync"
    assert client.post(url).status_code == 401
    assert client.post(url, headers=admin).json() == {"codeforces": 27, "atcoder": 2, "nowcoder": 1}
    blocked = True
    assert client.post(url, headers=admin).json() == {"codeforces": 27, "atcoder": 1, "nowcoder": 1}
    rows = client.get("/api/online-contests").json()
    assert len(rows) == 30
    assert client.get("/api/online-contests?platform=atcoder&phase=BEFORE").json()[0]["duration_seconds"] == 6000
    assert client.get("/api/online-contests?phase=CODING").json()[0]["external_id"] == "0"
    assert client.get("/api/online-contests?platform=nowcoder").json()[0]["title"] == "牛客周赛"


def test_cf_refresh_ties_dedup_and_cooldown(client, members, monkeypatch):
    admin, member = members
    start = utcnow() - timedelta(days=1)
    with SessionLocal() as db:
        db.add(_contest("codeforces", "123", start))
        for i in range(1, 5):
            user = db.query(User).filter_by(student_id=f"202601000{i}").one()
            db.add(ExternalRating(user_id=user.id, handle=f"cf{i}", is_primary=True, platform="codeforces",
                                  current_rating=i * 100))
            if i == 1:
                db.add(ExternalRating(user_id=user.id, handle="alt", platform="codeforces",
                                      stats_json={"solved_problems": {"123B": [int(start.timestamp()) + 7200, 900]}}))
        db.commit()

    def handler(request):
        assert dict(request.url.params) == {"contestId": "123"}
        if request.url.path.endswith("ratingChanges"):
            return httpx.Response(200, json={"result": [dict(handle="ALT", oldRating=1600, newRating=1610)]})
        assert request.url.path.endswith("contest.standings")
        problems = [dict(index=l, name=l, points=500, rating=800) for l in "ABC"]
        rows = [
            dict(party={"members": [{"handle": h}]}, rank=rank, points=500, penalty=10, problemResults=[
                dict(points=500, bestSubmissionTimeSeconds=128, rejectedAttemptCount=1),
                dict(points=0, rejectedAttemptCount=2), {},
            ]) for h, rank in [("CF1", 100), ("cf2", 4), ("cf3", 4), ("cf4", 12), ("Alt", 1), ("other", 2)]
        ]
        return httpx.Response(200, json={"result": {"problems": problems, "rows": rows}})

    _mock(monkeypatch, handler)
    url = "/api/online-contests/codeforces/123"
    assert client.post(url + "/refresh").status_code == 401
    response = client.post(url + "/refresh", headers=member)
    assert response.is_success, response.text
    detail = response.json()
    assert detail == client.get(url).json()
    assert [r["team_rank"] for r in detail["results"]] == [1, 2, 2, 4]
    assert detail["bound_members"][0]["primary_handle"] == "cf4"
    assert detail["bound_members"][-1]["handles"] == ["cf1", "alt"]
    best = detail["results"][0]
    assert (best["handle"], best["rating_delta"], best["solved_count"]) == ("alt", 10, 1)
    assert best["problems"]["A"]["time_seconds"] == 128
    assert best["problems"]["B"]["status"] == "upsolved"
    assert detail["results"][1]["problems"]["B"]["status"] == "wa"
    assert best["problems"]["C"]["status"] == "none"
    assert client.post(url + "/refresh", headers=member).status_code == 429
    assert client.post(url + "/refresh", headers=admin).is_success
    summary = client.get("/api/online-contests?limit=1").json()[0]
    assert summary["bound_members_count"] == summary["participants_count"] == 4
    _mock(monkeypatch, lambda _: httpx.Response(503))
    assert client.post(url + "/refresh", headers=admin).status_code == 502
    assert client.get(url).json()["results"] == detail["results"]


def test_atcoder_fallback_and_nowcoder_strict_uid(client, members, monkeypatch):
    admin, _ = members
    start = utcnow() - timedelta(days=1)
    epoch = int(start.timestamp())
    with SessionLocal() as db:
        user = db.query(User).filter_by(student_id="2026010001").one()
        db.add_all([
            _contest("atcoder", "abc1", start), _contest("nowcoder", "45", start),
            ExternalRating(user_id=user.id, handle="alpha", platform="atcoder", history_json=[
                dict(contest_screen="abc1.contest.atcoder.jp", old_rating=800, new_rating=822, rank=55, performance=1100),
            ]),
            ExternalRating(user_id=user.id, handle="456", platform="nowcoder", stats_json={"nickname": "牛友"},
                           history_json=[dict(contest_id=45, old_rating=1600, new_rating=1602)]),
        ])
        db.commit()

    def handler(request):
        path = request.url.path
        if path.endswith("contest-problem.json"):
            return httpx.Response(200, json=[dict(contest_id="abc1", problem_id=i.lower(), problem_index=i) for i in "ABC"])
        if path.endswith("problem-models.json"):
            return httpx.Response(200, json={"a": {"difficulty": 712}})
        if path.endswith("results/json"):
            return httpx.Response(403)
        if path.endswith("submissions"):
            assert dict(request.url.params) == {"user": "alpha", "from_second": str(epoch)}
            return httpx.Response(200, json=[
                dict(contest_id="abc1", problem_id=pid, epoch_second=epoch + sec, result=verdict, point=100)
                for pid, sec, verdict in [("a", 210, "AC"), ("a", 170, "WA"), ("a", 220, "WA"),
                                          ("b", 400, "WA"), ("c", 500, "WA"), ("c", 7200, "AC")]
            ])
        assert request.url.params["id"] == "45"
        if path.endswith("status-list"):
            return httpx.Response(200, json={"data": {"data": [
                dict(userId=uid, index=index, submitTime=(epoch + 9000) * 1000, statusMessage="答案正确")
                for uid, index in [(456, "B"), (789, "C")]
            ]}})
        assert path.endswith("real-time-rank-data")
        assert request.url.params["limit"] == "50"
        if "searchUserName" not in request.url.params:
            return httpx.Response(200, json={"data": {"problemData": [
                dict(name=l, problemId=i, score=100) for i, l in enumerate("ABC", 1)
            ]}})
        assert request.url.params["searchUserName"] == "牛友"
        return httpx.Response(200, json={"data": {"rankData": [
            dict(uid=789, ranking=1),
            dict(uid=456, ranking=80, acceptedCount=1, totalScore=100, penaltyTime=1700000, scoreList=[
                dict(accepted=True, problemId=1, reachTime=500000, failedCount=1, firstBlood=True, score=100),
                dict(accepted=False, problemId=2, failedCount=2, score=0),
            ]),
        ]}})

    _mock(monkeypatch, handler)
    ac = client.post("/api/online-contests/atcoder/abc1/refresh", headers=admin).json()
    assert ac["contest"]["problems"][0]["rating"] == 712
    row = ac["results"][0]
    assert (row["performance"], row["rating_delta"], row["global_rank"]) == (1100, 22, 55)
    assert row["solved_count"] == 1 and row["points"] == 100
    assert [row["problems"][i]["status"] for i in "ABC"] == ["ac", "wa", "upsolved"]
    assert row["problems"]["A"]["wrong_count"] == 1
    nc = client.post("/api/online-contests/nowcoder/45/refresh", headers=admin).json()
    row = nc["results"][0]
    assert (row["handle_display"], row["global_rank"], row["rating_delta"]) == ("牛友", 80, 2)
    assert row["penalty_seconds"] == 1700
    assert row["problems"]["A"]["first_blood"] and row["problems"]["A"]["time_seconds"] == 500
    assert row["problems"]["B"]["status"] == "upsolved"
    assert row["problems"]["C"]["status"] == "none"


def test_homepage_offline_priority_and_crud(client, members):
    admin, member = members
    url = "/api/admin/offline-contests"
    home = "/api/upcoming-contests"
    assert client.get(url, headers=member).status_code == 403
    assert client.get(home).json() == []
    now = utcnow()
    with SessionLocal() as db:
        db.add_all(_contest("codeforces", str(i), now + timedelta(minutes=i)) for i in [-180, -30, 10, 20, 30])
        db.commit()
    assert [c["external_id"] for c in client.get(home).json()] == ["-30", "10", "20"]
    ids = []
    for i in [4, 3, 2, 1, -5]:
        response = client.post(url, headers=admin, json={
            "title": f"Offline {i}", "start_time": (now + timedelta(days=i)).isoformat(), "location": "402",
        })
        assert response.status_code == 201, response.text
        ids.append(response.json()["id"])
        if i == 4:
            cards = client.get(home).json()
            assert [c["kind"] for c in cards] == ["offline", "online", "online"]
            assert cards[0]["duration_seconds"] == 10800 and cards[1]["phase"] == "CODING"
    assert len(client.get(url, headers=admin).json()) == 5
    assert [c["title"] for c in client.get(home).json()] == ["Offline 1", "Offline 2", "Offline 3"]
    path = f"{url}/{ids[3]}"
    assert client.patch(path, headers=admin, json={"duration_minutes": 0}).status_code == 422
    updated = client.patch(path, headers=admin, json={"location": None, "note": "签到", "duration_minutes": 90})
    assert updated.json()["location"] is None and updated.json()["note"] == "签到"
    assert client.get(home).json()[0]["duration_seconds"] == 5400
    assert client.delete(path, headers=admin).status_code == 204
    assert client.delete(path, headers=admin).status_code == 404
    assert client.get(home).json()[0]["title"] == "Offline 2"


def test_ranks_without_global_places_use_score_then_penalty():
    from app.models import ExternalContestResult
    from app.platforms.online_standings import rank_results

    rows = [
        ExternalContestResult(user_id=uid, solved_count=solved, points=points, penalty_seconds=penalty)
        for uid, solved, points, penalty in [
            (1, 1, 90, 300), (2, 2, 100, 200), (3, 2, 110, 250),
            (4, 2, 100, 200), (5, 2, 100, 300), (1, 1, 95, 400),
        ]
    ]
    results = rank_results(rows)
    assert [(r.user_id, r.team_rank) for r in results] == [(3, 1), (2, 2), (4, 2), (5, 4), (1, 5)]
    assert results[-1].points == 95


def test_admin_can_hide_and_unhide_online_contests(client, members):
    admin_headers, member_headers = members
    now = utcnow()
    with SessionLocal() as db:
        c1 = _contest("codeforces", "kt-hero-1", now + timedelta(hours=2))
        c1.title = "Kotlin Heroes: Episode 12"
        c2 = _contest("codeforces", "cf-round-999", now + timedelta(hours=4))
        c2.title = "Codeforces Round 999"
        db.add_all([c1, c2])
        db.commit()
        c1_id = c1.id

    # Non-admin cannot hide
    assert client.patch(
        f"/api/admin/online-contests/{c1_id}", headers=member_headers, json={"is_hidden": True}
    ).status_code == 403

    # Admin hides Kotlin Heroes
    res = client.patch(
        f"/api/admin/online-contests/{c1_id}", headers=admin_headers, json={"is_hidden": True}
    )
    assert res.status_code == 200 and res.json()["is_hidden"] is True

    # Hidden contest disappears from public online-contests & homepage upcoming-contests
    assert [c["external_id"] for c in client.get("/api/online-contests").json()] == ["cf-round-999"]
    assert [c["external_id"] for c in client.get("/api/upcoming-contests").json()] == ["cf-round-999"]

    # Non-admin passing include_hidden=true still cannot see hidden contests
    assert [
        c["external_id"]
        for c in client.get("/api/online-contests?include_hidden=true", headers=member_headers).json()
    ] == ["cf-round-999"]

    # Admin with include_hidden=true sees both with is_hidden flag
    admin_list = client.get("/api/online-contests?include_hidden=true", headers=admin_headers).json()
    assert [(c["external_id"], c["is_hidden"]) for c in admin_list] == [
        ("kt-hero-1", True),
        ("cf-round-999", False),
    ]

    # Admin unhides
    res2 = client.patch(
        f"/api/admin/online-contests/{c1_id}", headers=admin_headers, json={"is_hidden": False}
    )
    assert res2.status_code == 200 and res2.json()["is_hidden"] is False
    assert [c["external_id"] for c in client.get("/api/online-contests").json()] == ["kt-hero-1", "cf-round-999"]


def test_admin_can_limit_upcoming_online_contests_by_days(client, members):
    admin_headers, member_headers = members
    now = utcnow()
    with SessionLocal() as db:
        db.add_all([
            _contest("codeforces", "coding-now", now - timedelta(minutes=20)),
            _contest("codeforces", "soon-2d", now + timedelta(days=2)),
            _contest("atcoder", "far-15d", now + timedelta(days=15)),
            _contest("nowcoder", "finished-20d", now - timedelta(days=20)),
        ])
        db.commit()

    # Default is unlimited (None)
    assert client.get("/api/online-contests/settings").json() == {"upcoming_days": None}
    assert {c["external_id"] for c in client.get("/api/online-contests").json()} == {
        "coding-now", "soon-2d", "far-15d", "finished-20d",
    }

    # Member cannot update settings
    assert client.put(
        "/api/admin/online-contests/settings", headers=member_headers, json={"upcoming_days": 7}
    ).status_code == 403

    # Admin limits upcoming contests to 7 days
    res = client.put(
        "/api/admin/online-contests/settings", headers=admin_headers, json={"upcoming_days": 7}
    )
    assert res.status_code == 200 and res.json() == {"upcoming_days": 7}
    assert client.get("/api/online-contests/settings").json() == {"upcoming_days": 7}

    # Far future BEFORE contest is filtered out; CODING, soon BEFORE, and FINISHED stay visible
    assert [c["external_id"] for c in client.get("/api/online-contests").json()] == [
        "coding-now", "soon-2d", "finished-20d",
    ]
    assert [c["external_id"] for c in client.get("/api/upcoming-contests").json()] == [
        "coding-now", "soon-2d",
    ]

    # Setting 0 or null restores unlimited
    res2 = client.put(
        "/api/admin/online-contests/settings", headers=admin_headers, json={"upcoming_days": 0}
    )
    assert res2.status_code == 200 and res2.json() == {"upcoming_days": None}
    assert [c["external_id"] for c in client.get("/api/upcoming-contests").json()] == [
        "coding-now", "soon-2d", "far-15d",
    ]
