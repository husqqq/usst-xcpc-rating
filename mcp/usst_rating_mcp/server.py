"""USST XCPC Rating Admin MCP Server (FastMCP over stdio).

Exposes full administrative workflows via the USST XCPC Rating REST API:
- Member directory & account lifecycle
- Contest import (Excel/CSV ICPC, IOI, Award, DOMjudge, Canonical JSON) with name-only matching
- Contest roster manual binding & season historical backfill
- Season lifecycle, snapshots, and Elo-MMR replay status
- Honors wall management (XCPC with explicit podium_title, GPLT, Lanqiao)
- External OJ (Codeforces / AtCoder) sync

Configure via environment variables:
  USST_RATING_BASE_URL        e.g. http://127.0.0.1:8000 or https://example.com/rating
  USST_RATING_ADMIN_USERNAME  default: admin
  USST_RATING_ADMIN_PASSWORD  admin password (or provide USST_RATING_TOKEN)
  USST_RATING_TOKEN           optional pre-issued admin Bearer JWT
"""

from __future__ import annotations

from functools import lru_cache
from typing import Any, Literal
from urllib.parse import quote

try:
    from mcp.server.mcpserver import MCPServer as _MCPServer
except ModuleNotFoundError:  # pragma: no cover - compatibility with mcp 1.x
    from mcp.server.fastmcp import FastMCP as _MCPServer

from usst_rating_mcp.client import RatingAdminClient

mcp = _MCPServer(
    "usst-xcpc-rating-admin",
    instructions=(
        "USST XCPC Rating 管理员 MCP。用于管理集训队队员账号、导入与回放比赛榜单、"
        "处理仅姓名导入的重名/不活跃提醒、补录历史比赛成员、管理赛季与集训队荣誉墙。"
        "导入比赛前务必先调用 preview_contest_import 核对重名与不活跃队员提醒，再调用 commit_contest_import；"
        "批量导入荣誉前务必先调用 preview_honors_csv 核对，再调用 commit_honors_import。"
    ),
)


@lru_cache(maxsize=1)
def _client() -> RatingAdminClient:
    return RatingAdminClient()


# ============================================================
# Resources: Built-in Import & Honors Reference Guides
# ============================================================


@mcp.resource("usst://guides/import-format")
def guide_import_format() -> str:
    """Standard contest import formats (ICPC / IOI / Award / DOMjudge / Canonical JSON) and matching rules."""
    return """# USST XCPC Rating 比赛导入规范

## 1. 支持的源文件格式（format 参数）
- `excel`: ICPC 赛制 Excel/CSV（列：学号[可选]、姓名、过题数、罚时、是否计分[可选]）
- `ioi`: IOI 赛制 Excel/CSV（列：学号[可选]、姓名、总分、耗时[可选]、是否计分[可选]）
- `award`: 奖项分档 Excel/CSV（列：学号[可选]、姓名、奖项[金奖/银奖/铜奖/国一~国三/省一~省三/未获奖]、是否计分[可选]）
- `domjudge`: DOMjudge scoreboard.json / results.tsv（可附带 teams_file_path、groups_file_path）
- `canonical_json`: 标准 JSON（Schema v1，支持 icpc / ioi / award 与 row_bindings）

## 2. 匹配与留档规则
1. 允许上传完整原始榜单，未建号人员不会阻止导入，系统会完整留存 `raw_import_json`。
2. 允许无学号、仅姓名+成绩导入：有学号优先按学号匹配；无学号自动去掉前导 `*` 按姓名匹配。
3. 唯一同名自动匹配；若系统存在重名（`match_status="ambiguous_name"`），不会盲猜，需通过 `row_bindings` 或 `update_contest_roster` 手动指定 `student_id`。
4. 匹配到不活跃队员（`user_is_active=false`）时会在 `warnings` 中醒目提醒；可通过 `row_bindings: {row_key: null}` 显式排除。
5. 后续为未建号人员创建账号后，调用 `get_season_pending_backfills` + `backfill_season_members` 即可补录并重算赛季 Rating。
6. 导入时可传 `is_rated=false` 将整场比赛设为 Unrated（不计分）；入库后也可用 `update_contest(contest_id, is_rated=...)` 随时切换。
"""


