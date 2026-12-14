"""Importer for the canonical Contest JSON v1 format."""

from __future__ import annotations

import json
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

        items: list[CanonicalStandingItem] = []
        for idx, row in enumerate(raw_standings, start=1):
            if not isinstance(row, dict):
                raise ValueError(f"Standing row #{idx} must be a JSON object")
            sid = clean_student_id(row.get("student_id") or row.get("identifier") or row.get("username"))
            if not sid:
                raise ValueError(f"Standing row #{idx} is missing 'student_id'")

            raw_rank = row.get("rank")
            raw_award = row.get("award")
            award_str = str(raw_award).strip() if raw_award is not None and str(raw_award).strip() else None
            rank_val = int(raw_rank) if raw_rank is not None else None

            if scoring_mode == "award" and rank_val is None and award_str is not None:
                rank_val, award_str = resolve_award_tier(award_str)

            raw_score = row.get("score")
            score_val = float(raw_score) if raw_score is not None else None

            items.append(
                CanonicalStandingItem(
                    student_id=sid,
                    name=row.get("name"),
                    rank=rank_val,
                    solved=int(row.get("solved", 0)),
                    penalty=int(row.get("penalty", 0)),
                    score=score_val,
                    award=award_str,
                    is_rated=bool(row.get("is_rated", True)),
                )
            )

        normalized = normalize_canonical_standings(
            items,
            use_explicit_rank=options.use_explicit_rank or scoring_mode == "award",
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
            weight=float(options.weight if options.weight != 1.0 else data.get("weight", 1.0)),
            is_rated=bool(data.get("is_rated", options.is_rated)),
            season_id=options.season_id if options.season_id is not None else data.get("season_id"),
            standings=normalized,
        )
