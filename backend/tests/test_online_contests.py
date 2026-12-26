"""Integration tests with real PostgreSQL and isolated HTTP transports."""

from datetime import timedelta
import html
import json

import httpx
import pytest

from app.database import SessionLocal
from app.models import ExternalContest, ExternalContestResult, ExternalRating, User, utcnow
from app.platforms import online_contests_service as service, online_standings as standings
from app.platforms.online_standings import FETCH_STANDINGS, _upsolves, rank_results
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
        if path.endswith("vip-end-index"):
            return httpx.Response(200, text="")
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
        if request.url.path.endswith("contest.status"):
            assert request.url.params["contestId"] == "123"
            return httpx.Response(200, json={"result": []})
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
    assert best["problems"]["A"]["ac_time"] == int(start.timestamp()) + 128
    assert best["problems"]["B"]["ac_time"] == int(start.timestamp()) + 7200
    assert all(r["problems"]["A"]["first_blood"] for r in detail["results"])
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
        assert request.url.params["limit"] == "0"
        assert request.url.params["onlyContestRank"] == "true"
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
    assert row["problems"]["A"]["ac_time"] == epoch + 210
    assert row["problems"]["C"]["ac_time"] == epoch + 7200
    nc = client.post("/api/online-contests/nowcoder/45/refresh", headers=admin).json()
    row = nc["results"][0]
    assert (row["handle_display"], row["global_rank"], row["rating_delta"]) == ("牛友", 80, 2)
    assert row["penalty_seconds"] == 1700
    assert row["problems"]["A"]["ac_time"] == epoch + 500
    assert row["problems"]["B"]["ac_time"] == epoch + 9000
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


def test_cf_post_contest_replay_counts_and_legacy_flags(client, members, monkeypatch):
    admin, _ = members
    start = utcnow() - timedelta(days=1)
    end = int(start.timestamp()) + 7200
    with SessionLocal() as db:
        db.add(_contest("codeforces", "321", start))
        for i, handle in enumerate(["live", "vp", "practice", "limited", "cached"], 1):
            user = db.query(User).filter_by(student_id=f"202601000{min(i, 4)}").one()
            cache = {"321A": [end - 1], "321D": {"first_ac": end}} if handle == "cached" else {}
            db.add(ExternalRating(user_id=user.id, platform="codeforces", handle=handle,
                                  stats_json={"solved_problems": cache}))
        db.commit()

    calls = []

    def sub(index, elapsed, verdict="OK", session=1):
        return dict(problem={"index": index}, relativeTimeSeconds=elapsed, verdict=verdict,
                    author=dict(participantType="VIRTUAL" if session else "PRACTICE", startTimeSeconds=session))

    def handler(request):
        if request.url.path.endswith("contest.standings"):
            assert dict(request.url.params) == {"contestId": "321"}
            return httpx.Response(200, json={"result": {
                "problems": [dict(index=i, name=i, points=100) for i in "ABCD"],
                "rows": [dict(party={"members": [{"handle": "LIVE"}]}, rank=7,
                              problemResults=[dict(points=100, bestSubmissionTimeSeconds=500)])],
            }})
        if request.url.path.endswith("ratingChanges"):
            return httpx.Response(200, json={"result": []})
        assert request.url.path.endswith("contest.status")
        handle = request.url.params["handle"]
        calls.append(handle)
        if handle == "live":
            return httpx.Response(200, json={"result": [
                dict(sub("B", 0, session=None), creationTimeSeconds=end + 77),
            ]})
        if handle == "limited" and calls.count(handle) == 1:
            return httpx.Response(429, headers={"Retry-After": "3"})
        if handle in ("limited", "cached"):
            return httpx.Response(200, json={"result": []})
        if handle == "practice":
            return httpx.Response(200, json={"result": [sub("B", 0, session=None)]})
        assert handle == "vp"
        return httpx.Response(200, json={"result": [
            sub("D", 1, session=2), sub("C", 0, session=None), sub("C", 40, "WRONG_ANSWER"),
            sub("B", 201), sub("A", 150, "WRONG_ANSWER"), sub("A", 127),
            sub("A", 60, "WRONG_ANSWER"), sub("A", 1, "COMPILATION_ERROR"),
        ]})

    _mock(monkeypatch, handler)
    waits = []
    monkeypatch.setattr(standings.time, "sleep", waits.append)
    url = "/api/online-contests/codeforces/321"
    response = client.post(url + "/refresh", headers=admin)
    assert response.is_success, response.text
    assert calls == ["live", "vp", "practice", "limited", "limited", "cached"]
    assert waits == [3]
    detail = response.json()
    assert detail["contest"]["participants_count"] == client.get("/api/online-contests").json()[0]["participants_count"] == 1
    rows = detail["results"]
    assert [r["participation_type"] for r in rows] == ["virtual", "official", "upsolve", "upsolve"]
    vp, live, practice, cached = rows
    assert live["problems"]["B"]["ac_time"] == end + 77
    assert live["problems"]["B"]["status"] == "upsolved"
    assert live["team_rank"] == 1 and live["global_rank"] == 7
    assert all(r["global_rank"] is None and r["team_rank"] is None for r in (vp, practice, cached))
    assert live["problems"]["A"]["first_blood"]
    assert not vp["problems"]["A"]["first_blood"]
    assert (vp["solved_count"], vp["points"], vp["penalty_seconds"]) == (2, 200, 1500)
    assert vp["problems"]["A"] == dict(status="ac", ac_time=None, time_seconds=127, points=100, wrong_count=1, first_blood=False)
    for row, indices in [(vp, "CD"), (practice, "B"), (cached, "D")]:
        for index in indices:
            assert row["problems"][index] == dict(status="upsolved", ac_time=end if row is cached else None,
                                                   time_seconds=None, points=None,
                                                   wrong_count=0, first_blood=False)
    assert cached["handle"] == "cached" and cached["problems"]["A"]["status"] == "none"
    assert practice["points"] is cached["points"] is None
    with SessionLocal() as db:
        for result in db.query(ExternalContestResult):
            cells = result.problems_json
            result.problems_json = {**cells, "A": {**cells["A"], "first_blood": result.handle != "live"}}
        db.commit()
    assert client.get(url).json()["results"] == rows
    with SessionLocal() as db:
        assert not db.query(ExternalContestResult).filter_by(handle="live").one().problems_json["A"]["first_blood"]