@mcp.resource("usst://guides/honors-format")
def guide_honors_format() -> str:
    """Honor wall CSV and manual creation rules for XCPC, GPLT, and Lanqiao."""
    return """# USST XCPC Rating 荣誉墙导入规范

## 1. XCPC（12 列或 13 列，第 13 列冠亚季军可选）
表头：`赛事类型,比赛名称,年月,奖项,队员学号,队名,过题数,总题数,总排名,总队数,正式排名,正式队数,冠亚季军`
- `赛事类型`：`区域赛` / `邀请赛` / `市赛`（或 `regional` / `invitational` / `city`）
- `年月`：`YYYY-MM`
- `奖项`：`金奖` / `银奖` / `铜奖`（或 `gold` / `silver` / `bronze`）
- `队员学号`：1~3 名队员学号用 `|` 连接
- `冠亚季军`（可选）：按校排等实际奖项填写 `冠军` / `亚军` / `季军`，非冠亚季军留空或填 `无`（不再按正式排名 1~3 自动判定）

## 2. 天梯赛 GPLT（固定 8 列，仅个人国奖）
表头：`比赛名称,年月,国一分数线,国二分数线,国三分数线,奖项,学号,分数`
- 同一场赛事国一 >= 国二 >= 国三分数线必须一致，`奖项` 为 `国一` / `国二` / `国三`

## 3. 蓝桥杯（固定 6 列）
表头：`赛段,比赛名称,年月,奖项,学号,组别`
- `赛段`：`国赛`（奖项国一~国三）或 `省赛`（奖项省一~省三）
- `组别`：`C/C++ A组` / `C/C++ B组` / `Java A组` / `Java B组` / `Python A组` / `Python B组`
"""


# ============================================================
# A. System Health & Public Read-Only Queries
# ============================================================


@mcp.tool()
def health_check() -> dict[str, Any]:
    """Check API server connectivity and verify current admin authentication."""
    c = _client()
    health = c.request("GET", "/api/health", auth=False)
    me = c.request("GET", "/api/auth/me", auth=True)
    return {
        "base_url": c.base_url,
        "health": health,
        "authenticated_user": {
            "username": me.get("username"),
            "display_name": me.get("display_name"),
            "role": me.get("role"),
        },
    }


@mcp.tool()
def list_seasons() -> dict[str, Any]:
    """List all seasons with current/frozen flags, contest counts, and replay status."""
    items = _client().request("GET", "/api/seasons", auth=False)
    return {"count": len(items), "seasons": items}


@mcp.tool()
def get_leaderboard(
    season_id: int | None = None,
    grade: str | None = None,
    search: str | None = None,
    only_played: bool = False,
) -> dict[str, Any]:
    """Fetch leaderboard standings for the active or specified season."""
    return _client().request(
        "GET",
        "/api/leaderboard",
        auth=False,
        params={
            "season_id": season_id,
            "grade": grade,
            "search": search,
            "only_played": "true" if only_played else None,
        },
    )


@mcp.tool()
def list_contests(season_id: int | None = None) -> dict[str, Any]:
    """List contests in the current or specified season."""
    items = _client().request("GET", "/api/contests", auth=False, params={"season_id": season_id})
    return {"count": len(items), "contests": items}


@mcp.tool()
def get_contest_detail(slug: str) -> dict[str, Any]:
    """Get contest metadata, standings, and Elo-MMR rating deltas by contest slug."""
    return _client().request("GET", f"/api/contests/{quote(slug, safe='')}", auth=False)


@mcp.tool()
def get_member_profile(student_id: str, season_id: int | None = None) -> dict[str, Any]:
    """Get a member's full profile (rating history, CF/AtCoder stats, honors)."""
    return _client().request(
        "GET",
        f"/api/users/{quote(student_id, safe='')}",
        auth=False,
        params={"season_id": season_id},
    )


# ============================================================
# B. Member Management (Admin)
# ============================================================


