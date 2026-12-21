"""PostgreSQL integration coverage for member-only standings refreshes."""
from datetime import timedelta
import threading

import httpx
import pytest
from sqlalchemy import select

from app.config import get_settings
from app.database import SessionLocal
from app.models import ExternalContest, ExternalContestResult, ExternalRating, SeasonPracticeRating, User, utcnow
from app.platforms import user_practice_backfill as backfill
from app.platforms.online_contests_service import StandingsUnavailable, sync_online_contest_standings
from app.practice_rating_service import current_season

URL = "/api/profile/practice-sync"
HANDLES = "/api/profile/handles"
START = utcnow().replace(microsecond=0) - timedelta(days=10)
EPOCH = int(START.timestamp())


def login(client, name, password):
    token = client.post("/api/auth/login", json=dict(username=name, password=password)).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def members(client):
    admin = login(client, "admin", "test-admin-secret")
    users = [dict(student_id=f"202601000{i}", display_name=f"user{i}", password="test123") for i in (1, 2)]
    assert client.post("/api/admin/users/batch", headers=admin, json={"users": users}).is_success
    with SessionLocal() as db:
        current_season(db).start_at = START
        ids = list(db.scalars(select(User.id).where(User.role == "member").order_by(User.student_id)))
        db.commit()
    return login(client, "2026010001", "test123"), admin, *ids


def contest(db, platform, cid, indices=(), day=0):
    title = {"codeforces": "Round (Div. 2)", "atcoder": "ABC", "nowcoder": "牛客周赛"}[platform]
    row = ExternalContest(platform=platform, external_id=cid, title=title, phase="FINISHED",
                          start_time=START + timedelta(days=day), duration_seconds=3600, url="https://example.org",
                          problems_json=[dict(index=i, problem_id=cid+i, points=100) for i in indices])
    db.add(row)
    db.flush()
    return row


def account(db, uid, platform="codeforces", handle="one", **kwargs):
    row = ExternalRating(user_id=uid, platform=platform, handle=handle, **kwargs)
    db.add(row)
    db.commit()
    return row


def results(db, uid):
    return {r.contest_id: r for r in db.scalars(
        select(ExternalContestResult).where(ExternalContestResult.user_id == uid)
        .execution_options(populate_existing=True))}


def cf(cid, index, elapsed, kind="CONTESTANT", verdict="OK"):
    return dict(contestId=int(cid), problem=dict(index=index), author=dict(participantType=kind),
                relativeTimeSeconds=elapsed, creationTimeSeconds=EPOCH+elapsed, verdict=verdict)


def run_sync(db, uid, handler, **kwargs):
    with httpx.Client(transport=httpx.MockTransport(handler)) as http:
        return backfill.sync_user_season_contests(db, uid, client=http, **kwargs)


