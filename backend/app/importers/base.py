"""Base importer interface, plugin registry, and canonical standings normalizer."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime, timezone
import re
from typing import Any

from app.schemas import CanonicalContestPayload, CanonicalStandingItem


@dataclass
class ImportOptions:
    contest_id: str | None = None
    title: str | None = None
    contest_time: datetime | None = None
    weight: float = 1.0
    is_rated: bool = True
    season_id: int | None = None
    use_explicit_rank: bool = False
    exclude_zero_submissions: bool = True
    exclude_groups: set[str] = field(default_factory=set)
    teams_bytes: bytes | None = None
    groups_bytes: bytes | None = None


def parse_bool_flag(raw: Any, default: bool = True) -> bool:
    if raw is None:
        return default
    if isinstance(raw, bool):
        return raw
    s = str(raw).strip().lower()
    if s in {"1", "true", "yes", "y", "是", "正式", "计分"}:
        return True
    if s in {"0", "false", "no", "n", "否", "打星", "不计分"}:
        return False
    return default


def parse_penalty_minutes(raw: Any) -> int:
    """Parse integer minutes or HH:MM:SS / HH:MM string into integer minutes."""
    if raw is None or str(raw).strip() == "":
        return 0
    if isinstance(raw, (int, float)):
        val = int(round(raw))
        return val // 60 if val > 100000 else max(0, val)
    s = str(raw).strip()
    if ":" in s:
        parts = s.split(":")
        try:
            nums = [int(float(p)) for p in parts]
            if len(nums) == 3:
                return max(0, nums[0] * 60 + nums[1])
            if len(nums) == 2:
                return max(0, nums[0] * 60 + nums[1])
        except ValueError:
            return 0
    try:
        val = int(round(float(s)))
        return val // 60 if val > 100000 else max(0, val)
    except ValueError:
        return 0


def clean_student_id(raw: Any) -> str:
    """Normalize student ID cell values (guards against Excel float 20260101.0)."""
    if raw is None:
        return ""
    if isinstance(raw, int):
        return str(raw)
    if isinstance(raw, float):
        if raw.is_integer():
            return str(int(raw))
        return str(raw).strip()
    s = str(raw).strip()
    if re.fullmatch(r"\d+\.0+", s):
        return s.split(".", 1)[0]
    return s


def sanitize_slug(raw: str) -> str:
    slug = re.sub(r"[^A-Za-z0-9_-]+", "-", raw.strip()).strip("-")
    return slug or f"contest-{int(datetime.now(timezone.utc).timestamp())}"


def normalize_canonical_standings(
    items: list[CanonicalStandingItem],
    use_explicit_rank: bool = False,
    scoring_mode: str = "icpc",
) -> list[CanonicalStandingItem]:
    """Validate unique student_id and normalize competition tie ranks (1, 2, 2, 4).

    Supports three scoring modes:
    - icpc:  sort by (solved DESC, penalty ASC)
    - ioi:   sort by (score DESC, penalty ASC)
    - award: preserve explicit award-tier rank (or fallback to award tier mapping)
    """
    seen: set[str] = set()
    cleaned: list[CanonicalStandingItem] = []

    keys = [item.row_key for item in items if item.row_key]
    reserved = set(keys)
    if len(reserved) != len(keys):
        raise ValueError("Duplicate row_key in standings")

    for idx, item in enumerate(items, start=1):
        sid = clean_student_id(item.student_id) or None
        if not sid and not (item.name or "").strip():
            raise ValueError("Missing student_id and name in standings")
        if sid:
            if sid in seen:
                raise ValueError(f"Duplicate student_id '{sid}' in standings")
            seen.add(sid)
        key = item.row_key
        if not key:
            base = f"sid:{sid}" if sid else f"row:{idx}"
            key = base
            suffix = 1
            while key in reserved:
                key = f"{base}:{suffix}"
                suffix += 1
            reserved.add(key)
        cleaned.append(
            CanonicalStandingItem(
                row_key=key,
                student_id=sid,
                name=item.name.strip() if item.name else None,
                rank=item.rank,
                solved=max(0, int(item.solved)),
                penalty=max(0, int(item.penalty)),
                score=float(item.score) if item.score is not None else None,
                award=item.award.strip() if item.award else None,
                is_rated=bool(item.is_rated),
            )
        )

    def identity(item: CanonicalStandingItem) -> tuple[str, str, str]:
        return item.student_id or "", item.name or "", item.row_key or ""

    if (use_explicit_rank or scoring_mode == "award") and all(
        item.rank is not None for item in cleaned if item.is_rated
    ):
        rated = [x for x in cleaned if x.is_rated]
        unrated = [x for x in cleaned if not x.is_rated]
        rated.sort(key=lambda x: (x.rank or 10**9, -(x.score or 0.0), -x.solved, x.penalty, identity(x)))
        # Normalize competition tie ranks (1, 1, 3, 3, 3, 6...) from relative order of explicit ranks
        prev_r: int | None = None
        curr_rank = 0
        norm_rated: list[CanonicalStandingItem] = []
        for idx, item in enumerate(rated, start=1):
            if item.rank != prev_r:
                curr_rank = idx
                prev_r = item.rank
            norm_rated.append(item.model_copy(update={"rank": curr_rank}))

        unrated.sort(key=lambda x: (x.rank or 10**9, identity(x)))
        next_rank = len(norm_rated) + 1
        norm_unrated = [
            item.model_copy(update={"rank": item.rank if item.rank is not None else next_rank + i})
            for i, item in enumerate(unrated)
        ]
        return norm_rated + norm_unrated

    rated = [x for x in cleaned if x.is_rated]
    unrated = [x for x in cleaned if not x.is_rated]

    if scoring_mode == "ioi":
        rated.sort(
            key=lambda x: (
                -(x.score if x.score is not None else float(x.solved)),
                x.penalty,
                identity(x),
            )
        )
        prev_key_ioi: tuple[float, int] | None = None
        curr_rank = 0
        normalized_rated: list[CanonicalStandingItem] = []
        for idx, item in enumerate(rated, start=1):
            sc = item.score if item.score is not None else float(item.solved)
            key_ioi = (round(sc, 6), item.penalty)
            if key_ioi != prev_key_ioi:
                curr_rank = idx
                prev_key_ioi = key_ioi
            normalized_rated.append(item.model_copy(update={"rank": curr_rank, "score": sc}))

        unrated.sort(
            key=lambda x: (
                -(x.score if x.score is not None else float(x.solved)),
                x.penalty,
                identity(x),
            )
        )
        next_rank = len(normalized_rated) + 1
        normalized_unrated = [
            item.model_copy(
                update={
                    "rank": item.rank if item.rank is not None else next_rank + i,
                    "score": item.score if item.score is not None else float(item.solved),
                }
            )
            for i, item in enumerate(unrated)
        ]
        return normalized_rated + normalized_unrated

    # Default ICPC mode: (solved DESC, penalty ASC)
    rated.sort(key=lambda x: (-x.solved, x.penalty, identity(x)))
    prev_key: tuple[int, int] | None = None
    curr_rank = 0
    normalized_rated = []
    for idx, item in enumerate(rated, start=1):
        key = (item.solved, item.penalty)
        if key != prev_key:
            curr_rank = idx
            prev_key = key
        normalized_rated.append(item.model_copy(update={"rank": curr_rank}))

    unrated.sort(key=lambda x: (-x.solved, x.penalty, identity(x)))
    next_rank = len(normalized_rated) + 1
    normalized_unrated = [
        item.model_copy(update={"rank": item.rank if item.rank is not None else next_rank + i})
        for i, item in enumerate(unrated)
    ]

    return normalized_rated + normalized_unrated


class BaseImporter(ABC):
    """Base contract for converting a raw standings export into CanonicalContestPayload."""

    format_name: str = "base"

    @abstractmethod
    def parse(self, raw_bytes: bytes, filename: str, options: ImportOptions) -> CanonicalContestPayload:
        """Convert raw file bytes into a validated CanonicalContestPayload."""


_IMPORTERS: dict[str, type[BaseImporter]] = {}


def register_importer(name: str, cls: type[BaseImporter]) -> None:
    _IMPORTERS[name.lower()] = cls


def get_importer(name: str) -> BaseImporter:
    key = name.lower()
    if key not in _IMPORTERS:
        raise ValueError(f"Unsupported import format '{name}'. Supported: {sorted(_IMPORTERS)}")
    return _IMPORTERS[key]()


def list_importers() -> list[str]:
    return sorted(_IMPORTERS.keys())