@mcp.tool()
def list_members(
    query: str | None = None,
    grade: str | None = None,
    is_active: bool | None = None,
) -> dict[str, Any]:
    """List all team member accounts with optional local filtering by query, grade, or active status."""
    members: list[dict[str, Any]] = _client().request("GET", "/api/admin/users")
    out: list[dict[str, Any]] = []
    q = (query or "").strip().lower()
    for m in members:
        if grade is not None and (m.get("grade") or "") != grade:
            continue
        if is_active is not None and bool(m.get("is_active")) != is_active:
            continue
        if q:
            haystack = " ".join(
                str(x or "")
                for x in (
                    m.get("student_id"),
                    m.get("display_name"),
                    m.get("grade"),
                    m.get("cf_handle"),
                    m.get("atcoder_handle"),
                    *(m.get("cf_handles") or []),
                    *(m.get("atcoder_handles") or []),
                )
            ).lower()
            if q not in haystack:
                continue
        out.append(m)
    return {"count": len(out), "members": out}


@mcp.tool()
def create_member(
    student_id: str,
    display_name: str,
    grade: str | None = None,
    password: str | None = None,
    is_active: bool = True,
) -> dict[str, Any]:
    """Create a single member account (10-digit student_id). Returns user summary and initial_password."""
    payload: dict[str, Any] = {
        "student_id": student_id,
        "display_name": display_name,
        "is_active": is_active,
    }
    if grade is not None:
        payload["grade"] = grade
    if password is not None:
        payload["password"] = password
    return _client().request("POST", "/api/admin/users", json_body=payload)


@mcp.tool()
def batch_create_members(users: list[dict[str, Any]]) -> dict[str, Any]:
    """Batch create up to 500 member accounts.

    Each item in `users`: {"student_id": "2026010001", "display_name": "姓名", "grade": "2026级", "password": optional}.
    Returns created credentials and skipped rows with reasons.
    """
    return _client().request("POST", "/api/admin/users/batch", json_body={"users": users})


@mcp.tool()
def update_member(
    student_id: str,
    display_name: str | None = None,
    grade: str | None = None,
    is_active: bool | None = None,
    cf_handles: list[str] | None = None,
    atcoder_handles: list[str] | None = None,
    clear_cf_handle: bool = False,
    clear_atcoder_handle: bool = False,
) -> dict[str, Any]:
    """Update a member's display_name, grade (empty string clears), active status, or CF/AtCoder handles."""
    payload: dict[str, Any] = {}
    if display_name is not None:
        payload["display_name"] = display_name
    if grade is not None:
        payload["grade"] = grade
    if is_active is not None:
        payload["is_active"] = is_active
    if cf_handles is not None:
        payload["cf_handles"] = cf_handles
    if atcoder_handles is not None:
        payload["atcoder_handles"] = atcoder_handles
    if clear_cf_handle:
        payload["clear_cf_handle"] = True
    if clear_atcoder_handle:
        payload["clear_atcoder_handle"] = True
    return _client().request(
        "PATCH", f"/api/admin/users/{quote(student_id, safe='')}", json_body=payload
    )


@mcp.tool()
def reset_member_password(student_id: str, new_password: str | None = None) -> dict[str, Any]:
    """Reset a member's password (generates a random password if new_password is omitted)."""
    return _client().request(
        "POST",
        f"/api/admin/users/{quote(student_id, safe='')}/reset-password",
        json_body={"new_password": new_password},
    )


@mcp.tool()
def delete_member(student_id: str, expected_user_id: int | None = None) -> dict[str, Any]:
    """Delete a member account (backend only allows deleting accounts with zero contest entries and zero honors)."""
    return _client().request(
        "DELETE",
        f"/api/admin/users/{quote(student_id, safe='')}",
        params={"expected_user_id": expected_user_id},
    )


# ============================================================
# C. Contest Import, Roster Binding & Historical Backfill
# ============================================================