def test_atcoder_sliding_window_and_scattered_solves():
    contest = _contest("atcoder", "abc2", utcnow() - timedelta(days=1))
    epoch = int(contest.start_time.timestamp())
    attempts = {
        "fast": [("A", 0, "AC")], "slow": [("A", 20, "AC")],
        "vp": [("C", 7200, "AC"), ("A", 15000, "WA"), ("A", 15001, "CE"), ("A", 15004, "AC"),
               ("D", 15500, "WA"), ("B", 22200, "AC"), ("C", 30000, "AC")],
        "single": [("A", 7400, "AC"), ("A", 7500, "AC")],
        "scattered": [("A", 7200, "AC"), ("B", 14401, "AC")],
    }

    def handler(request):
        if request.url.path.endswith("contest-problem.json"):
            return httpx.Response(200, json=[dict(contest_id="abc2", problem_id=i, points=100) for i in "ABCD"])
        if request.url.path.endswith("submissions"):
            return httpx.Response(200, json=[
                dict(contest_id="abc2", problem_id=i, epoch_second=epoch + offset, result=v)
                for i, offset, v in reversed(attempts[request.url.params["user"]])
            ])
        return httpx.Response(404)

    accounts = [ExternalRating(user_id=i, handle=h) for i, h in enumerate(attempts)]
    accounts[2].synced_at = contest.start_time + timedelta(seconds=7300)
    accounts[2].stats_json = {"daily_sub": {}}
    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        _, rows = FETCH_STANDINGS["atcoder"](http, contest, accounts)
    vp, fast, slow, scattered, single = rank_results(rows, platform="atcoder")
    assert (vp.team_rank, fast.team_rank, slow.team_rank) == (None, 1, 2)
    assert fast.problems_json["A"]["first_blood"] and not slow.problems_json["A"]["first_blood"]
    assert (vp.participation_type, vp.solved_count, vp.points, vp.penalty_seconds) == ("virtual", 2, 200, 0)
    assert [vp.problems_json[i]["status"] for i in "ABCD"] == ["ac", "ac", "upsolved", "wa"]
    assert vp.problems_json["A"]["wrong_count"] == 1
    assert all(c["time_seconds"] is None and not c["first_blood"] for c in vp.problems_json.values())
    assert [scattered.handle, single.handle] == ["scattered", "single"]
    for row in (scattered, single):
        assert (row.participation_type, row.solved_count, row.points) == ("upsolve", 0, None)
        assert row.problems_json["A"]["status"] == "upsolved"


def _status_row(stamp, index="B", result="AC", **extra):
    return dict(uid=7, index=index, submitTime=stamp * 1000, result=result, **extra)


def _fetch_status_pages(responses, *, strict=False):
    pages = []

    def handler(request):
        page = len(pages) + 1
        pages.append(page)
        assert request.url.path.endswith("/status-list")
        assert dict(request.url.params) == dict(id="42", searchUserName="7", page=str(page), pageSize="50")
        return responses[page - 1]

    cells = {index: {"status": "none"} for index in "BC"}
    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        _upsolves(standings._nowcoder_status(http, "42", "7", 100, strict=strict), 100, [], cells)
    assert len(pages) == len(responses)
    return cells


@pytest.mark.parametrize("metadata", [
    {"basicInfo": {"pageCount": 2}}, {"pageCount": 2}, {"totalPage": 2}, {"totalPages": 2},
    {"basicInfo": {"totalCount": "5", "pageSize": 3}}, {"totalCount": 5, "pageSize": 3},
])
def test_nowcoder_earliest_upsolve_across_pages(metadata):
    first = [_status_row(160, result="WA"), _status_row(150), _status_row(140, result="WA")]
    second = [_status_row(130, "C"), _status_row(120), _status_row(110, userId=8)]
    cells = _fetch_status_pages([
        httpx.Response(200, json={"data": {"data": first, **metadata}}),
        httpx.Response(200, json={"data": {"list": second, **metadata}}),
    ])
    assert cells == {"B": {"status": "upsolved", "ac_time": 120},
                     "C": {"status": "upsolved", "ac_time": 130}}


def test_nowcoder_upsolve_cutoff_includes_end():
    rows = [_status_row(100, result="答案正确"), _status_row(99, "C")]
    cells = _fetch_status_pages([httpx.Response(200, json={"data": {"list": rows, "pageCount": 3}})])
    assert cells["B"]["ac_time"] == 100
    assert cells["C"]["status"] == "none"


@pytest.mark.parametrize("extra", [{}, {"submissionId": 42}, {"id": 42}])
def test_nowcoder_duplicate_status_page(extra):
    rows = [_status_row(120, **extra)] * 50
    cells = _fetch_status_pages([httpx.Response(200, json={"data": rows}) for _ in range(2)])
    assert cells["B"]["ac_time"] == 120


def test_nowcoder_upsolve_page_cap():
    cells = _fetch_status_pages([
        httpx.Response(200, json={"data": {"list": [_status_row(150 - page)], "pageCount": 20}})
        for page in range(1, 6)
    ])
    assert cells["B"]["ac_time"] == 145


@pytest.mark.parametrize("failure,error", [
    (httpx.Response(503), httpx.HTTPStatusError),
    (httpx.Response(200, content=b"invalid"), ValueError),
    (httpx.Response(200, json={"data": None}), ValueError),
    (httpx.Response(200, json=[]), ValueError),
])
def test_nowcoder_upsolve_second_page_failure(failure, error):
    first = httpx.Response(200, json={"data": {"list": [_status_row(120)], "pageCount": 2}})
    assert _fetch_status_pages([first, failure])["B"]["ac_time"] == 120
    with pytest.raises(error):
        _fetch_status_pages([first, failure], strict=True)


def test_nowcoder_team_first_blood_and_nonparticipant():
    contest = _contest("nowcoder", "42", utcnow() - timedelta(days=1))
    accounts = [ExternalRating(user_id=i, handle=str(i), stats_json={"nickname": str(i)}) for i in range(1, 5)]

    def handler(request):
        name = request.url.params.get("searchUserName")
        if not name:
            return httpx.Response(200, json={"data": {"problemData": [dict(name="A", problemId=1)]}})
        uid = int(name)
        if request.url.path.endswith("status-list"):
            return httpx.Response(200, json={"data": [
                dict(uid=4, index="A", accepted=True, submitTime=int(utcnow().timestamp()) * 1000),
            ]})
        scores = [dict(accepted=True, reachTime=20000 if uid == 1 else 10000, firstBlood=uid == 1)]
        rows = [dict(uid=uid, acceptedCount=1, ranking=uid, scoreList=scores)] if uid < 4 else []
        return httpx.Response(200, json={"data": {"rankData": rows}})

    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        _, rows = FETCH_STANDINGS["nowcoder"](http, contest, accounts)
    assert not rows[0].problems_json["A"]["first_blood"]
    rows = rank_results(rows)
    assert [r.problems_json["A"]["first_blood"] for r in rows] == [False, True, True, False]
    assert rows[-1].participation_type == "upsolve" and rows[-1].problems_json["A"]["status"] == "upsolved"


def test_account_priority_and_invalid_first_blood_times():
    def row(uid, kind, handle, count, elapsed=None):
        cells = {str(i): dict(status="upsolved", first_blood=True) for i in range(count)}
        cells["A"] = dict(status="ac", time_seconds=elapsed, first_blood=True)
        return ExternalContestResult(user_id=uid, participation_type=kind, handle=handle, problems_json=cells,
                                     solved_count=count if kind != "upsolve" else 0, penalty_seconds=0, global_rank=1)

    results = rank_results([
        row(1, "virtual", "a", 5, 0), row(1, None, "b", 1, -1), row(2, "upsolve", "c", 5),
        row(2, "virtual", "d", 1), row(2, "virtual", "e", 2), row(3, "upsolve", "f", 1),
        row(3, "upsolve", "g", 2), row(4, "official", "h", 1), row(5, "virtual", "i", 3),
    ])
    assert [r.handle for r in results] == ["i", "e", "b", "h", "g"]
    assert [r.team_rank for r in results] == [None, None, 1, 1, None]
    assert all(not c["first_blood"] for r in results for c in r.problems_json.values())