def test_cf_bulk_rerank_and_unbind(client, members, monkeypatch):
    headers, _, uid, peer = members
    calls, progress = [], []

    def handler(request):
        calls.append(request.url.path)
        if request.url.path.endswith("standings"):
            assert dict(request.url.params) == {"contestId": "1"}
            return httpx.Response(200, json={"result": {"problems": [
                dict(index=i, name=i, points=100) for i in "ABCD"]}})
        assert dict(request.url.params) == {"handle": "one", "from": "1", "count": "1000"}
        return httpx.Response(200, json={"result": [
            cf(1, "A", 30, verdict="WRONG_ANSWER"), cf(1, "A", 65), cf(1, "B", 130), cf(1, "C", 190),
            cf(1, "D", 4000, "PRACTICE"), cf(2, "A", 3800, "VIRTUAL"), cf(3, "B", 5000, "PRACTICE"),
        ]})

    with SessionLocal() as db:
        c, v, u, stale = [contest(db, "codeforces", str(i), "ABCD" if i > 1 else "") for i in range(1, 5)]
        db.add(ExternalContestResult(contest_id=c.id, user_id=peer, handle="peer", global_rank=100,
                                     team_rank=1, solved_count=1, problems_json={
                                         "A": dict(status="ac", time_seconds=90, first_blood=True)}))
        db.add(ExternalContestResult(contest_id=stale.id, user_id=uid, handle="old"))
        account(db, uid, history_json=[dict(contest_id=1, rank=50, old_rating=1200, new_rating=1300)])
        summary = run_sync(db, uid, handler, progress_cb=progress.append)
        assert calls == ["/api/user.status", "/api/contest.standings"]
        assert summary == dict(total_contests=4, processed_contests=4, matched_contests=3, failed_contests=0,
                               practice_rating_before=0, practice_rating_after=1)
        assert progress[-1]["processed_contests"] == 4
        rows = results(db, uid)
        assert stale.id not in rows
        official = rows[c.id]
        assert (official.team_rank, official.rating_delta, official.penalty_seconds) == (1, 100, 1560)
        assert official.problems_json["A"]["first_blood"] and official.problems_json["A"]["wrong_count"] == 1
        assert official.problems_json["D"]["status"] == "upsolved"
        assert rows[v.id].participation_type == "virtual"
        assert rows[u.id].participation_type == "upsolve"
        other = results(db, peer)[c.id]
        assert other.team_rank == 2 and not other.problems_json["A"]["first_blood"]
    monkeypatch.setattr(backfill, "_client", lambda *_: pytest.fail("unbind performed HTTP"))
    response = client.put(HANDLES, headers=headers, json={"verify_online": False, "cf_handles": []})
    assert response.json() == []
    with SessionLocal() as db:
        assert not results(db, uid)
        other = results(db, peer)[c.id]
        assert other.team_rank == 1 and other.problems_json["A"]["first_blood"]
        assert db.get(SeasonPracticeRating, (current_season(db).id, uid)).practice_deci_points == 0


def test_multi_account_merge_and_cached_upsolve(members):
    _, _, uid, _ = members
    with SessionLocal() as db:
        c = contest(db, "codeforces", "1", "ABC")
        cached = contest(db, "codeforces", "2", "A")
        account(db, uid, history_json=[dict(contest_id=1, rank=2)],
                stats_json={"solved_problems": {"2A": [EPOCH+5000, None, []]}})
        account(db, uid, handle="two")
        def handler(request):
            subs = ([cf(1, "A", 120)] if request.url.params["handle"] == "one" else
                    [cf(1, "A", 60), cf(1, "B", 90), cf(1, "C", 3900, "PRACTICE")])
            return httpx.Response(200, json={"result": subs})
        run_sync(db, uid, handler)
        rows = results(db, uid)
        assert rows[c.id].handle == "one"
        assert rows[c.id].problems_json["A"]["ac_time"] == EPOCH+60
        assert rows[c.id].problems_json["B"]["status"] == "ac"
        assert rows[c.id].problems_json["C"]["status"] == "upsolved"
        assert rows[cached.id].problems_json["A"]["ac_time"] == EPOCH+5000


def test_atcoder_bulk_lazy_resources_and_slots(members):
    _, _, uid, _ = members
    calls = []
    indices = ["A", "B", "C", "D1", "D2", "E"]
    def handler(request):
        calls.append(request.url.path)
        if request.url.path.endswith("contest-problem.json"):
            return httpx.Response(200, json=[dict(contest_id=cid, problem_id=cid+i, problem_index=i)
                                            for cid in ("abc1", "abc2", "abc3") for i in indices])
        assert request.url.params["from_second"] == str(EPOCH)
        return httpx.Response(200, json=[
            dict(contest_id=cid, problem_id=cid+i, epoch_second=EPOCH+t, result="AC", point=100)
            for cid, times in [("abc1", [10, 20, 30, 40, 50, 4000]), ("abc2", [5000, 5200, 9500]),
                               ("abc3", [4500]), ("abc0", [20])] for i, t in zip(indices, times)])
    with SessionLocal() as db:
        contest(db, "atcoder", "abc0", day=-1)
        a, b, c = [contest(db, "atcoder", f"abc{i}") for i in (1, 2, 3)]
        account(db, uid, "atcoder")
        summary = run_sync(db, uid, handler)
        assert len(calls) == 2 and summary["total_contests"] == 3
        assert summary["practice_rating_after"] == 0.5
        rows = results(db, uid)
        assert rows[a.id].solved_count == 5 and rows[a.id].problems_json["E"]["status"] == "upsolved"
        assert rows[b.id].participation_type == "virtual" and rows[b.id].solved_count == 2
        assert rows[b.id].problems_json["C"]["status"] == "upsolved"
        assert rows[c.id].participation_type == "upsolve"


