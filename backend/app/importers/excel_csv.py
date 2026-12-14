"""Excel (.xlsx) and CSV (.csv) contest standings importer with bilingual header support."""

from __future__ import annotations

import csv
from datetime import datetime, timezone
import io
from typing import Any

from openpyxl import load_workbook

from app.importers.base import (
    BaseImporter,
    ImportOptions,
    clean_student_id,
    normalize_canonical_standings,
    parse_bool_flag,
    parse_penalty_minutes,
    sanitize_slug,
)
from app.schemas import CanonicalContestPayload, CanonicalStandingItem

SUMMARY_MARKERS = {"合计", "总计", "平均", "total", "average", "summary"}


def _decode_csv_bytes(raw_bytes: bytes) -> str:
    for encoding in ("utf-8-sig", "utf-8", "gb18030", "gbk"):
        try:
            return raw_bytes.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("utf-8", errors="replace")


def _extract_rows_from_xlsx(raw_bytes: bytes) -> tuple[list[str], list[dict[str, Any]]]:
    wb = load_workbook(io.BytesIO(raw_bytes), read_only=True, data_only=True)
    ws = wb.active
    if ws is None:
        raise ValueError("Excel workbook has no active worksheet")

    rows_iter = ws.iter_rows(values_only=True)
    header_row = None
    for row in rows_iter:
        if any(cell is not None and str(cell).strip() != "" for cell in row):
            header_row = [str(cell).strip() if cell is not None else "" for cell in row]
            break

    if not header_row:
        raise ValueError("Excel worksheet is empty")

    records: list[dict[str, Any]] = []
    for row in rows_iter:
        if not any(cell is not None and str(cell).strip() != "" for cell in row):
            continue
        rec: dict[str, Any] = {}
        for idx, h in enumerate(header_row):
            if h:
                rec[h] = row[idx] if idx < len(row) else None
        records.append(rec)

    wb.close()
    return header_row, records


def _extract_rows_from_csv(raw_bytes: bytes) -> tuple[list[str], list[dict[str, Any]]]:
    text = _decode_csv_bytes(raw_bytes)
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise ValueError("CSV file has no header row")
    headers = [h.strip() for h in reader.fieldnames if h]
    records = [row for row in reader if any(v is not None and str(v).strip() != "" for v in row.values())]
    return headers, records


class ExcelCSVImporter(BaseImporter):
    format_name = "excel"

    def parse(self, raw_bytes: bytes, filename: str, options: ImportOptions) -> CanonicalContestPayload:
        lower = filename.lower()
        if lower.endswith(".xlsx") or raw_bytes[:2] == b"PK":
            headers, records = _extract_rows_from_xlsx(raw_bytes)
            source = "excel"
        else:
            headers, records = _extract_rows_from_csv(raw_bytes)
            source = "csv"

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
            raw_name = get_val(row, "name", "display_name", "姓名", "昵称", "选手", "队名", "队伍")
            name = str(raw_name).strip() if raw_name is not None else None
            if not (sid or name) or (sid or name).lower() in SUMMARY_MARKERS:
                continue

            raw_solved = get_val(row, "solved", "ac", "num_solved", "score", "过题数", "解题数", "题数", "通过数", "得分")
            try:
                solved = int(round(float(raw_solved))) if raw_solved is not None else 0
            except (TypeError, ValueError):
                solved = 0

            raw_penalty = get_val(row, "penalty", "total_time", "time", "罚时", "总罚时", "总用时", "耗时")
            penalty = parse_penalty_minutes(raw_penalty)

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
                    is_rated=is_rated,
                )
            )

        if not items:
            raise ValueError(
                f"No valid rows found in '{filename}'. Ensure the sheet contains 'student_id'/'学号' 或 'name'/'姓名'."
            )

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
            source=source,
            rank_mode="explicit" if options.use_explicit_rank else "auto",
            weight=options.weight,
            is_rated=options.is_rated,
            season_id=options.season_id,
            standings=normalized,
        )