def test_cf_newcomer_and_out_of_competition_missing_from_standings(monkeypatch):
    monkeypatch.setattr(standings.time, "sleep", lambda _: None)
    start = utcnow() - timedelta(days=1)
    epoch = int(start.timestamp())
    end = epoch + 7200
    contest = _contest("codeforces", "2267", start)
    accounts = [
        ExternalRating(user_id=1, platform="codeforces", handle="ooc_player"),
        ExternalRating(user_id=2, platform="codeforces", handle="throttled_peer"),
        ExternalRating(user_id=3, platform="codeforces", handle="newcomer"),
        ExternalRating(
            user_id=4, platform="codeforces", handle="cached_newcomer",
            history_json=[dict(contest_id=2267, rank=2100, old_rating=500, new_rating=900)],
            stats_json={"solved_problems": {"2267A": [epoch + 300], "2267C": [end + 600]}},
        ),
    ]
    status_calls = []

    def handler(request):
        path = request.url.path
        if path.endswith("contest.standings"):
            assert dict(request.url.params) == {"contestId": "2267"}
            return httpx.Response(200, json={"result": {
                "problems": [dict(index=i, name=i, points=500) for i in "ABC"],
                "rows": [],
            }})
        if path.endswith("contest.ratingChanges"):
            return httpx.Response(200, json={"result": [
                dict(handle="newcomer", rank=1375, oldRating=622, newRating=1011),
            ]})
        assert path.endswith("contest.status")
        handle = request.url.params["handle"]
        status_calls.append(handle)
        if handle == "newcomer":
            return httpx.Response(200, json={"result": [
                dict(id=1, problem={"index": "A"}, relativeTimeSeconds=323, creationTimeSeconds=epoch + 323,
                     verdict="OK", author={"participantType": "CONTESTANT"}),
                dict(id=2, problem={"index": "B"}, relativeTimeSeconds=900, creationTimeSeconds=epoch + 900,
                     verdict="WRONG_ANSWER", author={"participantType": "CONTESTANT"}),
                dict(id=3, problem={"index": "B"}, relativeTimeSeconds=1200, creationTimeSeconds=epoch + 1200,
                     verdict="OK", author={"participantType": "CONTESTANT"}),
                dict(id=4, problem={"index": "C"}, relativeTimeSeconds=2147483647, creationTimeSeconds=end + 100,
                     verdict="OK", author={"participantType": "PRACTICE"}),
            ]})
        if handle == "ooc_player":
            return httpx.Response(200, json={"result": [
                dict(id=5, problem={"index": "A"}, relativeTimeSeconds=200, creationTimeSeconds=epoch + 200,
                     verdict="OK", author={"participantType": "OUT_OF_COMPETITION"}),
            ]})
        if handle == "throttled_peer" and status_calls.count(handle) == 1:
            return httpx.Response(400, json={"status": "FAILED", "comment": "Call limit exceeded"})
        return httpx.Response(200, json={"result": []})

    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        _, rows = FETCH_STANDINGS["codeforces"](http, contest, accounts)
    # Missing official accounts (ratingChanges / cached history) are fetched before other handles.
    assert status_calls[:2] == ["newcomer", "cached_newcomer"]
    assert status_calls.count("throttled_peer") == 2
    ranked = rank_results(rows, platform="codeforces")
    by_handle = {r.handle: r for r in ranked}
    assert set(by_handle) == {"newcomer", "cached_newcomer", "ooc_player"}

    nc = by_handle["newcomer"]
    assert (nc.participation_type, nc.global_rank, nc.team_rank, nc.solved_count) == ("official", 1375, 1, 2)
    assert (nc.old_rating, nc.new_rating, nc.rating_delta) == (622, 1011, 389)
    assert nc.problems_json["A"]["status"] == "ac" and nc.problems_json["B"]["wrong_count"] == 1
    assert nc.problems_json["C"]["status"] == "upsolved"

    cn = by_handle["cached_newcomer"]
    assert (cn.participation_type, cn.global_rank, cn.team_rank, cn.solved_count) == ("official", 2100, 3, 1)
    assert cn.problems_json["A"]["status"] == "ac" and cn.problems_json["C"]["status"] == "upsolved"

    ooc = by_handle["ooc_player"]
    assert (ooc.participation_type, ooc.global_rank, ooc.team_rank, ooc.solved_count) == ("official", None, 2, 1)
    assert ooc.problems_json["A"]["first_blood"] is True


def test_hidden_detail_refresh_and_precontest_guard(client, members, monkeypatch):
    admin, member = members
    with SessionLocal() as db:
        hidden = _contest("codeforces", "701", utcnow() - timedelta(days=1))
        hidden.is_hidden = True
        db.add_all([hidden, _contest("codeforces", "702", utcnow() + timedelta(hours=1))])
        db.commit()

    calls = []
    monkeypatch.setattr("app.routers.public.sync_online_contest_standings",
                        lambda db, contest: calls.append(contest.external_id))
    path = "/api/online-contests/codeforces/701"
    assert client.get(path).status_code == 404
    assert client.post(path + "/refresh").status_code == 401
    for response in (client.get(path, headers=member), client.post(path + "/refresh", headers=member)):
        assert response.status_code == 404
        assert response.json()["detail"] == "线上比赛不存在"
    for headers in (admin, member):
        response = client.post("/api/online-contests/codeforces/702/refresh", headers=headers)
        assert response.status_code == 400
        assert response.json()["detail"] == "比赛尚未开始，暂无法刷新赛况"
    assert calls == []
    assert client.get(path, headers=admin).status_code == 200
    assert client.post(path + "/refresh", headers=admin).status_code == 200
    assert calls == ["701"]


def test_offline_contest_urls(client, members):
    admin, _ = members
    path = "/api/admin/offline-contests"
    data = {"title": "Contest", "start_time": utcnow().isoformat()}
    for url in ("javascript:alert(1)", "data:text/html,test", "vbscript:test", "https://", "http:///path",
                "//example.org", "http://bad host/"):
        assert client.post(path, headers=admin, json={**data, "url": url}).status_code == 422
    for url in ("https://example.org/a", "http://example.org", None, "  "):
        response = client.post(path, headers=admin, json={**data, "url": url})
        assert response.status_code == 201
        assert response.json()["url"] == (url.strip() or None if url else None)
    edit = f"{path}/{response.json()['id']}"
    assert client.patch(edit, headers=admin, json={"url": "javascript:alert(1)"}).status_code == 422


def test_cf_rating_rank_and_inferred_icpc_penalty():
    contest = _contest("codeforces", "2295", utcnow() - timedelta(days=1))
    accounts = [ExternalRating(user_id=i, handle=h) for i, h in enumerate(["regular", "new"])]
    start = int(contest.start_time.timestamp())

    def handler(request):
        path = request.url.path
        if path.endswith("contest.standings"):
            return httpx.Response(200, json={"result": {
                "contest": {"type": "ICPC"}, "problems": [dict(index="A", name="A")],
                "rows": [dict(party={"members": [{"handle": "regular"}]}, rank=939, penalty=12,
                              problemResults=[dict(points=1, rejectedAttemptCount=1, bestSubmissionTimeSeconds=120)])],
            }})
        if path.endswith("contest.ratingChanges"):
            return httpx.Response(200, json={"result": [
                dict(handle="regular", rank=1161), dict(handle="new", rank=1043, oldRating=0, newRating=500),
            ]})
        assert path.endswith("contest.status")
        subs = [dict(author={"participantType": "CONTESTANT"}, problem={"index": "A"},
                     relativeTimeSeconds=t, creationTimeSeconds=start+t, verdict=v)
                for t, v in [(15, "WRONG_ANSWER"), (70, "OK")]]
        return httpx.Response(200, json={"result": subs if request.url.params["handle"] == "new" else []})

    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        _, rows = FETCH_STANDINGS["codeforces"](http, contest, accounts)
    new, regular = rank_results(rows)
    assert (new.global_rank, new.team_rank, new.penalty_seconds) == (1043, 1, 660)
    assert (regular.global_rank, regular.team_rank, regular.penalty_seconds) == (1161, 2, 720)
    assert contest.extra["cf_wrong_penalty_seconds"] == 600