def test_nowcoder_first_contest_beyond_top_50(members):
    _, _, uid, _ = members

    def handler(request):
        if request.url.path.endswith("status-list"):
            return httpx.Response(200, json={"data": {"data": []}})
        assert request.url.path.endswith("real-time-rank-data")
        params = request.url.params
        assert params["searchUserName"] == "newcomer"
        assert params["onlyContestRank"] == "true"
        # NowCoder truncates the global ranking before applying the name filter.
        limit = int(params.get("limit", "50"))
        row = dict(uid=123, ranking=78, acceptedCount=4, scoreList=[
            dict(problemId=i, accepted=i <= 4, acceptedTime=(EPOCH + i * 60) * 1000 if i <= 4 else -1)
            for i in range(1, 7)
        ])
        return httpx.Response(200, json={"data": {
            "problemData": [dict(name=name, problemId=i) for i, name in enumerate("ABCDEF", 1)],
            "rankData": [] if 0 < limit < 78 else [row],
        }})

    with SessionLocal() as db:
        c = contest(db, "nowcoder", "1")
        account(db, uid, "nowcoder", "123", stats_json={"nickname": "newcomer"}, history_json=[])
        summary = run_sync(db, uid, handler)
        assert summary["matched_contests"] == 1 and summary["failed_contests"] == 0
        row = results(db, uid)[c.id]
        assert (row.participation_type, row.global_rank, row.solved_count) == ("official", 78, 4)
        assert row.rating_delta is None
        assert row.problems_json["A"]["ac_time"] == EPOCH + 60
        assert row.problems_json["D"]["time_seconds"] == 240
        assert row.problems_json["E"]["ac_time"] is None


@pytest.mark.parametrize("personal", [False, True])
def test_nowcoder_renamed_account_uses_contest_name_and_uid(members, personal):
    _, _, uid, _ = members
    calls = []

    def handler(request):
        name = request.url.params.get("searchUserName")
        if not name:
            assert request.url.path.endswith("real-time-rank-data")
            return httpx.Response(200, json={"data": {"problemData": problems}})
        calls.append(name)
        if request.url.path.endswith("status-list"):
            assert name == "123"
            return httpx.Response(200, json={"data": {"data": [
                dict(userId=456, userName="other", index="F", accepted=True, submitTime=(EPOCH+5000)*1000),
                dict(userId=123, userName="current", index="E", accepted=True, submitTime=(EPOCH+4000)*1000),
                dict(userId=123, userName="牛客123号", index="D", accepted=True, submitTime=(EPOCH+3000)*1000),
            ]}})
        assert name == "牛客123号"
        return httpx.Response(200, json={"data": {"problemData": problems, "rankData": [
            dict(uid=456, userName=name, ranking=1),
            dict(uid=123, userName=name, ranking=105, acceptedCount=4,
                 scoreList=[dict(problemId=i, accepted=True) for i in range(1, 5)]),
        ]}})

    problems = [dict(name=name, problemId=i) for i, name in enumerate("ABCDEF", 1)]
    with SessionLocal() as db, httpx.Client(transport=httpx.MockTransport(handler)) as http:
        c = contest(db, "nowcoder", "1")
        acc = account(db, uid, "nowcoder", "123", stats_json={"nickname": "current"})
        if personal:
            assert run_sync(db, uid, handler)["matched_contests"] == 1
        else:
            assert sync_online_contest_standings(db, c, client=http) == 1
            db.commit()
        assert calls == ["123", "牛客123号"]
        db.expire_all()
        assert acc.stats_json["nickname"] == "current"
        row = results(db, uid)[c.id]
        assert (row.handle, row.handle_display, row.global_rank, row.solved_count) == ("123", "牛客123号", 105, 4)
        assert row.problems_json["E"]["status"] == "upsolved"
        assert row.problems_json["F"]["status"] == "none"


