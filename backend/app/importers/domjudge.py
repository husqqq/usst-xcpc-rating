"""DOMjudge scoreboard importer (API v4 scoreboard.json + teams.json, or results.tsv).

Inspired by greenthree/usts-rating/scripts/import_contest.py and enhanced for
individual student_id matching, zero-submission filtering, and group exclusion.
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import re
from typing import Any

from app.importers.base import (
    BaseImporter,
    ImportOptions,
    clean_student_id,
    normalize_canonical_standings,
    parse_penalty_minutes,
    sanitize_slug,
)
from app.schemas import CanonicalContestPayload, CanonicalStandingItem

STUDENT_ID_REGEX = re.compile(r"(?<!\d)(\d{7,14})(?!\d)")


def _extract_student_id(team_id: str, team_info: dict[str, Any], row: dict[str, Any]) -> str:
    """Resolve student_id from DOMjudge team metadata with clear fallback priority."""
    for candidate in (
        team_info.get("icpc_id"),
        team_info.get("student_id"),
        team_info.get("username"),
        team_info.get("members"),
        row.get("student_id"),
    ):
        sid = clean_student_id(candidate)
        if sid:
            # If members has multiple whitespace/comma separated tokens, take first numeric or token
            m = STUDENT_ID_REGEX.search(sid)
            if m:
                return m.group(1)
            first = re.split(r"[,;/\s|]+", sid)[0].strip()
            if first:
                return first

    # Fallback: try extracting numeric student_id from team name / display_name
    for text_field in (team_info.get("name"), team_info.get("display_name"), row.get("team_name")):
        if text_field:
            m = STUDENT_ID_REGEX.search(str(text_field))
            if m:
                return m.group(1)

    return clean_student_id(team_id)


def _has_any_submission(row: dict[str, Any]) -> bool:
    problems = row.get("problems")
    if not isinstance(problems, list) or not problems:
        # No problem breakdown provided; rely on solved/penalty
        score = row.get("score") or {}
        return int(score.get("num_solved", 0)) > 0 or int(score.get("total_time", 0)) > 0
    for prob in problems:
        if not isinstance(prob, dict):
            continue
        if (
            int(prob.get("num_judged", 0)) > 0
            or int(prob.get("num_pending", 0)) > 0
            or bool(prob.get("solved", False))
        ):
            return True
    return False


def _team_is_rated(team: dict[str, Any], name: str, excluded_groups: set[str]) -> bool:
    return not (
        team.get("hidden")
        or str(name).startswith("*")
        or any(str(group) in excluded_groups for group in team.get("group_ids") or [])
    )


class DOMjudgeImporter(BaseImporter):
    format_name = "domjudge"

    def parse(self, raw_bytes: bytes, filename: str, options: ImportOptions) -> CanonicalContestPayload:
        text = raw_bytes.decode("utf-8-sig")
        stripped = text.lstrip()
        if not stripped:
            raise ValueError("文件内容为空")

        if stripped.startswith("{") or stripped.startswith("["):
            items = self._parse_api_json(text, options)
        elif stripped.startswith("results\t") or "\t" in stripped.splitlines()[0]:
            items = self._parse_results_tsv(text, options)
        else:
            raise ValueError(
                f"Unrecognized DOMjudge export format in '{filename}'. "
                "Expected API v4 scoreboard.json or results.tsv."
            )

        if not items:
            raise ValueError("No valid standings rows extracted from DOMjudge export")

        normalized = normalize_canonical_standings(
            items, use_explicit_rank=options.use_explicit_rank
        )
        slug = sanitize_slug(options.contest_id or filename.rsplit(".", 1)[0])
        title = options.title or slug
        contest_time = options.contest_time or datetime.now(timezone.utc)

        return CanonicalContestPayload(
            schema_version=1,
            contest_id=slug,
            title=title,
            contest_time=contest_time,
            source="domjudge",
            rank_mode="explicit" if options.use_explicit_rank else "auto",
            weight=options.weight,
            is_rated=options.is_rated,
            season_id=options.season_id,
            standings=normalized,
        )

    def _load_teams_meta(self, options: ImportOptions) -> dict[str, dict[str, Any]]:
        meta: dict[str, dict[str, Any]] = {}
        if not options.teams_bytes:
            return meta
        text = options.teams_bytes.decode("utf-8-sig").lstrip()
        if text.startswith("[") or text.startswith("{"):
            parsed = json.loads(text)
            rows = parsed if isinstance(parsed, list) else parsed.get("teams", [])
            for t in rows:
                if isinstance(t, dict) and t.get("id") is not None:
                    meta[str(t["id"])] = t
        else:
            # Parse DOMjudge teams.tsv (version header + tab-separated rows)
            for idx, line in enumerate(text.splitlines()):
                if not line.strip():
                    continue
                cols = line.split("\t")
                if idx == 0 and cols[0].lower() == "teams":
                    continue
                if len(cols) >= 4:
                    # Standard ICPC teams.tsv: team_id, external_id/icpc_id, group_id, team_name, ...
                    tid = cols[0].strip()
                    meta[tid] = {
                        "id": tid,
                        "icpc_id": cols[1].strip() or None,
                        "group_ids": [cols[2].strip()] if cols[2].strip() else [],
                        "name": cols[3].strip(),
                        "display_name": cols[3].strip(),
                    }
        return meta

    def _load_hidden_groups(self, options: ImportOptions) -> set[str]:
        excluded = set(options.exclude_groups)
        if not options.groups_bytes:
            return excluded
        try:
            groups = json.loads(options.groups_bytes.decode("utf-8-sig"))
            if isinstance(groups, list):
                for g in groups:
                    if not isinstance(g, dict):
                        continue
                    gid = str(g.get("id", ""))
                    name = str(g.get("name", "")).lower()
                    if g.get("hidden") or any(k in name for k in ("observer", "jury", "system", "打星", "unofficial")):
                        if gid:
                            excluded.add(gid)
        except Exception:
            pass
        return excluded

    def _parse_api_json(self, text: str, options: ImportOptions) -> list[CanonicalStandingItem]:
        sb_data = json.loads(text)
        if isinstance(sb_data, dict) and isinstance(sb_data.get("rows"), list):
            rows = sb_data["rows"]
        elif isinstance(sb_data, list):
            rows = sb_data
        else:
            raise ValueError("DOMjudge JSON must be an object containing 'rows' or a JSON array")

        teams_meta = self._load_teams_meta(options)
        excluded_groups = self._load_hidden_groups(options)

        items: list[CanonicalStandingItem] = []
        for idx, row in enumerate(rows, start=1):
            if not isinstance(row, dict):
                continue
            if row.get("score") is not None and not isinstance(row["score"], dict):
                raise ValueError(f"第 {idx} 行 score 必须是对象")
            if options.exclude_zero_submissions and not _has_any_submission(row):
                continue

            team_id = str(row.get("team_id", f"team_{idx}"))
            team_info = teams_meta.get(team_id, {})
            display_name = (
                team_info.get("display_name")
                or team_info.get("name")
                or row.get("team_name")
                or f"Team {team_id}"
            )
            is_rated = _team_is_rated(team_info, display_name, excluded_groups)

            student_id = _extract_student_id(team_id, team_info, row)
            score_obj = row.get("score") or {}
            solved = int(score_obj.get("num_solved", 0))
            penalty = parse_penalty_minutes(score_obj.get("total_time", 0))
            rank_val = row.get("rank")

            items.append(
                CanonicalStandingItem(
                    student_id=student_id,
                    name=str(display_name),
                    rank=int(rank_val) if rank_val is not None else None,
                    solved=solved,
                    penalty=penalty,
                    is_rated=is_rated,
                )
            )
        return items

    def _parse_results_tsv(self, text: str, options: ImportOptions) -> list[CanonicalStandingItem]:
        teams_meta = self._load_teams_meta(options)
        excluded_groups = self._load_hidden_groups(options)
        items: list[CanonicalStandingItem] = []

        for idx, line in enumerate(text.splitlines()):
            if not line.strip():
                continue
            cols = line.split("\t")
            if idx == 0 and cols[0].strip().lower() == "results":
                continue
            if len(cols) < 5:
                continue
            team_id = cols[0].strip()
            rank_raw = cols[1].strip()
            solved = int(cols[3].strip() or 0)
            penalty = parse_penalty_minutes(cols[4].strip())

            team_info = teams_meta.get(team_id, {})
            display_name = team_info.get("display_name") or team_info.get("name") or f"Team {team_id}"
            is_rated = _team_is_rated(team_info, display_name, excluded_groups)
            student_id = _extract_student_id(team_id, team_info, {})

            items.append(
                CanonicalStandingItem(
                    student_id=student_id,
                    name=str(display_name),
                    rank=int(rank_raw) if rank_raw.isdigit() else None,
                    solved=solved,
                    penalty=penalty,
                    is_rated=is_rated,
                )
            )
        return items