@pytest.mark.parametrize("platform", ["codeforces", "atcoder"])
def test_incomplete_standings_leave_last_success_intact(members, monkeypatch, platform):
    monkeypatch.setattr(standings.time, "sleep", lambda _: None)
    calls = []

    def handler(request):
        if request.url.path.endswith("contest-problem.json"):
            return httpx.Response(200, json=[dict(contest_id="other", problem_id="other_a")])
        if request.url.path.endswith("contest.standings"):
            return httpx.Response(200, json={"result": {"problems": [dict(index="A", name="A")], "rows": []}})
        if request.url.path.endswith("contest.ratingChanges"):
            return httpx.Response(200, json={"result": [dict(handle="new", rank=78)]})
        if request.url.path.endswith("contest.status"):
            calls.append(request.url.params["handle"])
            return httpx.Response(429)
        return httpx.Response(404)

    with SessionLocal() as db, httpx.Client(transport=httpx.MockTransport(handler)) as http:
        member = db.query(User).filter_by(student_id="2026010001").one()
        contest = _contest(platform, "99", utcnow() - timedelta(days=1))
        contest.problems_json = [dict(index="A", problem_id="99A")]
        contest.standings_synced_at = previous = utcnow() - timedelta(hours=1)
        db.add(contest)
        db.flush()
        db.add(ExternalRating(user_id=member.id, platform=platform, handle="new"))
        db.add(ExternalContestResult(contest_id=contest.id, user_id=member.id, handle="new",
                                     global_rank=78, solved_count=1))
        db.commit()
        with pytest.raises(service.StandingsUnavailable):
            service.sync_online_contest_standings(db, contest, client=http)
        db.commit()  # The automatic refresher can commit successful sibling contests.
        db.expire_all()
        assert contest.standings_synced_at == previous
        assert contest.problems_json == [dict(index="A", problem_id="99A")]
        assert db.query(ExternalContestResult).one().solved_count == 1
        if platform == "codeforces":
            assert calls == ["new"] * 3


def test_atcoder_past_fifteen_pages_and_stalled_cursor(monkeypatch):
    monkeypatch.setattr(standings, "ATCODER_PAGE_SIZE", 2)

    def handler(request):
        n = int(request.url.params["from_second"])
        return httpx.Response(200, json=[
            dict(id=i, epoch_second=i, contest_id="abc1", problem_id="abc1_a", result="AC" if i == 16 else "WA")
            for i in range(n, min(n + 2, 17))
        ])

    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        rows = standings._submissions(http, "user", "abc1", 0)
        assert len(rows) == 17 and rows[-1]["result"] == "AC"
    with httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(200, json=rows[:2]))) as http:
        with pytest.raises(ValueError, match="cursor stalled"):
            standings._submissions(http, "user", "abc1", 0)


def _fake_revel_session(handle: str, session_key: str = "sess123", ts: str = "1800000000") -> str:
    return (
        f"sig{session_key}-%00SessionKey%3A{session_key}%00%00"
        f"UserScreenName%3A{handle}%00%00UserName%3A{handle}%00%00_TS%3A{ts}%00"
    )


def _atcoder_sub_row_html(cid: str, pid: str, handle: str, sid: int, ts_str: str, verdict: str, score: int) -> str:
    return (
        f"<tr>"
        f"<td><time class='fixtime'>{ts_str}</time></td>"
        f"<td><a href=\"/contests/{cid}/tasks/{pid}\">{pid}</a></td>"
        f"<td><a href=\"/users/{handle}\">{handle}</a></td>"
        f"<td>C++</td>"
        f"<td class=\"text-right submission-score\" data-id=\"{sid}\">{score}</td>"
        f"<td>100 Byte</td>"
        f"<td><span class='label label-success'>{verdict}</span></td>"
        f"<td><a href=\"/contests/{cid}/submissions/{sid}\">Detail</a></td>"
        f"</tr>"
    )