def test_nowcoder_fallback_and_incomplete_refresh(members):
    _, _, uid, _ = members
    calls = []

    def handler(request):
        name = request.url.params.get("searchUserName")
        if request.url.path.endswith("status-list"):
            return httpx.Response(200, json={"data": [dict(uid=123, userName="old")]})
        if name:
            calls.append(name)
        rows = [dict(uid=456, ranking=1)]
        if name == "current" and available:
            rows.append(dict(uid=123, ranking=105, acceptedCount=1, scoreList=[dict(accepted=True)]))
        return httpx.Response(200, json={"data": {"problemData": [dict(name="A", problemId=1)], "rankData": rows}})

    with SessionLocal() as db, httpx.Client(transport=httpx.MockTransport(handler)) as http:
        c = contest(db, "nowcoder", "1")
        account(db, uid, "nowcoder", "123", stats_json={"nickname": "current"})
        available = True
        assert run_sync(db, uid, handler)["matched_contests"] == 1
        assert calls == ["old", "current"]
        available = False
        assert run_sync(db, uid, handler)["matched_contests"] == 0
        assert results(db, uid)[c.id].global_rank == 105
        with pytest.raises(StandingsUnavailable):
            sync_online_contest_standings(db, c, client=http)
        assert results(db, uid)[c.id].global_rank == 105


def test_nowcoder_partial_failure(members):
    _, _, uid, _ = members
    def handler(request):
        if request.url.path.endswith("/profile/123"):
            return httpx.Response(200, text='<span class="coder-name">nickname</span>')
        expected = "123" if request.url.path.endswith("status-list") else "nickname"
        assert request.url.params["searchUserName"] == expected
        if request.url.params["id"] == "2":
            return httpx.Response(503)
        if request.url.path.endswith("status-list"):
            return httpx.Response(200, json={"data": [dict(uid=123, result="AC", problemId=2,
                                                            submitTime=(EPOCH+5000)*1000)]})
        return httpx.Response(200, json={"data": {
            "problemData": [dict(name="A", problemId=1), dict(name="B", problemId=2)],
            "rankData": [dict(uid=123, ranking=4, acceptedCount=1,
                              scoreList=[dict(problemId=1, accepted=True, reachTime=30000)])]}})
    with SessionLocal() as db:
        c = contest(db, "nowcoder", "1")
        failed = contest(db, "nowcoder", "2", day=1)
        db.add(ExternalContestResult(contest_id=failed.id, user_id=uid, handle="previous"))
        acc = account(db, uid, "nowcoder", "123")
        summary = run_sync(db, uid, handler)
        assert summary["failed_contests"] == 1 and summary["practice_rating_after"] == 1
        assert acc.stats_json["nickname"] == "nickname"
        rows = results(db, uid)
        assert rows[failed.id].handle == "previous"
        assert rows[c.id].global_rank == 4 and rows[c.id].problems_json["B"]["status"] == "upsolved"


