"""Importer for the canonical Contest JSON v1 format."""

from __future__ import annotations

import json
import math
from typing import Any

from app.importers.award import resolve_award_tier
from app.importers.base import (
    BaseImporter,
    ImportOptions,
    clean_student_id,
    normalize_canonical_standings,
    sanitize_slug,
)
from app.schemas import CanonicalContestPayload, CanonicalStandingItem


def _parse_bool(value: Any, field: str) -> bool:
    token = str(value).strip().lower()
    if token in {"true", "1", "yes", "on"}:
        return True
    if token in {"false", "0", "no", "off", ""}:
        return False
    raise ValueError(f"{field} 不是有效的布尔值")


def _number(value: Any, field: str, idx: int) -> int | float:
    try:
        if isinstance(value, bool):
            raise ValueError
        if field == "score":
            score = float(value)
            if math.isfinite(score) and score >= 0:
                return score
        else:
            number = int(value)
            if number >= (1 if field == "rank" else 0) and (not isinstance(value, float) or value == number):
                return number
    except (TypeError, ValueError, OverflowError):
        pass
    raise ValueError(f"第 {idx} 行 {field} 数值无效")


class CanonicalJSONImporter(BaseImporter):
    format_name = "canonical_json"

    def parse(self, raw_bytes: bytes, filename: str, options: ImportOptions) -> CanonicalContestPayload:
        try:
            data: dict[str, Any] = json.loads(raw_bytes.decode("utf-8-sig"))
        except Exception as exc:
            raise ValueError(f"Invalid JSON file '{filename}': {exc}") from exc

        if not isinstance(data, dict):
            raise ValueError("Canonical contest JSON root must be an object")

        raw_standings = data.get("standings")
        if not isinstance(raw_standings, list) or not raw_standings:
            raise ValueError("Canonical contest JSON must contain a non-empty 'standings' array")

        scoring_mode = str(data.get("scoring_mode") or "icpc").strip().lower()
        if scoring_mode not in ("icpc", "ioi", "award"):
            raise ValueError(f"Unsupported scoring_mode '{scoring_mode}'. Expected icpc, ioi, or award.")

        rank_mode = data.get("rank_mode", "auto")
        if rank_mode not in ("auto", "explicit"):
            raise ValueError("rank_mode 必须是 auto 或 explicit")
        explicit = options.use_explicit_rank or rank_mode == "explicit" or scoring_mode == "award"

        items: list[CanonicalStandingItem] = []
        for idx, row in enumerate(raw_standings, start=1):
            if not isinstance(row, dict):
                raise ValueError(f"Standing row #{idx} must be a JSON object")
            sid = clean_student_id(row.get("student_id") or row.get("identifier") or row.get("username"))

            raw_award = row.get("award")
            award_str = str(raw_award).strip() if raw_award is not None and str(raw_award).strip() else None
            rank_val = _number(row["rank"], "rank", idx) if "rank" in row else None

            if scoring_mode == "award" and rank_val is None and award_str is not None:
                rank_val, award_str = resolve_award_tier(award_str)

            score_val = _number(row["score"], "score", idx) if "score" in row else None

            items.append(
                CanonicalStandingItem(
                    row_key=row.get("row_key"),
                    student_id=sid or None,
                    name=row.get("name"),
                    rank=rank_val,
                    solved=_number(row.get("solved", 0), "solved", idx),
                    penalty=_number(row.get("penalty", 0), "penalty", idx),
                    score=score_val,
                    award=award_str,
                    is_rated=_parse_bool(row.get("is_rated", True), f"第 {idx} 行 is_rated"),
                )
            )

        normalized = normalize_canonical_standings(
            items,
            use_explicit_rank=explicit,
            scoring_mode=scoring_mode,
        )

        contest_id = sanitize_slug(options.contest_id or str(data.get("contest_id") or filename.rsplit(".", 1)[0]))
        title = options.title or str(data.get("title") or contest_id)
        contest_time = options.contest_time or data.get("contest_time")
        if contest_time is None:
            raise ValueError("Missing 'contest_time' in canonical JSON or import options")

        return CanonicalContestPayload(
            schema_version=int(data.get("schema_version", 1)),
            contest_id=contest_id,
            title=title,
            contest_time=contest_time,
            source=str(data.get("source") or "canonical_json"),
            scoring_mode=scoring_mode,
            rank_mode="explicit" if explicit else "auto",
            weight=float(options.weight if options.weight != 1.0 else data.get("weight", 1.0)),
            is_rated=_parse_bool(data.get("is_rated", options.is_rated), "is_rated"),
            season_id=options.season_id if options.season_id is not None else data.get("season_id"),
            standings=normalized,
            row_bindings=data.get("row_bindings", {}),
        )