@mcp.tool()
def preview_contest_import(
    format: Literal["excel", "ioi", "award", "domjudge", "canonical_json"] = "excel",
    file_path: str | None = None,
    content_text: str | None = None,
    filename: str | None = None,
    contest_id: str | None = None,
    title: str | None = None,
    contest_time: str | None = None,
    weight: float = 1.0,
    is_rated: bool | None = None,
    season_id: int | None = None,
    use_explicit_rank: bool = False,
    exclude_zero_submissions: bool = True,
    exclude_groups: str = "",
    teams_file_path: str | None = None,
    groups_file_path: str | None = None,
) -> dict[str, Any]:
    """Parse and preview a contest scoreboard before importing.

    Provide EITHER `file_path` (local .xlsx/.csv/.json/.tsv file) OR `content_text` (raw CSV/JSON/TSV string).
    Supports name-only tables without student_id, returns auto-matched rows, duplicate-name `candidates`,
    inactive member warnings, and the normalized `canonical` payload for `commit_contest_import`.
    """
    if bool(file_path) == bool(content_text):
        raise ValueError("必须且只能提供 file_path 或 content_text 之一")

    files: dict[str, Any] = {}
    if file_path:
        files["file"] = RatingAdminClient.read_file_tuple(file_path)
    else:
        default_name = filename or ("contest.json" if format == "canonical_json" else "standings.csv")
        mime = "application/json" if default_name.endswith(".json") else "text/csv; charset=utf-8"
        files["file"] = (default_name, (content_text or "").encode("utf-8"), mime)

    if teams_file_path:
        files["teams_file"] = RatingAdminClient.read_file_tuple(teams_file_path)
    if groups_file_path:
        files["groups_file"] = RatingAdminClient.read_file_tuple(groups_file_path)

    form: dict[str, Any] = {
        "format": format,
        "weight": str(weight),
        "use_explicit_rank": "true" if use_explicit_rank else "false",
        "exclude_zero_submissions": "true" if exclude_zero_submissions else "false",
    }
    if contest_id:
        form["contest_id"] = contest_id
    if title:
        form["title"] = title
    if contest_time:
        form["contest_time"] = contest_time
    if is_rated is not None:
        form["is_rated"] = "true" if is_rated else "false"
    if season_id is not None:
        form["season_id"] = str(season_id)
    if exclude_groups:
        form["exclude_groups"] = exclude_groups

    return _client().request("POST", "/api/admin/contests/preview", data=form, files=files)


@mcp.tool()
def commit_contest_import(
    canonical_payload: dict[str, Any],
    row_bindings: dict[str, str | None] | None = None,
    is_rated: bool | None = None,
) -> dict[str, Any]:
    """Commit a previewed contest into the database and queue full-season Elo-MMR replay.

    Pass the `canonical` object returned by `preview_contest_import`.
    Optionally pass `row_bindings` mapping `row_key` -> `student_id` (to resolve duplicate names or manual matches)
    or `row_key` -> `None` (to explicitly exclude an unwanted inactive/guest row while keeping it in raw archive).
    """
    body = dict(canonical_payload)
    if row_bindings is not None:
        merged = dict(body.get("row_bindings") or {})
        merged.update(row_bindings)
        body["row_bindings"] = merged
    if is_rated is not None:
        body["is_rated"] = is_rated
    return _client().request("POST", "/api/admin/contests", json_body=body)


@mcp.tool()
def update_contest(
    contest_id: int,
    title: str | None = None,
    contest_time: str | None = None,
    weight: float | None = None,
    is_rated: bool | None = None,
    season_id: int | None = None,
) -> dict[str, Any]:
    """Update an existing contest's title, time, weight (0.1~5.0), Rated/Unrated flag, or season, and replay ratings."""
    payload: dict[str, Any] = {}
    if title is not None:
        payload["title"] = title
    if contest_time is not None:
        payload["contest_time"] = contest_time
    if weight is not None:
        payload["weight"] = weight
    if is_rated is not None:
        payload["is_rated"] = is_rated
    if season_id is not None:
        payload["season_id"] = season_id
    return _client().request("PATCH", f"/api/admin/contests/{contest_id}", json_body=payload)


@mcp.tool()
def delete_contest(contest_id: int) -> dict[str, Any]:
    """Delete a contest and trigger full-season Elo-MMR replay."""
    return _client().request("DELETE", f"/api/admin/contests/{contest_id}")


@mcp.tool()
def get_contest_roster(contest_id: int) -> dict[str, Any]:
    """Inspect a contest's saved full raw scoreboard, current bindings, duplicate-name candidates, and inactive flags."""
    return _client().request("GET", f"/api/admin/contests/{contest_id}/roster")