def test_manual_sync_api(client, members, monkeypatch):
    headers, admin, uid, _ = members
    assert client.get(URL, headers=headers).json()["status"] == "idle"
    assert client.post(URL, headers=admin).status_code == 403
    assert client.post(URL, headers=headers).status_code == 400
    with SessionLocal() as db:
        contest(db, "codeforces", "1", "ABCD")
        account(db, uid)
    assert client.post(URL, headers=headers, json={"platforms": ["atcoder"]}).status_code == 400
    entered, release = threading.Event(), threading.Event()
    def handler(request):
        entered.set()
        assert release.wait(5)
        return httpx.Response(200, json={"result": [cf(1, i, 100) for i in "ABCD"]})
    monkeypatch.setattr(backfill, "_client", lambda _: httpx.Client(transport=httpx.MockTransport(handler)))
    monkeypatch.setattr(get_settings(), "manual_sync_cooldown_seconds", 60)
    try:
        job = client.post(URL, headers=headers).json()
        assert job["status"] == "queued" and job["platforms"] == ["codeforces"]
        assert entered.wait(5)
        running = client.post(URL, headers=headers).json()
        assert running["job_id"] == job["job_id"] and running["status"] == "running"
        assert client.get(URL, headers=headers).json()["total_contests"] == 1
    finally:
        release.set()
    assert backfill.practice_backfill_manager.wait_until_idle(uid)
    done = client.get(URL, headers=headers).json()
    assert done["status"] == "completed" and done["trigger"] == "manual"
    assert (done["practice_rating_before"], done["practice_rating_after"]) == (0, 1)
    assert client.post(URL, headers=headers).status_code == 429
    with SessionLocal() as db:
        season = current_season(db)
        season.is_current = False
        season.frozen_at = utcnow()
        db.commit()
    assert client.post(URL, headers=headers).status_code == 400


def test_auto_bind_and_admin_changes(client, members, monkeypatch):
    headers, admin, uid, _ = members
    monkeypatch.setattr(get_settings(), "sync_enabled", True)
    calls = []
    def fake(db, user_id, platforms, **kwargs):
        calls.append((user_id, platforms))
        return {}
    monkeypatch.setattr(backfill, "sync_user_season_contests", fake)
    manager = backfill.practice_backfill_manager
    for name in ("one", "ONE"):
        response = client.put(HANDLES, headers=headers, json=dict(cf_handles=[name], verify_online=False))
        assert response.is_success and isinstance(response.json(), list)
        assert manager.wait_until_idle(uid)
    assert calls == [(uid, ["codeforces"])]
    assert manager.get_status(uid)["trigger"] == "bind"
    assert client.patch("/api/admin/users/2026010001", headers=admin, json={"cf_handles": ["another"]}).is_success
    assert manager.wait_until_idle(uid)
    assert manager.get_status(uid)["trigger"] == "admin"
    assert calls == [(uid, ["codeforces"])] * 2


def test_coalesces_queued_and_running_jobs(monkeypatch):
    manager = backfill.PracticeBackfillManager()
    entered, release = threading.Event(), threading.Event()
    calls = []

    def fake(db, user_id, platforms, **kwargs):
        calls.append(platforms)
        entered.set()
        assert release.wait(5)
        return {}

    monkeypatch.setattr(backfill, "sync_user_season_contests", fake)
    first = manager.enqueue(17, ["codeforces"])
    assert manager.enqueue(17, ["atcoder"])["job_id"] == first["job_id"]
    manager.start()
    try:
        assert entered.wait(5)
        follow = manager.enqueue(17, ["nowcoder"])
        assert follow["job_id"] != first["job_id"]
        manager.enqueue(17, ["codeforces", "nowcoder"])
        assert manager.get_status(17)["job_id"] == first["job_id"]
        release.set()
        assert manager.wait_until_idle()
        assert calls == [["codeforces", "atcoder"], ["nowcoder", "codeforces"]]
        assert manager.get_status(17)["job_id"] == follow["job_id"]
    finally:
        release.set()
        manager.stop()


def test_in_flight_unbind_does_not_restore_old_result(client, members):
    _, admin, uid, _ = members

    def handler(request):
        response = client.patch("/api/admin/users/2026010001", headers=admin, json={"clear_cf_handle": True})
        assert response.is_success
        return httpx.Response(200, json={"result": [cf(1, "A", 60)]})

    with SessionLocal() as db:
        c = contest(db, "codeforces", "1", "A")
        db.add(ExternalContestResult(contest_id=c.id, user_id=uid, handle="one"))
        account(db, uid)
        assert run_sync(db, uid, handler)["failed_contests"] == 1
        assert not results(db, uid)


