"""Pydantic DTO schemas for API requests and responses."""

from __future__ import annotations

from datetime import datetime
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
    created_at: datetime
    contests_count: int = 0


class SeasonCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=128)
    initial_rating: int = Field(default=1400, ge=0, le=4000)
    algorithm: str = Field(default="elo_mmr")
    algorithm_config: dict[str, Any] = Field(default_factory=dict)
    set_as_current: bool = True


# --- External Platform Ratings ---
class ExternalRatingOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    platform: str
    handle: str
    current_rating: int | None
    max_rating: int | None
    rank_title: str | None
    history_json: list[dict[str, Any]] | None = None
    sync_status: str
    last_error: str | None
    synced_at: datetime | None


class BindHandlesRequest(BaseModel):
    cf_handle: str | None = Field(default=None, max_length=64)
    atcoder_handle: str | None = Field(default=None, max_length=64)
    verify_online: bool = True

    @field_validator("cf_handle", "atcoder_handle", mode="before")
    @classmethod
    def strip_empty(cls, v: Any) -> str | None:
        if v is None:
            return None
        s = str(v).strip()
        return s if s else None


# --- Public Leaderboard & Profile ---
class LeaderboardRow(BaseModel):
    rank: int
    student_id: str
    display_name: str
    grade: str | None
    current_rating: int
    max_rating: int
    contests_count: int
    last_delta: int | None = None
    cf_handle: str | None = None
    cf_rating: int | None = None
    atcoder_handle: str | None = None
    atcoder_rating: int | None = None


class LeaderboardResponse(BaseModel):
    season: SeasonOut
    rows: list[LeaderboardRow]


class ContestSummary(BaseModel):
    id: int
    season_id: int
    slug: str
    title: str
    contest_time: datetime
    source_type: str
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


# --- Admin User Management ---
class AdminCreateUserRequest(BaseModel):
    student_id: str = Field(..., min_length=1, max_length=64, description="学号（全局唯一）")
    display_name: str = Field(..., min_length=1, max_length=128)
    grade: str | None = Field(default=None, max_length=32)
    password: str | None = Field(default=None, min_length=6, max_length=128)
    is_active: bool = True


class AdminCreatedUserOut(BaseModel):
    user: UserSummary
    initial_password: str


class AdminBatchCreateUsersRequest(BaseModel):
    users: list[AdminCreateUserRequest] = Field(..., min_length=1, max_length=500)


class AdminBatchCreateUsersResponse(BaseModel):
    created: list[AdminCreatedUserOut]
    skipped: list[dict[str, str]]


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
    is_rated: bool = True


class CanonicalContestPayload(BaseModel):
    schema_version: int = Field(default=1)
    contest_id: str = Field(..., min_length=1, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    title: str = Field(..., min_length=1, max_length=256)
    contest_time: datetime
    source: str = Field(default="canonical_json", max_length=32)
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