def test_atcoder_direct_standings_submissions_and_cookie_renewal(client, members, monkeypatch):
    from datetime import datetime, timezone
    from app.models import SystemSetting
    from app.platforms.atcoder_session import ATCODER_SESSION_KEY

    admin, member = members
    initial_cookie = _fake_revel_session("bot_helper", "key1", "1800000001")
    verified_cookie = _fake_revel_session("bot_helper", "key2", "1800000002")
    renewed_cookie = _fake_revel_session("bot_helper", "key3", "1800000003")

    # Non-admin blocked
    assert client.get("/api/admin/online-contests/atcoder-session", headers=member).status_code == 403
    assert client.put(
        "/api/admin/online-contests/atcoder-session",
        headers=member,
        json={"revel_session": initial_cookie},
    ).status_code == 403

    # Unconfigured initial state
    initial_status = client.get("/api/admin/online-contests/atcoder-session", headers=admin).json()
    assert initial_status["configured"] is False and initial_status["status"] == "unconfigured"

    # Anonymous/malformed cookie rejected with 422
    anon_cookie = "sig0-%00csrf_token%3Atok%00%00_TS%3A1800000000%00"
    assert client.put(
        "/api/admin/online-contests/atcoder-session",
        headers=admin,
        json={"revel_session": anon_cookie},
    ).status_code == 422

    # Valid cookie verified and saved (with REVEL_SESSION= prefix stripped)
    monkeypatch.setattr(
        "app.routers.admin.verify_atcoder_session",
        lambda token: (True, verified_cookie, None),
    )
    saved = client.put(
        "/api/admin/online-contests/atcoder-session",
        headers=admin,
        json={"revel_session": f"REVEL_SESSION={initial_cookie}; Path=/"},
    )
    assert saved.status_code == 200, saved.text
    saved_body = saved.json()
    assert saved_body["configured"] is True
    assert saved_body["source"] == "db"
    assert saved_body["status"] == "active"
    assert saved_body["account_handle"] == "bot_helper"
    assert "revel_session" not in saved_body

    # Set up abc489 contest (2026-12-20 12:00:00Z, 100 min = 6000s) and 3 members
    start = datetime(2026, 12, 20, 12, 0, 0, tzinfo=timezone.utc)
    epoch = int(start.timestamp())
    with SessionLocal() as db:
        c = ExternalContest(
            platform="atcoder", external_id="abc489", title="AtCoder Beginner Contest 489",
            phase="FINISHED", start_time=start, duration_seconds=6000,
            url="https://atcoder.jp/contests/abc489",
        )
        db.add(c)
        for idx, handle in enumerate(["hellllll", "vp_user", "up_user"], 1):
            u = db.query(User).filter_by(student_id=f"202601000{idx}").one()
            db.add(ExternalRating(user_id=u.id, platform="atcoder", handle=handle, is_primary=True))
        db.commit()

    seen_cookies = []

    def handler(request):
        host = request.url.host
        path = request.url.path
        if host == "kenkoooo.com":
            # Cookie must NEVER leak to non-AtCoder hosts, and Kenkoooo being 503 must not break sync.
            assert "cookie" not in {k.lower() for k in request.headers.keys()}
            return httpx.Response(503)
        if path.endswith("/standings/json"):
            seen_cookies.append(request.headers.get("Cookie"))
            return httpx.Response(
                200,
                headers={"Set-Cookie": f"REVEL_SESSION={renewed_cookie}; Path=/; HttpOnly; Secure"},
                json={
                    "Fixed": True,
                    "TaskInfo": [
                        {"Assignment": idx, "TaskName": f"Task {idx}", "TaskScreenName": f"abc489_{idx.lower()}"}
                        for idx in ("A", "B", "C", "D", "E")
                    ],
                    "StandingsData": [
                        {
                            "Rank": 1442,
                            "UserScreenName": "hellllll",
                            "IsRated": True,
                            "OldRating": 0,
                            "Rating": 203,
                            "TotalResult": {"Count": 5, "Accepted": 4, "Penalty": 1, "Score": 100000, "Elapsed": 2572_000_000_000},
                            "TaskResults": {
                                "abc489_a": {"Count": 2, "Failure": 1, "Penalty": 0, "Score": 10000, "Elapsed": 84_000_000_000, "Status": 1},
                                "abc489_b": {"Count": 2, "Failure": 2, "Penalty": 1, "Score": 20000, "Elapsed": 444_000_000_000, "Status": 1},
                                "abc489_c": {"Count": 1, "Failure": 1, "Penalty": 0, "Score": 30000, "Elapsed": 994_000_000_000, "Status": 1},
                                "abc489_d": {"Count": 1, "Failure": 1, "Penalty": 0, "Score": 40000, "Elapsed": 2272_000_000_000, "Status": 1},
                                "abc489_e": {"Count": 2, "Failure": 2, "Penalty": 0, "Score": 0, "Elapsed": 0, "Status": 10},
                            },
                        },
                    ],
                },
            )
        if path.endswith("/results/json"):
            return httpx.Response(200, json=[
                {"UserScreenName": "hellllll", "Place": 1442, "OldRating": 0, "NewRating": 203, "Performance": 1329},
            ])
        if path.endswith("/submissions"):
            seen_cookies.append(request.headers.get("Cookie"))
            user = request.url.params["f.User"]
            page = request.url.params.get("page", "1")
            if user == "hellllll":
                if page == "1":
                    # Post-contest upsolve on E (2026-12-20 23:10:00+0900 = start + 7800s) + pagination link
                    rows = _atcoder_sub_row_html("abc489", "abc489_e", "hellllll", 9002, "2026-12-20 23:10:00+0900", "AC", 450)
                    pager = '<a href="/contests/abc489/submissions?f.User=hellllll&page=2">Next</a>'
                    return httpx.Response(200, text=f"<table><tbody>{rows}</tbody></table>{pager}")
                rows = _atcoder_sub_row_html("abc489", "abc489_a", "hellllll", 9001, "2026-12-20 21:01:24+0900", "AC", 100)
                return httpx.Response(200, text=f"<table><tbody>{rows}</tbody></table>")
            if user == "vp_user":
                rows = (
                    _atcoder_sub_row_html("abc489", "abc489_b", "vp_user", 9102, "2026-12-21 10:20:00+0900", "AC", 200)
                    + _atcoder_sub_row_html("abc489", "abc489_a", "vp_user", 9101, "2026-12-21 10:05:00+0900", "AC", 100)
                )
                return httpx.Response(200, text=f"<table><tbody>{rows}</tbody></table>")
            if user == "up_user":
                rows = _atcoder_sub_row_html("abc489", "abc489_a", "up_user", 9201, "2026-12-21 12:00:00+0900", "AC", 100)
                return httpx.Response(200, text=f"<table><tbody>{rows}</tbody></table>")
        return httpx.Response(404)

    _mock(monkeypatch, handler)
    resp = client.post("/api/online-contests/atcoder/abc489/refresh", headers=admin)
    assert resp.status_code == 200, resp.text
    detail = resp.json()

    assert [p["index"] for p in detail["contest"]["problems"]] == ["A", "B", "C", "D", "E"]
    assert detail["contest"]["problems"][0]["title"] == "Task A"
    by_handle = {r["handle"]: r for r in detail["results"]}
    assert set(by_handle) == {"hellllll", "vp_user", "up_user"}

    h = by_handle["hellllll"]
    assert (h["participation_type"], h["global_rank"], h["solved_count"], h["points"], h["penalty_seconds"]) == (
        "official", 1442, 4, 1000, 2572,
    )
    assert (h["old_rating"], h["new_rating"], h["rating_delta"], h["performance"]) == (0, 203, 203, 1329)
    assert h["problems"]["A"]["status"] == "ac" and h["problems"]["A"]["wrong_count"] == 0
    assert h["problems"]["A"]["time_seconds"] == 84 and h["problems"]["A"]["ac_time"] == epoch + 84
    assert h["problems"]["B"]["status"] == "ac" and h["problems"]["B"]["wrong_count"] == 1
    assert h["problems"]["E"]["status"] == "upsolved" and h["problems"]["E"]["ac_time"] == epoch + 7800

    assert by_handle["vp_user"]["participation_type"] == "virtual"
    assert by_handle["vp_user"]["solved_count"] == 2 and by_handle["vp_user"]["points"] == 300
    assert by_handle["up_user"]["participation_type"] == "upsolve"
    assert by_handle["up_user"]["problems"]["A"]["status"] == "upsolved"

    # Renewed cookie was used for subsequent requests AND persisted back to DB
    assert seen_cookies[0] == f"REVEL_SESSION={verified_cookie}"
    assert seen_cookies[1] == f"REVEL_SESSION={renewed_cookie}"
    with SessionLocal() as db:
        stored = db.get(SystemSetting, ATCODER_SESSION_KEY).value_json
        assert stored["revel_session"] == renewed_cookie
        assert stored["status"] == "active"

    # Clear DB cookie
    cleared = client.put(
        "/api/admin/online-contests/atcoder-session",
        headers=admin,
        json={"revel_session": None, "verify": False},
    )
    assert cleared.status_code == 200 and cleared.json()["configured"] is False