@mcp.tool()
def update_contest_roster(
    contest_id: int,
    assignments: list[dict[str, Any]],
) -> dict[str, Any]:
    """Update which raw scoreboard rows are included and which member each row binds to, then replay season ratings.

    Each item in `assignments`: {"row_key": "row:1", "student_id": "2026010001", "is_rated": true}.
    Any raw row omitted from `assignments` is excluded from contest entries (while staying archived in raw_import_json).
    """
    return _client().request(
        "PUT",
        f"/api/admin/contests/{contest_id}/roster",
        json_body={"assignments": assignments},
    )


@mcp.tool()
def get_season_pending_backfills(season_id: int) -> dict[str, Any]:
    """Find newly-registered members appearing in historical raw scoreboards of a season, plus ambiguous-name counts."""
    return _client().request("GET", f"/api/admin/seasons/{season_id}/pending-backfills")


@mcp.tool()
def backfill_season_members(season_id: int, student_ids: list[str]) -> dict[str, Any]:
    """Backfill selected members into all matched historical contests in a season and trigger Elo-MMR replay."""
    return _client().request(
        "POST",
        f"/api/admin/seasons/{season_id}/backfill-members",
        json_body={"student_ids": student_ids},
    )


# ============================================================
# D. Season Lifecycle & Replay
# ============================================================


@mcp.tool()
def reset_season(name: str, initial_rating: int = 1400) -> dict[str, Any]:
    """Archive/freeze the current season and start a new active season with everyone reset to initial_rating."""
    return _client().request(
        "POST",
        "/api/admin/seasons/reset",
        json_body={
            "name": name,
            "initial_rating": initial_rating,
            "algorithm": "elo_mmr",
            "set_as_current": True,
        },
    )


@mcp.tool()
def activate_season(season_id: int) -> dict[str, Any]:
    """Switch the active (current) season to the specified season_id."""
    return _client().request("POST", f"/api/admin/seasons/{season_id}/activate")


@mcp.tool()
def freeze_season(season_id: int) -> dict[str, Any]:
    """Rebuild/freeze the leaderboard snapshot for an archived season."""
    return _client().request("POST", f"/api/admin/seasons/{season_id}/freeze")


@mcp.tool()
def recalculate_season(season_id: int) -> dict[str, Any]:
    """Queue a full-season Elo-MMR replay recalculation."""
    return _client().request("POST", f"/api/admin/seasons/{season_id}/recalculate")


@mcp.tool()
def get_replay_status(season_id: int) -> dict[str, Any]:
    """Check the background Elo-MMR replay status for a season."""
    return _client().request("GET", f"/api/admin/seasons/{season_id}/replay-status")


# ============================================================
# E. Honors Wall Management (Admin)
# ============================================================


@mcp.tool()
def list_honors(
    category: str | None = None,
    contest_id: int | None = None,
    award_level: str | None = None,
    year: int | None = None,
    search: str | None = None,
) -> dict[str, Any]:
    """Query the honors wall summary and award list (supports category, year, award_level, search)."""
    return _client().request(
        "GET",
        "/api/honors",
        auth=False,
        params={
            "category": category,
            "contest_id": contest_id,
            "award_level": award_level,
            "year": year,
            "search": search,
        },
    )


