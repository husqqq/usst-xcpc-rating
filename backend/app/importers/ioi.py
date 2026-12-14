"""IOI-format contest standings importer (Excel .xlsx / CSV .csv ranked by total score DESC)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from app.importers.base import (
    BaseImporter,
    ImportOptions,
    clean_student_id,
    normalize_canonical_standings,
    parse_bool_flag,
    parse_penalty_minutes,
    sanitize_slug,
)
from app.importers.excel_csv import SUMMARY_MARKERS, _extract_rows_from_csv, _extract_rows_from_xlsx
from app.schemas import CanonicalContestPayload, CanonicalStandingItem


class IOIImporter(BaseImporter):
    format_name = "ioi"

    def parse(self, raw_bytes: bytes, filename: str, options: ImportOptions) -> CanonicalContestPayload:
        lower = filename.lower()
        if lower.endswith(".xlsx") or raw_bytes[:2] == b"PK":
            headers, records = _extract_rows_from_xlsx(raw_bytes)
        else:
            headers, records = _extract_rows_from_csv(raw_bytes)

        field_map = {h.strip().lower(): h for h in headers if h and h.strip()}

        def get_val(row: dict[str, Any], *aliases: str) -> Any:
            for alias in aliases:
                key = field_map.get(alias.lower())
                if key is not None and key in row:
                    val = row[key]
                    if val is not None and str(val).strip() != "":
                        return val
            return None

        items: list[CanonicalStandingItem] = []
        for row in records:
            raw_sid = get_val(
                row,
                "student_id",
                "学号",
                "identifier",
                "username",
                "账号",
                "用户名",
                "id",
            )
            sid = clean_student_id(raw_sid)
            raw_name = get_val(row, "name", "display_name", "姓名", "昵称", "选手", "队名")
            name = str(raw_name).strip() if raw_name is not None else None
            if not (sid or name) or (sid or name).lower() in SUMMARY_MARKERS:
                continue

            raw_score = get_val(
                row,
                "score",
                "total_score",
                "points",
                "total",
                "总分",
                "得分",
                "分数",
                "总得分",
                "成绩",
            )
            try:
                score = round(float(raw_score), 4) if raw_score is not None else 0.0
            except (TypeError, ValueError):
                score = 0.0

            raw_solved = get_val(row, "solved", "ac", "full_solved", "过题数", "满分题数", "题数")
            try:
                solved = int(round(float(raw_solved))) if raw_solved is not None else 0
            except (TypeError, ValueError):
                solved = 0

            # Optional tie-breaker time/penalty (if omitted, identical scores tie strictly)
            raw_penalty = get_val(row, "penalty", "total_time", "time", "耗时", "用时", "罚时", "总用时")
            penalty = parse_penalty_minutes(raw_penalty) if raw_penalty is not None else 0

            raw_rank = get_val(row, "rank", "ranking", "standing", "排名", "名次")
            rank_val: int | None = None
            if raw_rank is not None:
                try:
                    rank_val = int(round(float(raw_rank)))
                except (TypeError, ValueError):
                    rank_val = None

            raw_rated = get_val(row, "is_rated", "rated", "计分", "是否计分")
            raw_star = get_val(row, "is_star", "star", "打星", "是否打星")
            if raw_rated is not None:
                is_rated = parse_bool_flag(raw_rated, default=True)
            elif raw_star is not None:
                is_rated = not parse_bool_flag(raw_star, default=False)
            else:
                is_rated = not (name is not None and name.startswith("*"))

            items.append(
                CanonicalStandingItem(
                    student_id=sid or None,
                    name=name,
                    rank=rank_val,
                    solved=solved,
                    penalty=penalty,
                    score=score,
                    is_rated=is_rated,
                )
            )

        if not items:
            raise ValueError(
                f"No valid IOI rows found in '{filename}'. Ensure columns include 'student_id'/'学号' 或 'name'/'姓名' and 'score'/'总分'."
            )

        normalized = normalize_canonical_standings(
            items,
            use_explicit_rank=options.use_explicit_rank,
            scoring_mode="ioi",
        )
        slug = sanitize_slug(options.contest_id or filename.rsplit(".", 1)[0])
        title = options.title or slug
        contest_time = options.contest_time or datetime.now(timezone.utc)

        return CanonicalContestPayload(
            schema_version=1,
            contest_id=slug,
            title=title,
            contest_time=contest_time,
            source="ioi",
            scoring_mode="ioi",
            rank_mode="explicit" if options.use_explicit_rank else "auto",
            weight=options.weight,
            is_rated=options.is_rated,
            season_id=options.season_id,
            standings=normalized,
        )