def test_atcoder_session_expiry_marks_expired_and_falls_back_to_kenkoooo(client, members, monkeypatch):
    from app.models import SystemSetting
    from app.platforms.atcoder_session import ATCODER_SESSION_KEY

    admin, _ = members
    old_cookie = _fake_revel_session("bot_helper", "expiredkey", "1700000000")
    anon_cookie = "sig0-%00csrf_token%3Atok%00%00_TS%3A1800000000%00"
    start = utcnow() - timedelta(days=1)
    epoch = int(start.timestamp())

    with SessionLocal() as db:
        u = db.query(User).filter_by(student_id="2026010001").one()
        db.add(_contest("atcoder", "abc9", start))
        db.add(ExternalRating(user_id=u.id, platform="atcoder", handle="alpha"))
        db.add(SystemSetting(key=ATCODER_SESSION_KEY, value_json={
            "revel_session": old_cookie, "status": "active", "last_error": None,
        }))
        db.commit()

    def handler(request):
        path = request.url.path
        if path.endswith("/standings/json"):
            return httpx.Response(
                302,
                headers={
                    "Location": "/login?continue=https%3A%2F%2Fatcoder.jp%2Fcontests%2Fabc9%2Fstandings%2Fjson",
                    "Set-Cookie": f"REVEL_SESSION={anon_cookie}; Path=/; HttpOnly; Secure",
                },
            )
        if path.endswith("contest-problem.json"):
            return httpx.Response(200, json=[dict(contest_id="abc9", problem_id="abc9_a", problem_index="A")])
        if path.endswith("submissions") and request.url.host == "kenkoooo.com":
            return httpx.Response(200, json=[
                dict(id=1, contest_id="abc9", problem_id="abc9_a", epoch_second=epoch + 60, result="AC", point=100),
            ])
        return httpx.Response(404)

    _mock(monkeypatch, handler)
    resp = client.post("/api/online-contests/atcoder/abc9/refresh", headers=admin)
    assert resp.status_code == 200, resp.text
    assert resp.json()["results"][0]["solved_count"] == 1

    # Stored cookie must NOT be overwritten by anonymous cookie, and status must be marked expired
    with SessionLocal() as db:
        stored = db.get(SystemSetting, ATCODER_SESSION_KEY).value_json
        assert stored["revel_session"] == old_cookie
        assert stored["status"] == "expired"
        assert stored["last_error"]
    status = client.get("/api/admin/online-contests/atcoder-session", headers=admin).json()
    assert status["status"] == "expired" and status["account_handle"] == "bot_helper"


def test_schedule_sync_prunes_removed_ghost_contests(client, monkeypatch):
    admin = _login(client)
    now = utcnow()
    now_epoch = int(now.timestamp())
    stage = 1

    with SessionLocal() as db:
        synced_cf = _contest("codeforces", "2290", now - timedelta(days=2))
        synced_cf.standings_synced_at = now - timedelta(hours=3)
        ended_ghost = _contest("codeforces", "2291", now - timedelta(days=1))
        hidden_live = _contest("codeforces", "2299", now - timedelta(minutes=10))
        hidden_live.is_hidden = True
        db.add_all([synced_cf, ended_ghost, hidden_live])
        db.commit()

    def handler(request):
        path = request.url.path
        if path.endswith("contest.list"):
            if stage == 3:
                return httpx.Response(503)
            rows = [
                dict(id=2299, name="Kotlin Heroes", startTimeSeconds=now_epoch - 600, durationSeconds=7200),
                dict(id=2297, name="Round 1141", startTimeSeconds=now_epoch - 12000, durationSeconds=7200),
            ]
            if stage == 1:
                rows.append(dict(id=2298, name="Round 1142 (Div. 3)", startTimeSeconds=now_epoch - 600, durationSeconds=8100))
            else:
                rows.append(dict(id=2304, name="Round 1142 (Div. 3)", startTimeSeconds=now_epoch - 600, durationSeconds=10800))
            return httpx.Response(200, json={"result": rows})
        if path.endswith("contests.json"):
            return httpx.Response(200, json=[
                dict(id="abc300", title="ABC 300", start_epoch_second=now_epoch - 20000, duration_second=6000),
            ])
        if path.endswith("/contests/"):
            stamp = (now + timedelta(days=2)).strftime("%Y-%m-%d %H:%M:%S%z")
            cid = "abc401" if stage == 1 else "abc402"
            return httpx.Response(200, text=f"""
                <div id="contest-table-upcoming"><table>
                <tr><td><time>{stamp}</time></td><td><a href="/contests/{cid}">{cid.upper()}</a></td><td>01:40</td></tr>
                </table></div>""")
        return httpx.Response(200, text="")

    _mock(monkeypatch, handler)
    assert client.post("/api/admin/online-contests/sync", headers=admin).status_code == 200
    with SessionLocal() as db:
        cf_ids = {c.external_id for c in db.query(ExternalContest).filter_by(platform="codeforces")}
        ac_ids = {c.external_id for c in db.query(ExternalContest).filter_by(platform="atcoder")}
    # Unsynced ghost 2291 absent from contest.list is pruned; synced 2290 and hidden 2299 stay.
    assert cf_ids == {"2290", "2297", "2298", "2299"}
    assert ac_ids == {"abc300", "abc401"}

    stage = 2
    assert client.post("/api/admin/online-contests/sync", headers=admin).status_code == 200
    with SessionLocal() as db:
        cf_rows = {c.external_id: c for c in db.query(ExternalContest).filter_by(platform="codeforces")}
        ac_ids = {c.external_id for c in db.query(ExternalContest).filter_by(platform="atcoder")}
    assert set(cf_rows) == {"2290", "2297", "2299", "2304"}
    assert cf_rows["2299"].is_hidden is True
    assert ac_ids == {"abc300", "abc402"}

    # Upstream failure must not prune existing contests.
    stage = 3
    assert client.post("/api/admin/online-contests/sync", headers=admin).status_code == 200
    with SessionLocal() as db:
        cf_ids = {c.external_id for c in db.query(ExternalContest).filter_by(platform="codeforces")}
    assert cf_ids == {"2290", "2297", "2299", "2304"}


def test_cf_standings_not_found_logs_root_cause(client, members, monkeypatch):
    from loguru import logger

    admin, _ = members
    with SessionLocal() as db:
        db.add(_contest("codeforces", "2298", utcnow() - timedelta(minutes=30)))
        db.commit()

    def handler(request):
        return httpx.Response(400, json={"status": "FAILED", "comment": "contestId: Contest with id 2298 not found"})

    _mock(monkeypatch, handler)
    captured = []
    sink_id = logger.add(captured.append, level="WARNING")
    try:
        resp = client.post("/api/online-contests/codeforces/2298/refresh", headers=admin)
    finally:
        logger.remove(sink_id)

    assert resp.status_code == 502
    assert any(
        "Online standings fetch failed" in msg
        and "external_id=2298" in msg
        and "ValueError" in msg
        and "contest with id 2298 not found" in msg
        and "https://" not in msg
        for msg in captured
    )