@mcp.tool()
def create_honor_award(
    category: Literal["xcpc", "gplt", "lanqiao"],
    subtype: str,
    title: str,
    contest_month: str,
    award_level: str,
    member_student_ids: list[str],
    podium_title: Literal["冠军", "亚军", "季军"] | None = None,
    team_name: str | None = None,
    solved_count: int | None = None,
    total_problems: int | None = None,
    overall_rank: int | None = None,
    total_teams: int | None = None,
    official_rank: int | None = None,
    official_teams: int | None = None,
    gplt_cutoff_nat1: int | None = None,
    gplt_cutoff_nat2: int | None = None,
    gplt_cutoff_nat3: int | None = None,
    score: int | None = None,
    division: str | None = None,
) -> dict[str, Any]:
    """Create a single honor award record.

    - XCPC (`subtype` in regional/invitational/city; `award_level` in gold/silver/bronze):
      requires team_name, solved_count, total_problems, overall_rank, total_teams, official_rank, official_teams;
      `podium_title` ('冠军'/'亚军'/'季军') is optional and independent of official_rank.
    - GPLT (`subtype`='national'; `award_level` in nat1/nat2/nat3):
      requires gplt_cutoff_nat1 >= gplt_cutoff_nat2 >= gplt_cutoff_nat3 and score.
    - Lanqiao (`subtype` in national/provincial; `award_level` in nat1..3 or prov1..3):
      requires division (e.g. 'C/C++ A组').
    """
    payload: dict[str, Any] = {
        "category": category,
        "subtype": subtype,
        "title": title,
        "contest_month": contest_month,
        "award_level": award_level,
        "member_student_ids": member_student_ids,
    }
    optional_fields = {
        "podium_title": podium_title,
        "team_name": team_name,
        "solved_count": solved_count,
        "total_problems": total_problems,
        "overall_rank": overall_rank,
        "total_teams": total_teams,
        "official_rank": official_rank,
        "official_teams": official_teams,
        "gplt_cutoff_nat1": gplt_cutoff_nat1,
        "gplt_cutoff_nat2": gplt_cutoff_nat2,
        "gplt_cutoff_nat3": gplt_cutoff_nat3,
        "score": score,
        "division": division,
    }
    for k, v in optional_fields.items():
        if v is not None:
            payload[k] = v
    return _client().request("POST", "/api/admin/honors/awards", json_body=payload)


@mcp.tool()
def preview_honors_csv(
    category: Literal["xcpc", "gplt", "lanqiao"],
    csv_text: str | None = None,
    file_path: str | None = None,
) -> dict[str, Any]:
    """Preview bulk honor CSV import (provide EITHER csv_text OR file_path).

    XCPC accepts 12 columns (no podium) or 13 columns (optional 13th column: 冠军/亚军/季军).
    Returns per-row validation, matched members, and `valid_items` ready for `commit_honors_import`.
    """
    if bool(csv_text) == bool(file_path):
        raise ValueError("必须且只能提供 csv_text 或 file_path 之一")
    if file_path:
        return _client().request(
            "POST",
            "/api/admin/honors/import/preview",
            data={"category": category},
            files={"file": RatingAdminClient.read_file_tuple(file_path, "text/csv; charset=utf-8")},
        )
    return _client().request(
        "POST",
        "/api/admin/honors/import/preview",
        data={"category": category, "csv_text": csv_text or ""},
    )


@mcp.tool()
def commit_honors_import(items: list[dict[str, Any]]) -> dict[str, Any]:
    """Commit validated honor items returned by `preview_honors_csv` (you may set `podium_title` on XCPC items first)."""
    return _client().request("POST", "/api/admin/honors/import/commit", json_body={"items": items})


@mcp.tool()
def update_honor_contest(
    contest_id: int,
    title: str | None = None,
    contest_month: str | None = None,
    gplt_cutoff_nat1: int | None = None,
    gplt_cutoff_nat2: int | None = None,
    gplt_cutoff_nat3: int | None = None,
) -> dict[str, Any]:
    """Edit an existing honor contest's title, month (YYYY-MM), or GPLT cutoffs."""
    payload: dict[str, Any] = {}
    if title is not None:
        payload["title"] = title
    if contest_month is not None:
        payload["contest_month"] = contest_month
    if gplt_cutoff_nat1 is not None:
        payload["gplt_cutoff_nat1"] = gplt_cutoff_nat1
    if gplt_cutoff_nat2 is not None:
        payload["gplt_cutoff_nat2"] = gplt_cutoff_nat2
    if gplt_cutoff_nat3 is not None:
        payload["gplt_cutoff_nat3"] = gplt_cutoff_nat3
    return _client().request("PATCH", f"/api/admin/honors/contests/{contest_id}", json_body=payload)


@mcp.tool()
def delete_honor_award(award_id: int) -> dict[str, Any]:
    """Delete an honor award (automatically removes its parent contest if no other awards remain)."""
    return _client().request("DELETE", f"/api/admin/honors/awards/{award_id}")


# ============================================================
# F. External OJ Sync
# ============================================================


@mcp.tool()
def sync_external_ratings() -> dict[str, Any]:
    """Trigger immediate batch synchronization of Codeforces & AtCoder ratings for all active bound members."""
    return _client().request("POST", "/api/admin/sync-external")


def main() -> None:
    mcp.run(transport="stdio")


if __name__ == "__main__":
    main()
