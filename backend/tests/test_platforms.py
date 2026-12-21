"""Unit tests for Codeforces and AtCoder external rating adapters (with mocked HTTP)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import httpx
import pytest

from app.models import ExternalRating
from app.platforms.atcoder import AtCoderAdapter
from app.platforms.codeforces import CodeforcesAdapter
from app.platforms.sync_service import _apply_result, aggregate_training_summary


def test_codeforces_batch_and_fallback_with_unrated_and_invalid() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        handles = request.url.params.get("handles", "")
        if ";" in handles:
            return httpx.Response(
                400,
                json={"status": "FAILED", "comment": "handles: User with handle ghost_404 not found"},
            )
        if handles == "tourist":
            return httpx.Response(
                200,
                json={
                    "status": "OK",
                    "result": [{"handle": "tourist", "rating": 3800, "maxRating": 4009, "rank": "legendary grandmaster"}],
                },
            )
        if handles == "newbie_unrated":
            return httpx.Response(
                200,
                json={"status": "OK", "result": [{"handle": "newbie_unrated"}]},
            )
        return httpx.Response(
            400,
            json={"status": "FAILED", "comment": f"handles: User with handle {handles} not found"},
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    adapter = CodeforcesAdapter(client=client, min_interval_seconds=0.0)
    res = adapter.fetch_many(["tourist", "newbie_unrated", "ghost_404"], include_history=False)

    assert res["tourist"].status == "ok"
    assert res["tourist"].current_rating == 3800
    assert res["tourist"].max_rating == 4009

    assert res["newbie_unrated"].status == "ok"
    assert res["newbie_unrated"].current_rating is None
    assert res["newbie_unrated"].rank_title == "Unrated"

    assert res["ghost_404"].status == "not_found"


def test_atcoder_adapter_rated_unrated_not_found_and_cloudflare() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if path == "/users/chokudai/history/json":
            return httpx.Response(
                200,
                json=[
                    {"IsRated": True, "Place": 10, "OldRating": 0, "NewRating": 1800, "Performance": 2900, "ContestName": "ABC1", "ContestScreenName": "abc001.contest.atcoder.jp", "EndTime": "2024-01-01T22:00:00+09:00"},
                    {"IsRated": True, "ContestType": 1, "Place": 2, "OldRating": 1800, "NewRating": 2500, "Performance": 2800, "ContestName": "AHC30", "ContestScreenName": "ahc030.contest.atcoder.jp", "EndTime": "2024-01-15T22:00:00+09:00"},
                    {"IsRated": False, "Place": 1, "OldRating": 1800, "NewRating": 1800, "Performance": 3000, "ContestName": "Unrated", "EndTime": "2024-01-02T22:00:00+09:00"},
                    {"IsRated": True, "Place": 5, "OldRating": 1800, "NewRating": 2850, "Performance": 3100, "ContestName": "ABC2", "ContestScreenName": "abc002.contest.atcoder.jp", "EndTime": "2024-02-01T22:00:00+09:00"},
                ],
            )
        if path == "/atcoder/atcoder-api/v3/user/submissions":
            return httpx.Response(
                200,
                json=[
                    {"id": 1, "epoch_second": int(datetime.now(timezone.utc).timestamp()) - 3600, "problem_id": "abc350_c", "result": "AC", "point": 549.8},
                    {"id": 2, "epoch_second": int(datetime.now(timezone.utc).timestamp()) - 7200, "problem_id": "abc350_c", "result": "WA"},
                ],
            )
        if path == "/atcoder/resources/problem-models.json":
            return httpx.Response(200, json={"abc350_c": {"difficulty": 1250}})
        if path == "/users/freshman_ac/history/json":
            return httpx.Response(200, json=[])
        if path == "/users/freshman_ac":
            return httpx.Response(200, text="<html>Profile</html>")
        if path == "/users/missing_ac/history/json":
            return httpx.Response(200, json=[])
        if path == "/users/missing_ac":
            return httpx.Response(404, text="Not Found")
        if path == "/users/cf_blocked/history/json":
            return httpx.Response(403, text="Cloudflare Challenge")
        return httpx.Response(404)

    client = httpx.Client(transport=httpx.MockTransport(handler))
    adapter = AtCoderAdapter(client=client, min_interval_seconds=0.0)

    r1 = adapter.fetch_one("chokudai", include_history=True)
    assert r1.status == "ok"
    assert r1.stats["solved_items"][0]["official_score"] == 550
    assert r1.current_rating == 2850
    assert r1.max_rating == 2850
    assert r1.rank_title == "Red"
    assert r1.history is not None and len(r1.history) == 2

    r2 = adapter.fetch_one("freshman_ac")
    assert r2.status == "ok"
    assert r2.current_rating is None
    assert r2.rank_title == "Unrated"

    r3 = adapter.fetch_one("missing_ac")
    assert r3.status == "not_found"

    r4 = adapter.fetch_one("cf_blocked")
    assert r4.status == "rate_limited"


def test_aggregate_training_summary_combines_cf_and_atcoder() -> None:
    today_cn = datetime.now(timezone(timedelta(hours=8))).date()
    d0 = today_cn.isoformat()
    d1 = (today_cn - timedelta(days=1)).isoformat()

    cf_er = ExternalRating(
        user_id=1,
        platform="codeforces",
        handle="alice_cf",
        stats_json={
            "total_solved": 120,
            "total_submissions": 300,
            "ac_submissions": 150,
            "solved_7d": 5,
            "solved_30d": 20,
            "daily_ac": {d0: 2, d1: 1},
            "daily_sub": {d0: 4, d1: 3},
            "daily_max_diff": {d0: 1900, d1: 1400},
            "tags": {"dp": 25, "greedy": 40, "*special": 5},
            "difficulties": {"1200": 30, "1400": 20},
        },
    )
    ac_er = ExternalRating(
        user_id=1,
        platform="atcoder",
        handle="alice_ac",
        stats_json={
            "total_solved": 80,
            "total_submissions": 200,
            "ac_submissions": 100,
            "solved_7d": 3,
            "solved_30d": 12,
            "daily_ac": {d0: 1},
            "daily_sub": {d0: 2},
            "daily_max_diff": {d0: 2450},
            "tags": {},
            "difficulties": {"1200": 15, "1600": 10},
        },
    )

    summary = aggregate_training_summary([cf_er, ac_er])
    assert summary.total_solved == 200
    assert summary.cf_solved == 120
    assert summary.atcoder_solved == 80
    assert summary.solved_7d == 8
    assert summary.solved_30d == 32
    assert summary.current_streak == 2
    assert summary.max_streak == 2
    assert summary.active_days_365 == 2
    # Internal *special tag filtered out
    assert [t.tag for t in summary.tags] == ["greedy", "dp"]
    diff_map = {d.bucket: d.count for d in summary.difficulties}
    assert diff_map[1200] == 45
    assert diff_map[1400] == 20
    assert diff_map[1600] == 10
    hm_by_date = {c.date: c for c in summary.heatmap}
    assert hm_by_date[d0].max_diff == 2450  # max(1900, 2450)
    assert hm_by_date[d1].max_diff == 1400


def test_aggregate_training_summary_deduplicates_across_multiple_accounts() -> None:
    now_cn = datetime.now(timezone(timedelta(hours=8)))
    t_now = int(now_cn.timestamp()) - 3600
    t_15d = int((now_cn - timedelta(days=15)).timestamp())
    d0 = now_cn.date().isoformat()
    d15 = (now_cn - timedelta(days=15)).date().isoformat()

    cf_main = ExternalRating(
        user_id=1,
        platform="codeforces",
        handle="alice_main",
        is_primary=True,
        stats_json={
            "total_solved": 2,
            "total_submissions": 5,
            "ac_submissions": 2,
            "daily_sub": {d0: 2, d15: 3},
            "daily_ac_problems": {d15: ["1900C"], d0: ["1900D"]},
            "daily_max_diff": {d15: 1400, d0: 1600},
            "solved_problems": {
                "1900C": [t_15d, 1400, ["dp", "greedy"]],
                "1900D": [t_now, 1600, ["dp"]],
            },
        },
    )
    cf_alt = ExternalRating(
        user_id=1,
        platform="codeforces",
        handle="alice_alt",
        is_primary=False,
        stats_json={
            "total_solved": 3,
            "total_submissions": 6,
            "ac_submissions": 3,
            "daily_sub": {d0: 6},
            # 1900C already solved 15d ago on main; 1900D solved today on BOTH main and alt; 1900E is unique to alt
            "daily_ac_problems": {d0: ["1900C", "1900D", "1900E"]},
            "daily_max_diff": {d0: 1900},
            "solved_problems": {
                "1900C": [t_now, 1400, ["dp", "greedy"]],
                "1900D": [t_now, 1600, ["dp"]],
                "1900E": [t_now, 1900, ["graphs"]],
            },
        },
    )
    ac_main = ExternalRating(
        user_id=1,
        platform="atcoder",
        handle="alice_ac1",
        is_primary=True,
        stats_json={
            "total_solved": 1,
            "total_submissions": 2,
            "ac_submissions": 1,
            "daily_sub": {d0: 2},
            "daily_ac_problems": {d0: ["abc350_c"]},
            "daily_max_diff": {d0: 1200},
            "solved_problems": {
                "abc350_c": [t_now, 1200],
            },
        },
    )
    ac_alt = ExternalRating(
        user_id=1,
        platform="atcoder",
        handle="alice_ac2",
        is_primary=False,
        stats_json={
            "total_solved": 2,
            "total_submissions": 3,
            "ac_submissions": 2,
            "daily_sub": {d0: 3},
            # abc350_c duplicates ac_main on the same day; abc350_d is unique
            "daily_ac_problems": {d0: ["abc350_c", "abc350_d"]},
            "daily_max_diff": {d0: 1650},
            "solved_problems": {
                "abc350_c": [t_now, 1200],
                "abc350_d": [t_now, 1650],
            },
        },
    )

    summary = aggregate_training_summary([cf_main, cf_alt, ac_main, ac_alt])
    # Unique CF problems: {1900C, 1900D, 1900E} -> 3 (not 2+3=5)
    assert summary.cf_solved == 3
    # Unique AtCoder problems: {abc350_c, abc350_d} -> 2 (not 1+2=3)
    assert summary.atcoder_solved == 2
    assert summary.total_solved == 5

    # 1900C earliest first_ac is 15 days ago -> NOT in 7d, YES in 30d!
    # In 7d: 1900D, 1900E, abc350_c, abc350_d -> 4
    assert summary.solved_7d == 4
    assert summary.solved_30d == 5

    # Tags counted once per unique problem: dp in {1900C, 1900D}=2, greedy in {1900C}=1, graphs in {1900E}=1
    tag_map = {t.tag: t.count for t in summary.tags}
    assert tag_map == {"dp": 2, "graphs": 1, "greedy": 1}

    # Difficulties counted once per unique problem:
    # 1200: abc350_c (1), 1400: 1900C (1), 1600: 1900D + abc350_d (2), 1800: 1900E (1900 -> bucket 1800) (1)
    diff_map = {d.bucket: d.count for d in summary.difficulties}
    assert diff_map == {1200: 1, 1400: 1, 1600: 2, 1800: 1}

    # Heatmap same-day dedup on d0:
    # CF {1900C, 1900D, 1900E} (3, 1900D not doubled) + AtCoder {abc350_c, abc350_d} (2, abc350_c not doubled) = 5
    hm_by_date = {c.date: c for c in summary.heatmap}
    assert hm_by_date[d0].ac == 5
    assert hm_by_date[d0].max_diff == 1900
    assert hm_by_date[d15].ac == 1



@pytest.mark.parametrize("adapter_cls", [CodeforcesAdapter, AtCoderAdapter])
@pytest.mark.parametrize("failure_page", [0, 1])
@pytest.mark.parametrize("malformed", [False, True])
def test_incomplete_submission_pages_preserve_cached_stats(adapter_cls, failure_page, malformed, monkeypatch):
    monkeypatch.setattr("app.platforms.codeforces.CF_PAGE_SIZE", 1)
    monkeypatch.setattr("app.platforms.atcoder.ATCODER_PAGE_SIZE", 1)
    pages = []
    cf = adapter_cls is CodeforcesAdapter

    def handler(request):
        path = request.url.path
        if path.endswith("/user.info"):
            return httpx.Response(200, json={"status": "OK", "result": [{"handle": "member"}]})
        if path.endswith("/history/json"):
            return httpx.Response(200, json=[{"IsRated": False}])
        assert path.endswith(("/user.status", "/submissions"))
        pages.append(path)
        if len(pages) <= failure_page:
            rows = [{"id": 1, "epoch_second": 123, "creationTimeSeconds": 123}]
            return httpx.Response(200, json={"status": "OK", "result": rows} if cf else rows)
        if malformed:
            return httpx.Response(200, json={"status": "OK", "result": {}})
        return httpx.Response(200, json={"status": "FAILED"}) if cf else httpx.Response(429)

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        with adapter_cls(client=client, min_interval_seconds=0) as adapter:
            result = adapter.fetch_one("member", include_history=True)
        assert not client.is_closed
    assert len(pages) == failure_page + 1
    assert result.status == "ok" and result.stats is None
    row = ExternalRating(stats_json={"total_solved": 99})
    _apply_result(row, result)
    assert row.stats_json == {"total_solved": 99}


@pytest.mark.parametrize("adapter_cls", [CodeforcesAdapter, AtCoderAdapter])
def test_adapter_closes_owned_client(adapter_cls):
    with adapter_cls() as adapter:
        assert not adapter.client.is_closed
    assert adapter.client.is_closed


def test_difficulty_merge_uses_recency_then_primary_then_id():
    now = datetime.now(timezone.utc)

    def account(idx, primary, synced, rating):
        return ExternalRating(
            id=idx, platform="codeforces", is_primary=primary, synced_at=synced,
            stats_json={"solved_problems": {"1A": [1, rating]}},
        )

    rows = [
        account(1, True, now - timedelta(days=1), 800),
        account(2, False, now, 1200),
        account(4, True, now, 1600),
        account(3, True, now, 2000),
    ]
    for ordered in (rows, rows[::-1]):
        summary = aggregate_training_summary(ordered)
        assert [(d.bucket, d.count) for d in summary.difficulties] == [(2000, 1)]


def test_nowcoder_uid_history_and_paginated_practice():
    from app.platforms import get_platform_adapter
    from app.platforms.nowcoder import nowcoder_rank_from_rating

    def handler(request):
        path = request.url.path
        if path.endswith("/profile/456"):
            return httpx.Response(200, text='<a class="coder-name rate-score5" data-title="A">A&amp;B</a>')
        if path.endswith("/rating-history"):
            assert request.url.params["uid"] == "456"
            return httpx.Response(200, json={"data": [
                dict(contestId=i, contestName=f"Round {i}", rank=3, rating=1800 - i,
                     changeValue=-1, time=(1700000000 + i) * 1000) for i in reversed(range(102))
            ]})
        if path.endswith("/practice-coding"):
            page = int(request.url.params.get("page", 1))
            assert page <= 3
            return httpx.Response(200, text=f"""
                <div>123</div><span>题已通过</span><div>321</div><span>次提交</span>
                <tr><td>答案正确</td><td>2026-10-0{page} 12:34:56</td></tr>
                <tr><td>答案错误</td><td>2026-10-0{page} 12:33:26</td></tr>
                {f'<a data-page="{page + 1}">下一页</a>' if page < 3 else ""}
            """)
        if path.endswith("/profile/999"):
            return httpx.Response(404)
        if path.endswith("/profile/998"):
            return httpx.Response(200, text="missing")
        raise AssertionError(request.url)

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        adapter = get_platform_adapter("nowcoder", client=client, min_interval_seconds=0)
        for bad in ["abc", "-9", "9" * 21, ""]:
            result = adapter.fetch_one(bad)
            assert (result.status, result.error) == ("not_found", "牛客账号需填写纯数字 UID")
        for uid in ["999", "998"]:
            assert adapter.fetch_one(uid).status == "not_found"
        result = adapter.fetch_one(" 456 ")
        assert (result.handle, result.current_rating, result.max_rating, result.rank_title) == ("456", 1699, 1800, "Blue")
        assert len(result.history) == 100
        assert result.history[0] == dict(contest_id=2, contest_name="Round 2", old_rating=1799,
                                         new_rating=1798, rank=3, time=1700000002, delta=-1)
        assert result.stats["nickname"] == "A&B"
        assert (result.stats["total_solved"], result.stats["total_submissions"]) == (123, 321)
        assert result.stats["daily_ac"] == {f"2026-10-0{i}": 1 for i in range(1, 4)}
        assert result.stats["daily_sub"]["2026-10-03"] == 2
        assert adapter.fetch_one("456", include_history=False).stats == {"nickname": "A&B"}
    assert [nowcoder_rank_from_rating(i) for i in (None, 0, 1, 1200, 1500, 1800, 2200, 2600)] == [
        "Unrated", "Unrated", "Gray", "Green", "Blue", "Purple", "Orange", "Red"
    ]
