"""Pydantic DTO schemas for API requests and responses."""

from __future__ import annotations

from datetime import datetime
import re
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator


# --- Auth ---
class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=64, description="学号或 admin")
    password: str = Field(..., min_length=1, max_length=128)


class ChangePasswordRequest(BaseModel):
    old_password: str = Field(..., min_length=1)
    new_password: str = Field(..., min_length=6, max_length=128)


class UserSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    student_id: str | None
    display_name: str
    grade: str | None
    role: str
    is_active: bool
    cf_handle: str | None
    atcoder_handle: str | None
    cf_handles: list[str] = Field(default_factory=list)
    atcoder_handles: list[str] = Field(default_factory=list)
    created_at: datetime


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserSummary


# --- Seasons ---
class SeasonOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    is_current: bool
    initial_rating: int
    algorithm: str
    algorithm_config: dict[str, Any]
    replay_status: str = "idle"
    replay_error: str | None = None
    replay_updated_at: datetime | None = None
    created_at: datetime
    contests_count: int = 0


class SeasonReplayStatusOut(BaseModel):
    season_id: int
    status: str  # idle | queued | running | failed
    last_recalculated_records: int | None = None
    last_error: str | None = None
    updated_at: datetime | None = None


class SeasonCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=128)
    initial_rating: int = Field(default=1400, ge=0, le=4000)
    algorithm: str = Field(default="elo_mmr")
    algorithm_config: dict[str, Any] = Field(default_factory=dict)
    set_as_current: bool = True


# --- External Platform Ratings ---
MAX_EXTERNAL_HANDLES_PER_PLATFORM = 5


class ExternalRatingOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int | None = None
    platform: str
    handle: str
    is_primary: bool = True
    current_rating: int | None
    max_rating: int | None
    rank_title: str | None
    history_json: list[dict[str, Any]] | None = None
    stats_json: dict[str, Any] | None = None
    sync_status: str
    last_error: str | None
    synced_at: datetime | None


class HeatmapCellOut(BaseModel):
    date: str  # YYYY-MM-DD (Asia/Shanghai)
    ac: int
    submissions: int
    max_diff: int | None = None


class TagStatOut(BaseModel):
    tag: str
    count: int


class DifficultyStatOut(BaseModel):
    bucket: int  # e.g. 800, 1000, 1200, ...
    label: str
    count: int


class TrainingSummaryOut(BaseModel):
    total_solved: int = 0
    cf_solved: int = 0
    atcoder_solved: int = 0
    solved_7d: int = 0
    solved_30d: int = 0
    total_submissions: int = 0
    ac_submissions: int = 0
    active_days_365: int = 0
    current_streak: int = 0
    max_streak: int = 0
    heatmap: list[HeatmapCellOut] = Field(default_factory=list)
    tags: list[TagStatOut] = Field(default_factory=list)
    difficulties: list[DifficultyStatOut] = Field(default_factory=list)


class BindHandlesRequest(BaseModel):
    cf_handle: str | None = Field(default=None, max_length=64)
    atcoder_handle: str | None = Field(default=None, max_length=64)
    cf_handles: list[str] | None = None
    atcoder_handles: list[str] | None = None
    verify_online: bool = True

    @field_validator("cf_handle", "atcoder_handle", mode="before")
    @classmethod
    def strip_empty(cls, v: Any) -> str | None:
        if v is None:
            return None
        s = str(v).strip()
        return s if s else None

    @field_validator("cf_handles", "atcoder_handles", mode="before")
    @classmethod
    def normalize_handle_list(cls, v: Any) -> list[str] | None:
        if v is None:
            return None
        if not isinstance(v, list):
            raise ValueError("账号列表格式错误")
        cleaned: list[str] = []
        seen: set[str] = set()
        for item in v:
            s = str(item or "").strip()
            if not s:
                continue
            if len(s) > 64:
                raise ValueError(f"账号名 '{s[:20]}...' 超过 64 字符限制")
            key = s.lower()
            if key in seen:
                continue
            seen.add(key)
            cleaned.append(s)
        if len(cleaned) > MAX_EXTERNAL_HANDLES_PER_PLATFORM:
            raise ValueError(f"单个平台最多关联 {MAX_EXTERNAL_HANDLES_PER_PLATFORM} 个账号")
        return cleaned

    def resolved_cf_handles(self) -> list[str]:
        if self.cf_handles is not None:
            return self.cf_handles
        return [self.cf_handle] if self.cf_handle else []

    def resolved_atcoder_handles(self) -> list[str]:
        if self.atcoder_handles is not None:
            return self.atcoder_handles
        return [self.atcoder_handle] if self.atcoder_handle else []


# --- Public Leaderboard & Profile ---
class LeaderboardRow(BaseModel):
    rank: int
    overall_rank: int | None = None
    student_id: str
    display_name: str
    grade: str | None
    current_rating: int
    max_rating: int
    contests_count: int
    last_delta: int | None = None
    cf_handle: str | None = None
    cf_handles: list[str] = Field(default_factory=list)
    cf_rating: int | None = None
    cf_max_rating: int | None = None
    cf_rank_title: str | None = None
    atcoder_handle: str | None = None
    atcoder_handles: list[str] = Field(default_factory=list)
    atcoder_rating: int | None = None
    atcoder_max_rating: int | None = None
    atcoder_rank_title: str | None = None