def test_cf_refresh_allows_skipped_disqualification_and_fst_to_zero(members):
    start = utcnow() - timedelta(hours=4)

    def handler(request):
        path = request.url.path
        if path.endswith("contest.standings"):
            return httpx.Response(200, json={"result": {
                "contest": {"type": "ICPC"},
                "problems": [dict(index="A", name="A"), dict(index="B", name="B")],
                "rows": [
                    dict(party={"members": [{"handle": "finisher"}]}, rank=100, penalty=20, points=1500.0,
                         problemResults=[
                             dict(points=500.0, rejectedAttemptCount=0, bestSubmissionTimeSeconds=300),
                             dict(points=1000.0, rejectedAttemptCount=1, bestSubmissionTimeSeconds=900),
                         ]),
                    dict(party={"members": [{"handle": "fsted"}]}, rank=9999, penalty=0, points=0.0,
                         problemResults=[
                             dict(points=0.0, rejectedAttemptCount=1, bestSubmissionTimeSeconds=None),
                             dict(points=0.0, rejectedAttemptCount=0, bestSubmissionTimeSeconds=None),
                         ]),
                ],
            }})
        if path.endswith("contest.ratingChanges"):
            return httpx.Response(200, json={"result": [
                dict(handle="finisher", rank=100, oldRating=1500, newRating=1560),
                dict(handle="fsted", rank=9999, oldRating=1400, newRating=1320),
            ]})
        assert path.endswith("contest.status")
        handle = request.url.params["handle"]
        if handle == "skipped_user":
            subs = [
                dict(author={"participantType": "OUT_OF_COMPETITION"}, problem={"index": "A"},
                     relativeTimeSeconds=300, creationTimeSeconds=int(start.timestamp()) + 300, verdict="SKIPPED"),
                dict(author={"participantType": "OUT_OF_COMPETITION"}, problem={"index": "B"},
                     relativeTimeSeconds=600, creationTimeSeconds=int(start.timestamp()) + 600, verdict="SKIPPED"),
            ]
        elif handle == "fsted":
            subs = [
                dict(author={"participantType": "CONTESTANT"}, problem={"index": "A"},
                     relativeTimeSeconds=400, creationTimeSeconds=int(start.timestamp()) + 400, verdict="WRONG_ANSWER"),
            ]
        else:
            subs = []
        return httpx.Response(200, json={"result": subs})

    with SessionLocal() as db, httpx.Client(transport=httpx.MockTransport(handler)) as http:
        u1, u2, u3 = [
            db.query(User).filter_by(student_id=f"202601000{i}").one()
            for i in (1, 2, 3)
        ]
        contest = _contest("codeforces", "2304", start)
        contest.standings_synced_at = utcnow() - timedelta(hours=2)
        db.add(contest)
        db.flush()
        db.add_all([
            ExternalRating(user_id=u1.id, platform="codeforces", handle="skipped_user"),
            ExternalRating(user_id=u2.id, platform="codeforces", handle="finisher"),
            ExternalRating(user_id=u3.id, platform="codeforces", handle="fsted"),
            ExternalContestResult(contest_id=contest.id, user_id=u1.id, handle="skipped_user",
                                  participation_type="official", global_rank=200, solved_count=2),
            ExternalContestResult(contest_id=contest.id, user_id=u2.id, handle="finisher",
                                  participation_type="official", global_rank=300, solved_count=1),
            ExternalContestResult(contest_id=contest.id, user_id=u3.id, handle="fsted",
                                  participation_type="official", global_rank=400, solved_count=1),
        ])
        db.commit()

        count = service.sync_online_contest_standings(db, contest, client=http)
        db.commit()
        assert count == 2
        rows = {
            r.handle: r
            for r in db.query(ExternalContestResult).filter_by(contest_id=contest.id).all()
        }
        assert set(rows) == {"finisher", "fsted"}
        assert rows["finisher"].solved_count == 2
        assert rows["finisher"].new_rating == 1560
        assert rows["fsted"].solved_count == 0
        assert rows["fsted"].problems_json["A"]["status"] == "wa"
        assert rows["fsted"].new_rating == 1320


def test_cf_div3_unrated_probationary_ranked_by_score_and_penalty():
    start = utcnow() - timedelta(hours=12)
    epoch = int(start.timestamp())
    contest = _contest("codeforces", "2305", start)
    contest.title = "Codeforces Round 1143 (Div. 3)"
    accounts = [
        ExternalRating(user_id=1, platform="codeforces", handle="vet_5"),
        ExternalRating(user_id=2, platform="codeforces", handle="vet_3"),
        ExternalRating(user_id=3, platform="codeforces", handle="new_fast_5"),
        ExternalRating(user_id=4, platform="codeforces", handle="new_slow_5"),
    ]

    def _icpc_subs(minutes_list):
        return [
            dict(
                id=i,
                problem={"index": idx},
                relativeTimeSeconds=m * 60,
                creationTimeSeconds=epoch + m * 60,
                verdict="OK",
                author={"participantType": "CONTESTANT"},
            )
            for i, (idx, m) in enumerate(zip("ABCDE", minutes_list), 1)
        ]

    def handler(request):
        path = request.url.path
        if path.endswith("contest.standings"):
            return httpx.Response(200, json={"result": {
                "contest": {"type": "ICPC"},
                "problems": [dict(index=idx, name=idx) for idx in "ABCDE"],
                "rows": [
                    dict(
                        party={"members": [{"handle": "vet_5"}]},
                        rank=1509, points=5.0, penalty=294,
                        problemResults=[dict(points=1.0, bestSubmissionTimeSeconds=60 * t, rejectedAttemptCount=0)
                                        for t in (10, 30, 60, 90, 104)],
                    ),
                    dict(
                        party={"members": [{"handle": "vet_3"}]},
                        rank=3854, points=3.0, penalty=87,
                        problemResults=[dict(points=1.0, bestSubmissionTimeSeconds=60 * t, rejectedAttemptCount=0)
                                        for t in (10, 27, 50)] + [{}, {}],
                    ),
                ],
            }})
        if path.endswith("contest.ratingChanges"):
            return httpx.Response(200, json={"status": "OK", "result": []})
        assert path.endswith("contest.status")
        h = request.url.params["handle"]
        if h == "new_fast_5":
            # Total penalty = 280 min (faster than vet_5's 294 min)
            return httpx.Response(200, json={"result": _icpc_subs([10, 20, 50, 90, 110])})
        if h == "new_slow_5":
            # Total penalty = 320 min (slower than vet_5, but 5 solved > vet_3's 3 solved)
            return httpx.Response(200, json={"result": _icpc_subs([10, 30, 60, 100, 120])})
        return httpx.Response(200, json={"result": []})

    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        _, rows = FETCH_STANDINGS["codeforces"](http, contest, accounts)
    ranked = rank_results(rows, platform="codeforces")
    assert [(r.handle, r.team_rank, r.global_rank, r.solved_count, r.points) for r in ranked] == [
        ("new_fast_5", 1, None, 5, None),
        ("vet_5", 2, 1509, 5, None),
        ("new_slow_5", 3, None, 5, None),
        ("vet_3", 4, 3854, 3, None),
    ]


def test_mixed_global_rank_atcoder_orders_by_points_first():
    rows = [
        ExternalContestResult(user_id=1, handle="ranked_low", global_rank=3000, solved_count=3, points=600, penalty_seconds=1000),
        ExternalContestResult(user_id=2, handle="unranked_high", global_rank=None, solved_count=2, points=1000, penalty_seconds=2000),
        ExternalContestResult(user_id=3, handle="ranked_top", global_rank=500, solved_count=4, points=1500, penalty_seconds=1200),
    ]
    ranked = rank_results(rows, platform="atcoder")
    assert [(r.handle, r.team_rank) for r in ranked] == [
        ("ranked_top", 1),
        ("unranked_high", 2),
        ("ranked_low", 3),
    ]


