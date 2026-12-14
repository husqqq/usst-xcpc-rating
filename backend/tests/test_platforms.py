"""Unit tests for Codeforces and AtCoder external rating adapters (with mocked HTTP)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import httpx

from app.models import ExternalRating
from app.platforms.atcoder import AtCoderAdapter
from app.platforms.codeforces import CodeforcesAdapter
from app.platforms.sync_service import aggregate_training_summary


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
                    {"id": 1, "epoch_second": int(datetime.now(timezone.utc).timestamp()) - 3600, "problem_id": "abc350_c", "result": "AC"},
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