class LeaderboardResponse(BaseModel):
    season: SeasonOut
    rows: list[LeaderboardRow]
    available_grades: list[str] = Field(default_factory=list)
    grade_counts: dict[str, int] = Field(default_factory=dict)
    total_count: int = 0


class ContestSummary(BaseModel):
    id: int
    season_id: int
    slug: str
    title: str
    contest_time: datetime
    source_type: str
    scoring_mode: str = "icpc"
    weight: float
    is_rated: bool
    participants_count: int = 0


class ContestStandingRow(BaseModel):
    rank: int
    student_id: str
    display_name: str
    grade: str | None
    is_active: bool
    solved: int
    penalty: int
    score: float | None = None
    award: str | None = None
    is_rated: bool
    old_rating: int | None = None
    new_rating: int | None = None
    delta: int | None = None
    perf_rating: int | None = None


class ContestDetailResponse(BaseModel):
    contest: ContestSummary
    standings: list[ContestStandingRow]


class ProfileRatingPoint(BaseModel):
    contest_id: int
    contest_slug: str
    contest_title: str
    contest_time: datetime
    rank: int
    old_rating: int
    new_rating: int
    delta: int
    perf_rating: int
    sig_after: float


class UserProfileResponse(BaseModel):
    user: UserSummary
    season: SeasonOut
    current_rating: int
    max_rating: int
    contests_count: int
    history: list[ProfileRatingPoint]
    external_ratings: list[ExternalRatingOut]
    training_summary: TrainingSummaryOut


# --- Admin User Management ---
def valid_student_id(value: str) -> bool:
    return re.fullmatch(r"[0-9]{10}", value) is not None


class AdminMemberOut(UserSummary):
    student_id: str
    participation_count: int = Field(description="所有赛季的参赛场次，含打星和不计分比赛")


class AdminCreateUserRequest(BaseModel):
    student_id: str = Field(description="10 位数字学号，保留前导零")
    display_name: str = Field(max_length=128)
    grade: str | None = Field(default=None, max_length=32)
    password: str | None = Field(default=None, min_length=6, max_length=128)
    is_active: bool = True

    @field_validator("student_id", "display_name")
    @classmethod
    def trim_identity(cls, value: str) -> str:
        return value.strip()

    def creation_error(self) -> str | None:
        # Check per row so one malformed ID does not reject an entire batch.
        if not valid_student_id(self.student_id):
            return "学号必须为 10 位数字"
        if not self.display_name:
            return "姓名不能为空"
        return None


class AdminCreatedUserOut(BaseModel):
    user: UserSummary
    initial_password: str


class AdminBatchCreateUsersRequest(BaseModel):
    users: list[AdminCreateUserRequest] = Field(..., min_length=1, max_length=500)


class AdminSkippedUser(BaseModel):
    row: int
    student_id: str
    reason: str


class AdminBatchCreateUsersResponse(BaseModel):
    created: list[AdminCreatedUserOut]
    skipped: list[AdminSkippedUser]


class AdminUpdateUserRequest(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=128)
    grade: str | None = Field(default=None, max_length=32)
    is_active: bool | None = None
    cf_handle: str | None = None
    atcoder_handle: str | None = None
    clear_cf_handle: bool = False
    clear_atcoder_handle: bool = False


class AdminResetPasswordRequest(BaseModel):
    new_password: str | None = Field(default=None, min_length=6, max_length=128)


class AdminResetPasswordResponse(BaseModel):
    student_id: str
    new_password: str


# --- Admin Contest Import & Management ---
class CanonicalStandingItem(BaseModel):
    student_id: str = Field(..., min_length=1, max_length=64)
    name: str | None = None
    rank: int | None = Field(default=None, ge=1)
    solved: int = Field(default=0, ge=0)
    penalty: int = Field(default=0, ge=0)
    score: float | None = Field(default=None, ge=0)
    award: str | None = Field(default=None, max_length=64)
    is_rated: bool = True


class CanonicalContestPayload(BaseModel):
    schema_version: int = Field(default=1)
    contest_id: str = Field(..., min_length=1, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    title: str = Field(..., min_length=1, max_length=256)
    contest_time: datetime
    source: str = Field(default="canonical_json", max_length=32)
    scoring_mode: str = Field(default="icpc", pattern=r"^(icpc|ioi|award)$")
    weight: float = Field(default=1.0, ge=0.1, le=5.0)
    is_rated: bool = True
    season_id: int | None = None
    standings: list[CanonicalStandingItem] = Field(..., min_length=1)


class PreviewStandingRow(BaseModel):
    student_id: str
    raw_name: str | None
    matched_user: bool
    matched_display_name: str | None = None
    user_is_active: bool | None = None
    rank: int
    solved: int
    penalty: int
    score: float | None = None
    award: str | None = None
    is_rated: bool


class ContestImportPreviewResponse(BaseModel):
    canonical: CanonicalContestPayload
    rows: list[PreviewStandingRow]
    unmatched_student_ids: list[str]
    warnings: list[str]


class AdminUpdateContestRequest(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=256)
    contest_time: datetime | None = None
    weight: float | None = Field(default=None, ge=0.1, le=5.0)
    is_rated: bool | None = None
    season_id: int | None = None
    standings: list[CanonicalStandingItem] | None = None
