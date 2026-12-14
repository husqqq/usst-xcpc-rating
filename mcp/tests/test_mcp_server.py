"""End-to-end & protocol tests for the USST XCPC Rating Admin MCP server."""

from __future__ import annotations

import json
import os
from pathlib import Path
import sys

import httpx
import pytest
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

from usst_rating_mcp.client import RatingAdminClient, RatingApiError
from usst_rating_mcp import server as mcp_server

MCP_DIR = Path(__file__).resolve().parents[1]


def _local_api_ready() -> bool:
    try:
        r = httpx.get("http://127.0.0.1:8000/api/health", timeout=2.0)
        return r.status_code == 200
    except Exception:
        return False


@pytest.mark.asyncio
async def test_mcp_registers_expected_tools_and_resources() -> None:
    tool_names = {t.name for t in await mcp_server.mcp.list_tools()}
    expected = {
        "health_check",
        "list_seasons",
        "get_leaderboard",
        "list_contests",
        "get_contest_detail",
        "get_member_profile",
        "list_members",
        "create_member",
        "batch_create_members",
        "update_member",
        "reset_member_password",
        "delete_member",
        "preview_contest_import",
        "commit_contest_import",
        "update_contest",
        "delete_contest",
        "get_contest_roster",
        "update_contest_roster",
        "get_season_pending_backfills",
        "backfill_season_members",
        "reset_season",
        "activate_season",
        "freeze_season",
        "recalculate_season",
        "get_replay_status",
        "list_honors",
        "create_honor_award",
        "preview_honors_csv",
        "commit_honors_import",
        "update_honor_contest",
        "delete_honor_award",
        "sync_external_ratings",
    }
    assert expected.issubset(tool_names)


def test_client_requires_credentials_when_missing() -> None:
    c = RatingAdminClient(base_url="http://127.0.0.1:1", username="admin", password="", token="")
    with pytest.raises(RatingApiError, match="未配置管理员凭据"):
        c._ensure_token()
    c.close()


@pytest.mark.asyncio
@pytest.mark.skipif(not _local_api_ready(), reason="Local backend on http://127.0.0.1:8000 is not running")
async def test_stdio_mcp_session_against_local_api() -> None:
    """Spawn the real stdio MCP server and call key tools & resources over MCP protocol."""
    env = dict(os.environ)
    env.update(
        {
            "USST_RATING_BASE_URL": "http://127.0.0.1:8000",
            "USST_RATING_ADMIN_USERNAME": "admin",
            "USST_RATING_ADMIN_PASSWORD": os.environ.get("USST_RATING_ADMIN_PASSWORD", "admin123456"),
        }
    )
    params = StdioServerParameters(
        command=sys.executable,
        args=["-m", "usst_rating_mcp.server"],
        cwd=str(MCP_DIR),
        env=env,
    )

    async with stdio_client(params) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()

            # 1. Verify tools & resources advertised over MCP
            tools = await session.list_tools()
            assert len(tools.tools) >= 32
            resources = await session.list_resources()
            uris = {str(r.uri) for r in resources.resources}
            assert "usst://guides/import-format" in uris
            assert "usst://guides/honors-format" in uris

            # 2. Read resource guide
            guide = await session.read_resource("usst://guides/honors-format")
            assert "冠亚季军" in guide.contents[0].text

            # 3. Call health_check (verifies lazy JWT login)
            health_res = await session.call_tool("health_check", {})
            assert not health_res.is_error
            health_data = json.loads(health_res.content[0].text)
            assert health_data["health"]["status"] == "ok"
            assert health_data["authenticated_user"]["role"] == "admin"

            # 4. List members & seasons
            seasons_res = await session.call_tool("list_seasons", {})
            seasons_data = json.loads(seasons_res.content[0].text)
            seasons = seasons_data["seasons"]
            assert len(seasons) >= 1
            cur_season = next(s for s in seasons if s["is_current"])

            members_res = await session.call_tool("list_members", {"is_active": False})
            members_data = json.loads(members_res.content[0].text)
            assert members_data["count"] >= 1

            # 5. Preview name-only unrated CSV (non-destructive)
            csv_text = "name,solved,penalty\n林知行,8,400\n陈思源,7,350\n路人甲,3,200\n"
            prev_res = await session.call_tool(
                "preview_contest_import",
                {
                    "format": "excel",
                    "content_text": csv_text,
                    "contest_id": "mcp-smoke-preview",
                    "title": "MCP 预览校验",
                    "is_rated": False,
                },
            )
            assert not prev_res.is_error
            prev_data = json.loads(prev_res.content[0].text)
            assert prev_data["canonical"]["is_rated"] is False
            by_name = {r["raw_name"]: r for r in prev_data["rows"]}
            assert by_name["林知行"]["match_status"] == "matched_name"
            assert by_name["陈思源"]["user_is_active"] is False
            assert by_name["路人甲"]["match_status"] == "unmatched"

            # 6. Check pending backfills endpoint
            bf_res = await session.call_tool(
                "get_season_pending_backfills", {"season_id": cur_season["id"]}
            )
            assert not bf_res.is_error
            bf_data = json.loads(bf_res.content[0].text)
            assert bf_data["season_id"] == cur_season["id"]

            # 7. Preview 13-col XCPC honors CSV with explicit school-rank podium
            honor_csv = (
                "赛事类型,比赛名称,年月,奖项,队员学号,队名,过题数,总题数,总排名,总队数,正式排名,正式队数,冠亚季军\n"
                "区域赛,2026 MCP 测试站,2026-11,金奖,2023000101|2024000101,Demo Team,9,13,5,300,4,280,季军\n"
            )
            hprev_res = await session.call_tool(
                "preview_honors_csv", {"category": "xcpc", "csv_text": honor_csv}
            )
            assert not hprev_res.is_error
            hprev_data = json.loads(hprev_res.content[0].text)
            assert hprev_data["errors"] == []
            assert hprev_data["rows"][0]["podium_title"] == "季军"
