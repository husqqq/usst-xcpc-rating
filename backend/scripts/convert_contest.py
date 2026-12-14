#!/usr/bin/env python3
"""Standalone CLI to convert DOMjudge or Excel/CSV exports into Canonical Contest JSON v1.

Examples:
  python backend/scripts/convert_contest.py domjudge \
    --scoreboard scoreboard.json --teams teams.json \
    --contest-id 2026-10-18-r1 --title "2026级新生训练赛 #1" \
    --time "2026-10-18T14:00:00+08:00" -o r1.contest.json

  python backend/scripts/convert_contest.py excel \
    --input standings.xlsx \
    --contest-id 2026-10-18-r1 --title "2026级新生训练赛 #1" \
    --time "2026-10-18T14:00:00+08:00" -o r1.contest.json
"""

from __future__ import annotations

import argparse
from datetime import datetime
import json
from pathlib import Path
import sys

# Ensure backend/ is on sys.path when invoked from repo root
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.importers import ImportOptions, get_importer  # noqa: E402


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Convert DOMjudge or Excel/CSV standings into USST XCPC Canonical Contest JSON v1."
    )
    sub = parser.add_subparsers(dest="format", required=True)

    # DOMjudge subcommand
    dj = sub.add_parser("domjudge", help="Convert DOMjudge scoreboard.json / results.tsv")
    dj.add_argument("--scoreboard", "-i", required=True, help="Path to scoreboard.json or results.tsv")
    dj.add_argument("--teams", "-t", default=None, help="Optional path to teams.json or teams.tsv")
    dj.add_argument("--groups", "-g", default=None, help="Optional path to groups.json")
    dj.add_argument("--contest-id", required=True, help="Unique contest slug (e.g. 2026-10-18-r1)")
    dj.add_argument("--title", required=True, help="Contest display title")
    dj.add_argument("--time", required=True, help="ISO-8601 contest datetime (e.g. 2026-10-18T14:00:00+08:00)")
    dj.add_argument("--weight", type=float, default=1.0, help="Contest weight (default: 1.0)")
    dj.add_argument("--exclude-zero-submissions", action="store_true", default=True)
    dj.add_argument("--include-zero-submissions", action="store_true", default=False)
    dj.add_argument("--exclude-groups", default="", help="Comma-separated DOMjudge group IDs to mark unrated")
    dj.add_argument("--use-explicit-rank", action="store_true", default=False)
    dj.add_argument("--output", "-o", required=True, help="Output .contest.json path")

    # Excel / CSV subcommand (ICPC)
    ex = sub.add_parser("excel", help="Convert ICPC Excel (.xlsx) or CSV (.csv)")
    ex.add_argument("--input", "-i", required=True, help="Path to .xlsx or .csv file")
    ex.add_argument("--contest-id", required=True, help="Unique contest slug (e.g. 2026-10-18-r1)")
    ex.add_argument("--title", required=True, help="Contest display title")
    ex.add_argument("--time", required=True, help="ISO-8601 contest datetime (e.g. 2026-10-18T14:00:00+08:00)")
    ex.add_argument("--weight", type=float, default=1.0, help="Contest weight (default: 1.0)")
    ex.add_argument("--use-explicit-rank", action="store_true", default=False)
    ex.add_argument("--output", "-o", required=True, help="Output .contest.json path")

    # IOI subcommand
    ioi_p = sub.add_parser("ioi", help="Convert IOI score-based Excel (.xlsx) or CSV (.csv)")
    ioi_p.add_argument("--input", "-i", required=True, help="Path to .xlsx or .csv file")
    ioi_p.add_argument("--contest-id", required=True, help="Unique contest slug")
    ioi_p.add_argument("--title", required=True, help="Contest display title")
    ioi_p.add_argument("--time", required=True, help="ISO-8601 contest datetime")
    ioi_p.add_argument("--weight", type=float, default=1.0, help="Contest weight (default: 1.0)")
    ioi_p.add_argument("--use-explicit-rank", action="store_true", default=False)
    ioi_p.add_argument("--output", "-o", required=True, help="Output .contest.json path")

    # Award subcommand
    aw_p = sub.add_parser("award", help="Convert Award-tier Excel (.xlsx) or CSV (.csv)")
    aw_p.add_argument("--input", "-i", required=True, help="Path to .xlsx or .csv file")
    aw_p.add_argument("--contest-id", required=True, help="Unique contest slug")
    aw_p.add_argument("--title", required=True, help="Contest display title")
    aw_p.add_argument("--time", required=True, help="ISO-8601 contest datetime")
    aw_p.add_argument("--weight", type=float, default=0.8, help="Contest weight (default: 0.8 for award tiers)")
    aw_p.add_argument("--output", "-o", required=True, help="Output .contest.json path")

    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    contest_time = datetime.fromisoformat(args.time)

    if args.format == "domjudge":
        src_path = Path(args.scoreboard)
        teams_bytes = Path(args.teams).read_bytes() if args.teams else None
        groups_bytes = Path(args.groups).read_bytes() if args.groups else None
        exclude_groups = {g.strip() for g in args.exclude_groups.split(",") if g.strip()}
        options = ImportOptions(
            contest_id=args.contest_id,
            title=args.title,
            contest_time=contest_time,
            weight=args.weight,
            use_explicit_rank=args.use_explicit_rank,
            exclude_zero_submissions=not args.include_zero_submissions,
            exclude_groups=exclude_groups,
            teams_bytes=teams_bytes,
            groups_bytes=groups_bytes,
        )
        importer = get_importer("domjudge")
    else:
        src_path = Path(args.input)
        options = ImportOptions(
            contest_id=args.contest_id,
            title=args.title,
            contest_time=contest_time,
            weight=args.weight,
            use_explicit_rank=getattr(args, "use_explicit_rank", False),
        )
        importer = get_importer(args.format)

    payload = importer.parse(src_path.read_bytes(), src_path.name, options)
    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(
        json.dumps(payload.model_dump(mode="json"), indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(f"[OK] Wrote {len(payload.standings)} standings rows -> {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
