"""Award-tier contest standings importer (Excel .xlsx / CSV .csv ranked by competition awards).

Maps award labels (金/银/铜/铁, 特等/一二三等, 国一/国二/国三/省一/省二/省三/未获奖, Gold/Silver/Bronze)
into strict ordered tie groups so EbTech/Elo-MMR computes fair, incentive-compatible rating updates
even when exact individual ranks/penalties are unavailable.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from app.importers.base import (
    BaseImporter,
    ImportOptions,
    clean_student_id,
    normalize_canonical_standings,
    parse_bool_flag,
    sanitize_slug,
)
from app.importers.excel_csv import SUMMARY_MARKERS, _extract_rows_from_csv, _extract_rows_from_xlsx
from app.schemas import CanonicalContestPayload, CanonicalStandingItem

# Ordered award priority (lower number = higher award tier).
# Supports both national+provincial ladders (蓝桥杯/天梯赛/睿抗) and gold/silver/bronze or 1st/2nd/3rd ladders.
AWARD_RULES: list[tuple[int, str, tuple[str, ...]]] = [
    (10, "国一", ("国一", "全国一等奖", "国家级一等奖", "国家一等奖", "national first", "national 1st")),
    (20, "国二", ("国二", "全国二等奖", "国家级二等奖", "国家二等奖", "national second", "national 2nd")),
    (30, "国三", ("国三", "全国三等奖", "国家级三等奖", "国家三等奖", "national third", "national 3rd")),
    (40, "省一", ("省一", "省级一等奖", "省赛一等奖", "市一", "市级一等奖", "市赛一等奖", "上海市一等奖", "provincial first", "provincial 1st")),
    (50, "省二", ("省二", "省级二等奖", "省赛二等奖", "市二", "市级二等奖", "市赛二等奖", "上海市二等奖", "provincial second", "provincial 2nd")),
    (60, "省三", ("省三", "省级三等奖", "省赛三等奖", "市三", "市级三等奖", "市赛三等奖", "上海市三等奖", "provincial third", "provincial 3rd")),
    (61, "校一", ("校一", "校级一等奖", "校赛一等奖")),
    (62, "校二", ("校二", "校级二等奖", "校赛二等奖")),
    (63, "校三", ("校三", "校级三等奖", "校赛三等奖")),
    (5, "特等奖", ("特等奖", "特等", "冠军", "grand prize", "champion", "special prize")),
    (12, "金奖", ("金奖", "金牌", "gold", "gold medal", "au")),
    (12, "一等奖", ("一等奖", "一等", "第一名", "first prize", "first", "1st", "1")),
    (22, "银奖", ("银奖", "银牌", "silver", "silver medal", "ag")),
    (22, "二等奖", ("二等奖", "二等", "亚军", "second prize", "second", "2nd", "2")),
    (32, "铜奖", ("铜奖", "铜牌", "bronze", "bronze medal", "cu")),
    (32, "三等奖", ("三等奖", "三等", "季军", "third prize", "third", "3rd", "3")),
    (70, "优胜奖", ("优胜奖", "优秀奖", "鼓励奖", "成功参赛奖", "优胜", "honorable", "honorable mention", "merit", "4")),
    (80, "铁牌/未获奖", ("铁牌", "打铁", "未获奖", "无奖", "无", "参与奖", "iron", "none", "no award", "fe", "5")),
]


def resolve_award_tier(raw_award: str) -> tuple[int, str]:
    """Return (priority_rank_key, display_label) for an award string."""
    cleaned = raw_award.strip()
    norm = cleaned.lower()
    if not norm:
        return (80, "未获奖")

    # 1. Exact alias match
    for priority, canonical_label, aliases in AWARD_RULES:
        if norm in aliases:
            # Keep user's original Chinese wording if it's concise (e.g. "金牌" / "国一" / "省二")
            return (priority, cleaned if len(cleaned) <= 12 else canonical_label)

    # 2. Substring match (ordered carefully: national/provincial before generic 1st/2nd/3rd)
    for priority, canonical_label, aliases in AWARD_RULES:
        for alias in aliases:
            if len(alias) >= 2 and alias in norm:
                return (priority, cleaned if len(cleaned) <= 12 else canonical_label)

    raise ValueError(
        f"无法识别奖项名称 '{cleaned}'。支持：特等奖 / 金奖(一等奖) / 银奖(二等奖) / 铜奖(三等奖) / "
        "国一~国三 / 省一~省三 / 优胜奖 / 铁牌(未获奖)，或在表格中提供数字档位列 rank。"
    )


class AwardImporter(BaseImporter):
    format_name = "award"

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

            raw_award = get_val(row, "award", "prize", "medal", "tier", "奖项", "获奖", "奖牌", "等级", "档位")
            raw_rank = get_val(row, "rank", "ranking", "tier_rank", "排名", "名次", "档次")

            tier_rank: int
            award_label: str
            if raw_award is not None:
                if raw_rank is not None:
                    try:
                        tier_rank = int(round(float(raw_rank)))
                        award_label = str(raw_award).strip()
                    except (TypeError, ValueError):
                        tier_rank, award_label = resolve_award_tier(str(raw_award))
                else:
                    tier_rank, award_label = resolve_award_tier(str(raw_award))
            elif raw_rank is not None:
                tier_rank = int(round(float(raw_rank)))
                award_label = f"第 {tier_rank} 档"
            else:
                tier_rank, award_label = (80, "未获奖")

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
                    rank=tier_rank,
                    solved=0,
                    penalty=0,
                    award=award_label,
                    is_rated=is_rated,
                )
            )

        if not items:
            raise ValueError(
                f"No valid award rows found in '{filename}'. Ensure columns include 'student_id'/'学号' 或 'name'/'姓名' and 'award'/'奖项'."
            )

        normalized = normalize_canonical_standings(
            items,
            use_explicit_rank=True,
            scoring_mode="award",
        )
        slug = sanitize_slug(options.contest_id or filename.rsplit(".", 1)[0])
        title = options.title or slug
        contest_time = options.contest_time or datetime.now(timezone.utc)

        return CanonicalContestPayload(
            schema_version=1,
            contest_id=slug,
            title=title,
            contest_time=contest_time,
            source="award",
            scoring_mode="award",
            rank_mode="explicit",
            weight=options.weight,
            is_rated=options.is_rated,
            season_id=options.season_id,
            standings=normalized,
        )