def test_paginated_feeds_and_failed_refresh_preserve_results(members, monkeypatch):
    _, _, uid, _ = members
    monkeypatch.setattr(backfill.standings, "ATCODER_PAGE_SIZE", 2)
    monkeypatch.setattr(backfill.standings.time, "sleep", lambda _: None)
    requests = []

    def handler(request):
        params = request.url.params
        if "from" in params:
            offset = int(params["from"])
            requests.append(offset)
            page = [cf(99, "A", 50)] * 1000 if offset == 1 else [cf(1, "A", 10)] + [cf(99, "A", -5)] * 999
            return httpx.Response(200, json={"result": page})
        cursor = int(params["from_second"])
        requests.append(cursor)
        wrong = dict(id=2, contest_id="abc1", problem_id="abc1A", epoch_second=EPOCH+20, result="WA")
        if cursor == EPOCH:
            page = [dict(wrong, id=1, epoch_second=EPOCH+10), wrong]
        elif cursor == EPOCH+20:
            page = [wrong, dict(wrong, id=3, epoch_second=EPOCH+30, result="AC")]
        else:
            page = []
        return httpx.Response(200, json=page)

    with SessionLocal() as db:
        c = contest(db, "codeforces", "1", "A")
        a = contest(db, "atcoder", "abc1", "A")
        account(db, uid)
        account(db, uid, "atcoder")
        assert run_sync(db, uid, handler)["matched_contests"] == 2
        assert requests == [1, 1001, EPOCH, EPOCH+20, EPOCH+30]
        rows = results(db, uid)
        assert rows[a.id].problems_json["A"]["wrong_count"] == 2
        assert rows[c.id].problems_json["A"]["ac_time"] == EPOCH+10
        assert run_sync(db, uid, lambda _: httpx.Response(429))["failed_contests"] == 2
        assert set(results(db, uid)) == {a.id, c.id}


@pytest.mark.parametrize("platform", ["codeforces", "atcoder"])
def test_personal_refresh_preserves_same_handle_official_metadata(members, platform):
    _, _, uid, _ = members

    def handler(request):
        if platform == "codeforces":
            return httpx.Response(200, json={"result": [cf(1, "A", 30, verdict="WRONG_ANSWER"), cf(1, "A", 70)]})
        return httpx.Response(200, json=[
            dict(id=1, contest_id="1", problem_id="1A", epoch_second=EPOCH+70, result="AC", point=100)
        ])

    with SessionLocal() as db:
        c = contest(db, platform, "1", "A")
        c.extra = {"cf_wrong_penalty_seconds": 600}
        db.add(ExternalContestResult(contest_id=c.id, user_id=uid, handle="One", global_rank=1043,
                                     old_rating=0, new_rating=500, rating_delta=500, performance=1300,
                                     solved_count=1, participation_type="official"))
        acc = account(db, uid, platform, "one", history_json=[])
        assert run_sync(db, uid, handler)["matched_contests"] == 1
        row = results(db, uid)[c.id]
        assert (row.global_rank, row.old_rating, row.new_rating, row.rating_delta, row.performance) == (
            1043, 0, 500, 500, 1300)
        assert row.problems_json["A"]["ac_time"] == EPOCH + 70
        if platform == "codeforces":
            assert row.penalty_seconds == 660

        empty = {"result": []} if platform == "codeforces" else []
        run_sync(db, uid, lambda _: httpx.Response(200, json=empty))
        assert results(db, uid)[c.id].global_rank == 1043

        acc.handle = "another"
        db.commit()
        run_sync(db, uid, handler)
        row = results(db, uid)[c.id]
        assert row.handle == "another" and row.global_rank is None and row.rating_delta is None