def test_atcoder_live_coding_refresh_uses_standings_only_without_submissions(client, members, monkeypatch):
    from app.models import SystemSetting
    from app.platforms.atcoder_session import ATCODER_SESSION_KEY

    admin, _ = members
    cookie = _fake_revel_session("bot_helper", "livekey", "1800000010")
    start = utcnow() - timedelta(minutes=30)

    with SessionLocal() as db:
        db.add(ExternalContest(
            platform="atcoder", external_id="abc490", title="AtCoder Beginner Contest 490",
            phase="CODING", start_time=start, duration_seconds=6000,
            url="https://atcoder.jp/contests/abc490",
        ))
        for idx, handle in enumerate(["alice_live", "bob_live", "absent_user"], 1):
            u = db.query(User).filter_by(student_id=f"202601000{idx}").one()
            db.add(ExternalRating(user_id=u.id, platform="atcoder", handle=handle, is_primary=True))
        db.add(SystemSetting(key=ATCODER_SESSION_KEY, value_json={
            "revel_session": cookie, "status": "active", "last_error": None,
        }))
        db.commit()

    called_paths = []

    def handler(request):
        called_paths.append(f"{request.url.host}{request.url.path}")
        if request.url.path.endswith("/standings/json"):
            return httpx.Response(200, json={
                "Fixed": False,
                "TaskInfo": [
                    {"Assignment": "A", "TaskName": "Task A", "TaskScreenName": "abc490_a"},
                    {"Assignment": "B", "TaskName": "Task B", "TaskScreenName": "abc490_b"},
                ],
                "StandingsData": [
                    {
                        "Rank": 120,
                        "UserScreenName": "alice_live",
                        "IsRated": True,
                        "OldRating": 0,
                        "Rating": 1450,
                        "TotalResult": {"Count": 2, "Accepted": 2, "Penalty": 1, "Score": 30000, "Elapsed": 900_000_000_000},
                        "TaskResults": {
                            "abc490_a": {"Count": 1, "Failure": 0, "Penalty": 0, "Score": 10000, "Elapsed": 100_000_000_000, "Status": 1},
                            "abc490_b": {"Count": 2, "Failure": 1, "Penalty": 1, "Score": 20000, "Elapsed": 600_000_000_000, "Status": 1},
                        },
                    },
                    {
                        "Rank": 2500,
                        "UserScreenName": "bob_live",
                        "IsRated": True,
                        "OldRating": 0,
                        "Rating": 900,
                        "TotalResult": {"Count": 1, "Accepted": 0, "Penalty": 0, "Score": 0, "Elapsed": 0},
                        "TaskResults": {
                            "abc490_a": {"Count": 1, "Failure": 1, "Penalty": 0, "Score": 0, "Elapsed": 0, "Status": 2},
                        },
                    },
                ],
            })
        # Live refresh must never hit /submissions, /results/json, or kenkoooo.com
        raise AssertionError(f"Unexpected live request: {request.url}")

    _mock(monkeypatch, handler)
    resp = client.post("/api/online-contests/atcoder/abc490/refresh", headers=admin)
    assert resp.status_code == 200, resp.text
    detail = resp.json()

    assert called_paths == ["atcoder.jp/contests/abc490/standings/json"]
    assert [p["index"] for p in detail["contest"]["problems"]] == ["A", "B"]
    by_handle = {r["handle"]: r for r in detail["results"]}
    assert set(by_handle) == {"alice_live", "bob_live"}

    alice = by_handle["alice_live"]
    assert (alice["team_rank"], alice["global_rank"], alice["solved_count"], alice["points"], alice["penalty_seconds"]) == (
        1, 120, 2, 300, 900,
    )
    # Unfixed live standings must not emit fake rating changes from pre-contest Rating/OldRating=0
    assert (alice["old_rating"], alice["new_rating"], alice["rating_delta"]) == (None, None, None)
    assert alice["problems"]["A"]["status"] == "ac" and alice["problems"]["A"]["first_blood"] is True
    assert alice["problems"]["B"]["wrong_count"] == 1

    bob = by_handle["bob_live"]
    assert (bob["team_rank"], bob["global_rank"], bob["solved_count"], bob["points"]) == (2, 2500, 0, 0)
    assert bob["problems"]["A"]["status"] == "wa" and bob["problems"]["A"]["wrong_count"] == 1


def test_atcoder_live_refresh_without_session_returns_clear_error(client, members, monkeypatch):
    admin, _ = members
    with SessionLocal() as db:
        db.add(ExternalContest(
            platform="atcoder", external_id="abc491", title="AtCoder Beginner Contest 491",
            phase="CODING", start_time=utcnow() - timedelta(minutes=15), duration_seconds=6000,
            url="https://atcoder.jp/contests/abc491",
        ))
        db.commit()

    _mock(monkeypatch, lambda request: (_ for _ in ()).throw(AssertionError(f"Unexpected request: {request.url}")))
    resp = client.post("/api/online-contests/atcoder/abc491/refresh", headers=admin)
    assert resp.status_code == 502
    assert "REVEL_SESSION" in resp.json()["detail"]


def test_atcoder_just_finished_tolerates_locked_submissions_404(client, members, monkeypatch):
    from app.models import SystemSetting
    from app.platforms.atcoder_session import ATCODER_SESSION_KEY

    admin, _ = members
    cookie = _fake_revel_session("bot_helper", "endkey", "1800000011")
    start = utcnow() - timedelta(seconds=6005)

    with SessionLocal() as db:
        db.add(ExternalContest(
            platform="atcoder", external_id="abc492", title="AtCoder Beginner Contest 492",
            phase="FINISHED", start_time=start, duration_seconds=6000,
            url="https://atcoder.jp/contests/abc492",
        ))
        for idx, handle in enumerate(["u_one", "u_two"], 1):
            u = db.query(User).filter_by(student_id=f"202601000{idx}").one()
            db.add(ExternalRating(user_id=u.id, platform="atcoder", handle=handle, is_primary=True))
        db.add(SystemSetting(key=ATCODER_SESSION_KEY, value_json={
            "revel_session": cookie, "status": "active", "last_error": None,
        }))
        db.commit()

    sub_requests = []

    def handler(request):
        path = request.url.path
        if request.url.host == "kenkoooo.com":
            return httpx.Response(200, json={} if path.endswith("problem-models.json") else [])
        if path.endswith("/standings/json"):
            return httpx.Response(200, json={
                "Fixed": False,
                "TaskInfo": [{"Assignment": "A", "TaskName": "Task A", "TaskScreenName": "abc492_a"}],
                "StandingsData": [
                    {
                        "Rank": 50,
                        "UserScreenName": "u_one",
                        "IsRated": True,
                        "OldRating": 0,
                        "Rating": 1600,
                        "TotalResult": {"Count": 1, "Accepted": 1, "Penalty": 0, "Score": 10000, "Elapsed": 120_000_000_000},
                        "TaskResults": {
                            "abc492_a": {"Count": 1, "Failure": 0, "Penalty": 0, "Score": 10000, "Elapsed": 120_000_000_000, "Status": 1},
                        },
                    },
                ],
            })
        if path.endswith("/results/json"):
            return httpx.Response(200, json=[])
        if path.endswith("/submissions"):
            sub_requests.append(request.url.params.get("f.User"))
            return httpx.Response(404)
        return httpx.Response(404)

    _mock(monkeypatch, handler)
    resp = client.post("/api/online-contests/atcoder/abc492/refresh", headers=admin)
    assert resp.status_code == 200, resp.text
    detail = resp.json()
    # Stops querying /submissions after the first 404 instead of retrying for every member
    assert len(sub_requests) == 1
    assert len(detail["results"]) == 1
    row = detail["results"][0]
    assert (row["handle"], row["solved_count"], row["points"], row["old_rating"], row["new_rating"]) == (
        "u_one", 1, 100, None, None,
    )
