"""Unit tests for Codeforces and AtCoder external rating adapters (with mocked HTTP)."""

from __future__ import annotations

import httpx

from app.platforms.atcoder import AtCoderAdapter
from app.platforms.codeforces import CodeforcesAdapter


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
                    {"IsRated": True, "Place": 10, "OldRating": 0, "NewRating": 1800, "Performance": 2900, "ContestName": "ABC1", "EndTime": "2024-01-01T22:00:00+09:00"},
                    {"IsRated": False, "Place": 1, "OldRating": 1800, "NewRating": 1800, "Performance": 3000, "ContestName": "Unrated", "EndTime": "2024-01-02T22:00:00+09:00"},
                    {"IsRated": True, "Place": 5, "OldRating": 1800, "NewRating": 2850, "Performance": 3100, "ContestName": "ABC2", "EndTime": "2024-02-01T22:00:00+09:00"},
                ],
            )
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