def test_atcoder_direct_personal_backfill_without_kenkoooo(members):
    from datetime import datetime, timezone
    from app.models import SystemSetting
    from app.platforms.atcoder_session import ATCODER_SESSION_KEY

    _, _, uid, _ = members
    cookie = "sig1-%00SessionKey%3Ak1%00%00UserScreenName%3Abot%00%00UserName%3Abot%00"
    renewed = "sig2-%00SessionKey%3Ak2%00%00UserScreenName%3Abot%00%00UserName%3Abot%00"

    def handler(request):
        if request.url.host == "kenkoooo.com":
            return httpx.Response(503)
        if request.url.path.endswith("/tasks"):
            rows = "".join(
                f'<tr><td><a href="/contests/abc489/tasks/abc489_{i.lower()}">{i}</a></td>'
                f'<td><a href="/contests/abc489/tasks/abc489_{i.lower()}">Title {i}</a></td></tr>'
                for i in ("A", "B", "C", "D", "E", "F")
            )
            return httpx.Response(200, text=f"<table><tbody>{rows}</tbody></table>")
        assert request.url.path.endswith("/contests/abc489/submissions")
        assert request.url.params["f.User"] == "hellllll"
        assert request.headers.get("Cookie") == f"REVEL_SESSION={cookie}"
        ts_base = datetime.fromtimestamp(EPOCH + 120, tz=timezone.utc).strftime("%Y-%m-%d %H:%M:%S+0000")
        ts_up = datetime.fromtimestamp(EPOCH + 4000, tz=timezone.utc).strftime("%Y-%m-%d %H:%M:%S+0000")
        rows = "".join(
            f'<tr><td><time>{ts_base}</time></td>'
            f'<td><a href="/contests/abc489/tasks/abc489_{i.lower()}">{i}</a></td>'
            f'<td><a href="/users/hellllll">hellllll</a></td>'
            f'<td class="submission-score" data-id="{idx}">{idx * 100}</td>'
            f'<td><span class="label">AC</span></td></tr>'
            for idx, i in enumerate(("A", "B", "C", "D"), 1)
        ) + (
            f'<tr><td><time>{ts_up}</time></td>'
            f'<td><a href="/contests/abc489/tasks/abc489_e">E</a></td>'
            f'<td><a href="/users/hellllll">hellllll</a></td>'
            f'<td class="submission-score" data-id="5">500</td>'
            f'<td><span class="label">AC</span></td></tr>'
        )
        return httpx.Response(
            200,
            headers={"Set-Cookie": f"REVEL_SESSION={renewed}; Path=/; HttpOnly"},
            text=f"<table><tbody>{rows}</tbody></table>",
        )

    with SessionLocal() as db:
        c = contest(db, "atcoder", "abc489")
        db.add(SystemSetting(key=ATCODER_SESSION_KEY, value_json={"revel_session": cookie, "status": "active"}))
        account(db, uid, "atcoder", "hellllll")
        summary = run_sync(db, uid, handler)
        assert summary["matched_contests"] == 1 and summary["failed_contests"] == 0
        assert summary["practice_rating_after"] > 0
        row = results(db, uid)[c.id]
        assert row.participation_type == "official" and row.solved_count == 4 and row.points == 1000
        assert row.problems_json["E"]["status"] == "upsolved"
        db.expire_all()
        assert db.get(SystemSetting, ATCODER_SESSION_KEY).value_json["revel_session"] == renewed


def test_refresh_all_single_problem_accounts(members, monkeypatch):
    _, _, uid, _ = members
    platforms = {"atcoder", "codeforces", "nowcoder", "hydro"}
    refreshed = []
    progress = []

    def refresh(db, rows, include_history, *, batch):
        assert include_history and not batch
        refreshed.extend(r[2] for r in rows)

    monkeypatch.setattr(backfill, "refresh_accounts", refresh)
    with SessionLocal() as db:
        for platform in platforms:
            account(db, uid, platform)
        backfill.sync_user_season_contests(db, uid, progress_cb=progress.append)
        assert set(refreshed) == platforms and progress
        refreshed.clear()
        backfill.sync_user_season_contests(db, uid, ["nowcoder"])
        assert refreshed == ["nowcoder"]
