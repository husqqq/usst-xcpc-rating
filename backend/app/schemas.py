"""Pydantic DTO schemas for API requests and responses."""

from __future__ import annotations

from datetime import datetime
import re
from typing import Annotated, Any, Literal

from pydantic import AliasChoices, BaseModel, ConfigDict, Field, HttpUrl, StringConstraints, field_validator, model_validator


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
    hydro_handle: str | None = None
    hydro_handles: list[str] = Field(default_factory=list)
    nowcoder_handle: str | None = None
    cf_handles: list[str] = Field(default_factory=list)
    atcoder_handles: list[str] = Field(default_factory=list)
    nowcoder_handles: list[str] = Field(default_factory=list)
    avatar_url: str | None = None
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
    is_frozen: bool = False
    start_at: datetime
    end_at: datetime | None = None
    frozen_at: datetime | None = None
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


class SeasonUpdateRequest(BaseModel):
    start_at: datetime | None = None
    end_at: datetime | None = None


class SeasonCreateRequest(BaseModel):
    start_at: datetime | None = None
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
    hydro_solved: int = 0
    nowcoder_solved: int = 0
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


class ExternalHandleLists(BaseModel):
    hydro_handle: str | None = Field(None, max_length=64)
    hydro_handles: list[str] | None = None

    def resolved_hydro_handles(self):
        if self.hydro_handles is not None:
            return self.hydro_handles
        return [self.hydro_handle] if self.hydro_handle else []

    cf_handles: list[str] | None = None
    atcoder_handles: list[str] | None = None
    nowcoder_handles: list[str] | None = None
    nowcoder_handle: str | None = None

    @field_validator("nowcoder_handle", "hydro_handle", mode="before")
    @classmethod
    def clean_uid(cls, value: Any) -> str | None:
        if value is None:
            return None
        return str(value).strip() or None

    @model_validator(mode="after")
    def check_uids(self) -> ExternalHandleLists:
        for uid in [self.nowcoder_handle, *(self.nowcoder_handles or [])]:
            if uid and not re.fullmatch(r"\d{1,20}", uid):
                raise ValueError("牛客账号需填写纯数字 UID")
        return self

    @field_validator("cf_handles", "atcoder_handles", "nowcoder_handles", "hydro_handles", mode="before")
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


class BindHandlesRequest(ExternalHandleLists):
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

    def resolved_cf_handles(self) -> list[str]:
        if self.cf_handles is not None:
            return self.cf_handles
        return [self.cf_handle] if self.cf_handle else []

    def resolved_atcoder_handles(self) -> list[str]:
        if self.atcoder_handles is not None:
            return self.atcoder_handles
        return [self.atcoder_handle] if self.atcoder_handle else []

    def resolved_nowcoder_handles(self) -> list[str]:
        if self.nowcoder_handles is not None:
            return self.nowcoder_handles
        return [self.nowcoder_handle] if self.nowcoder_handle else []


# --- Public Leaderboard & Profile ---
class LeaderboardRow(BaseModel):
    elo_rating: int
    practice_rating: float
    practice_today: float
    practice_week: float
    practice_month: float = 0
    practice_contests_count: int
    total_rating: float
    rank: int
    overall_rank: int | None = None
    student_id: str
    display_name: str
    grade: str | None
    avatar_url: str | None = None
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
    nowcoder_handle: str | None = None
    nowcoder_handles: list[str] = Field(default_factory=list)
    nowcoder_rating: int | None = None
    nowcoder_max_rating: int | None = None
    nowcoder_rank_title: str | None = None


class LeaderboardResponse(BaseModel):
    is_frozen: bool = False
    frozen_at: datetime | None = None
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
    rating_visible: bool = True
    rank: int
    student_id: str
    display_name: str
    grade: str | None
    avatar_url: str | None = None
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


# --- Honors ---
HonorCategory = Literal["xcpc", "gplt", "lanqiao"]
HonorPodium = Literal["冠军", "亚军", "季军"]
HonorDivision = Literal["C/C++ A组", "C/C++ B组", "Java A组", "Java B组", "Python A组", "Python B组"]
HonorTitle = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=256, pattern=r"^[^\x00]+$")
]
HonorStudentId = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64, pattern=r"^[^\x00]+$")
]
HonorMonth = Annotated[str, Field(pattern=r"^[0-9]{4}-(0[1-9]|1[0-2])$")]
HonorCount = Annotated[int, Field(strict=True, ge=0, le=2147483647)]
HonorPositive = Annotated[int, Field(strict=True, ge=1, le=2147483647)]
HONOR_SUBTYPES = {
    "xcpc": {"regional": "区域赛", "invitational": "邀请赛", "city": "市赛"},
    "gplt": {"national": "国赛"},
    "lanqiao": {"national": "国赛", "provincial": "省赛"},
}
MEDALS = {"gold": "金奖", "silver": "银奖", "bronze": "铜奖"}
NATIONAL = {"nat1": "国一", "nat2": "国二", "nat3": "国三"}
PROVINCIAL = {"prov1": "省一", "prov2": "省二", "prov3": "省三"}
HONOR_LEVELS = MEDALS | NATIONAL | PROVINCIAL


class HonorMemberRef(BaseModel):
    student_id: str
    display_name: str
    grade: str | None
    is_active: bool = True
    avatar_url: str | None = None
    current_rating: int | None = None


class HonorResult(BaseModel):
    award_level: str
    podium_title: HonorPodium | None = None
    team_name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128, pattern=r"^[^\x00]+$")
    ] | None = None
    solved_count: HonorCount | None = None
    total_problems: HonorPositive | None = None
    overall_rank: HonorPositive | None = None
    total_teams: HonorPositive | None = None
    official_rank: HonorPositive | None = None
    official_teams: HonorPositive | None = None
    score: Annotated[int, Field(strict=True, ge=0, le=500)] | None = None
    division: HonorDivision | None = None


class HonorResultOut(HonorResult):
    award_label: str
    members: list[HonorMemberRef]


class HonorAwardOut(HonorResultOut):
    id: int
    honor_contest_id: int


class HonorCutoffs(BaseModel):
    gplt_cutoff_nat1: HonorCount | None = None
    gplt_cutoff_nat2: HonorCount | None = None
    gplt_cutoff_nat3: HonorCount | None = None

    def validate_cutoffs(self, category: str) -> None:
        a, b, c = self.gplt_cutoff_nat1, self.gplt_cutoff_nat2, self.gplt_cutoff_nat3
        if category == "gplt":
            if a is None or b is None or c is None or not a >= b >= c:
                raise ValueError("天梯赛须填写分数线，且国一 ≥ 国二 ≥ 国三")
        elif any(x is not None for x in (a, b, c)):
            raise ValueError("仅天梯赛可填写分数线")


class HonorContestInfo(HonorCutoffs):
    category: HonorCategory
    subtype: str
    subtype_label: str
    title: str
    contest_month: str
    year: int


class HonorContestOut(HonorContestInfo):
    id: int
    awards: list[HonorAwardOut]


class HonorContestOption(HonorContestInfo):
    id: int
    awards_count: int


class UserHonorOut(HonorContestInfo, HonorResultOut):
    award_id: int
    contest_id: int


class HonorXcpcSummary(BaseModel):
    gold: int = 0
    silver: int = 0
    bronze: int = 0
    total: int = 0


class HonorGpltSummary(BaseModel):
    nat1: int = 0
    nat2: int = 0
    nat3: int = 0
    total: int = 0


class HonorLanqiaoSummary(HonorGpltSummary):
    prov1: int = 0
    prov2: int = 0
    prov3: int = 0
    national_total: int = 0
    provincial_total: int = 0


class UserHonorSummaryOut(BaseModel):
    total: int = 0
    xcpc_regional: HonorXcpcSummary = Field(default_factory=HonorXcpcSummary)
    xcpc_inv_city: HonorXcpcSummary = Field(default_factory=HonorXcpcSummary)
    gplt: HonorGpltSummary = Field(default_factory=HonorGpltSummary)
    lanqiao: HonorLanqiaoSummary = Field(default_factory=HonorLanqiaoSummary)


class HonorSummaryOut(UserHonorSummaryOut):
    contests_count: int = 0
    members_count: int = 0


class HonorsResponse(BaseModel):
    summary: HonorSummaryOut
    available_contests: list[HonorContestOption]
    available_years: list[int]
    contests: list[HonorContestOut]


class AdminHonorAwardCreate(HonorCutoffs, HonorResult):
    model_config = ConfigDict(extra="forbid")
    category: HonorCategory
    subtype: str
    title: HonorTitle
    contest_month: HonorMonth
    member_student_ids: list[HonorStudentId] = Field(min_length=1, max_length=3)

    @model_validator(mode="after")
    def validate_award(self) -> AdminHonorAwardCreate:
        if self.subtype not in HONOR_SUBTYPES[self.category]:
            raise ValueError("赛事类型与类别不匹配")
        self.validate_cutoffs(self.category)
        levels = MEDALS if self.category == "xcpc" else (
            NATIONAL if self.subtype == "national" else PROVINCIAL
        )
        if self.award_level not in levels:
            raise ValueError("奖项须为" + "、".join(levels.values()))
        if len(set(self.member_student_ids)) != len(self.member_student_ids):
            raise ValueError("队员学号重复")
        if self.category != "xcpc" and len(self.member_student_ids) != 1:
            raise ValueError("个人奖项只能填写一名队员")
        for field in HonorResult.model_fields:
            if field == "award_level" or (field == "podium_title" and self.category == "xcpc"):
                continue
            category = {"score": "gplt", "division": "lanqiao"}.get(field, "xcpc")
            if category == self.category and getattr(self, field) is None:
                raise ValueError(f"缺少必填字段 {field}")
            if category != self.category and getattr(self, field) is not None:
                raise ValueError(f"此类别不允许填写 {field}")
        if self.category == "xcpc":
            if self.solved_count > self.total_problems:
                raise ValueError("过题数不能超过总题数")
            if self.overall_rank > self.total_teams or self.official_rank > self.official_teams:
                raise ValueError("排名不能超过对应队数")
        return self


class AdminHonorContestUpdate(HonorCutoffs):
    model_config = ConfigDict(extra="forbid")
    title: HonorTitle | None = None
    contest_month: HonorMonth | None = None


class AdminHonorImportPreviewRow(BaseModel):
    row: int
    ok: bool
    error: str | None = None
    item: AdminHonorAwardCreate | None = None
    matched_members: list[HonorMemberRef] = Field(default_factory=list)
    podium_title: HonorPodium | None = None


class AdminHonorImportPreviewResponse(BaseModel):
    category: str
    rows: list[AdminHonorImportPreviewRow]
    valid_items: list[AdminHonorAwardCreate]
    errors: list[str]


class AdminHonorBatchImportRequest(BaseModel):
    items: list[AdminHonorAwardCreate] = Field(min_length=1)


class AdminHonorBatchImportResponse(BaseModel):
    created_count: int
    contests_touched: int


class PracticeSummary(BaseModel):
    total_points: float
    raw_points_total: float
    season_cap: float
    today_points: float
    daily_cap: float
    this_week_points: float
    weekly_cap: float
    problems_scored_count: int = 0
    problem_daily_cap: float | None = None
    contests_scored_count: int
    contributions: list[dict]
    daily_ledger: list[dict]
    weekly_ledger: list[dict]


class UserProfileResponse(BaseModel):
    elo_rating: int
    practice_rating: float
    total_rating: float
    practice_summary: PracticeSummary
    season_rating_visible: bool = True
    practice_rating_visible: bool = True
    honors: list[UserHonorOut] = Field(default_factory=list)
    honor_summary: UserHonorSummaryOut = Field(default_factory=UserHonorSummaryOut)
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


class AdminUpdateUserRequest(ExternalHandleLists):
    display_name: str | None = Field(default=None, min_length=1, max_length=128)
    grade: str | None = Field(default=None, max_length=32)
    is_active: bool | None = None
    cf_handle: str | None = None
    atcoder_handle: str | None = None
    clear_cf_handle: bool = False
    clear_atcoder_handle: bool = False
    clear_hydro_handle: bool = False
    clear_nowcoder_handle: bool = False


class AdminResetPasswordRequest(BaseModel):
    new_password: str | None = Field(default=None, min_length=6, max_length=128)


class AdminResetPasswordResponse(BaseModel):
    student_id: str
    new_password: str


# --- Admin Contest Import & Management ---
MatchStatus = Literal["matched_id", "matched_name", "ambiguous_name", "unmatched", "manual"]


class MatchCandidate(BaseModel):
    student_id: str
    display_name: str
    grade: str | None = None
    is_active: bool = True


class CanonicalStandingItem(BaseModel):
    row_key: str | None = Field(default=None, max_length=128)
    student_id: str | None = Field(default=None, max_length=64)
    name: str | None = None
    rank: int | None = Field(default=None, ge=1)
    solved: int = Field(default=0, ge=0)
    penalty: int = Field(default=0, ge=0)
    score: float | None = Field(default=None, ge=0)
    award: str | None = Field(default=None, max_length=64)
    is_rated: bool = True

    @field_validator("student_id", mode="before")
    @classmethod
    def clean_id(cls, value: Any) -> Any:
        return (value.strip() or None) if isinstance(value, str) else value

    @model_validator(mode="after")
    def require_identity(self) -> "CanonicalStandingItem":
        if not self.student_id and not (self.name or "").strip():
            raise ValueError("必须填写学号或姓名")
        return self


class CanonicalContestPayload(BaseModel):
    row_bindings: dict[str, str | None] = Field(default_factory=dict)
    schema_version: int = Field(default=1)
    contest_id: str = Field(..., min_length=1, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    title: str = Field(..., min_length=1, max_length=256)
    contest_time: datetime
    source: str = Field(default="canonical_json", max_length=32)
    scoring_mode: str = Field(default="icpc", pattern=r"^(icpc|ioi|award)$")
    rank_mode: str = Field(default="auto", pattern=r"^(auto|explicit)$")
    weight: float = Field(default=1.0, ge=0.1, le=5.0)
    is_rated: bool = True
    season_id: int | None = None
    standings: list[CanonicalStandingItem] = Field(..., min_length=1)


class PreviewStandingRow(BaseModel):
    row_key: str
    student_id: str | None = None
    matched_student_id: str | None = None
    matched_grade: str | None = None
    match_status: MatchStatus = "unmatched"
    candidates: list[MatchCandidate] = Field(default_factory=list)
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


class AdminContestRosterRow(BaseModel):
    row_key: str
    student_id: str | None = None
    bound_student_id: str | None = None
    match_status: MatchStatus = "unmatched"
    candidates: list[MatchCandidate] = Field(default_factory=list)
    raw_name: str | None
    matched_user: bool
    matched_display_name: str | None
    grade: str | None
    user_is_active: bool | None
    included: bool
    raw_rank: int
    solved: int
    penalty: int
    score: float | None
    award: str | None
    is_rated: bool


class AdminContestRosterResponse(BaseModel):
    contest_id: int
    season_id: int
    title: str
    scoring_mode: str
    is_rated: bool
    has_raw_import: bool
    rows: list[AdminContestRosterRow]


class AdminContestRosterAssignment(BaseModel):
    row_key: str
    student_id: str
    is_rated: bool = True


class AdminUpdateContestRosterRequest(BaseModel):
    included_student_ids: list[str] | None = None
    entry_rated_overrides: dict[str, bool] = Field(default_factory=dict)
    assignments: list[AdminContestRosterAssignment] | None = None

    @model_validator(mode="after")
    def validate_roster(self) -> "AdminUpdateContestRosterRequest":
        if self.assignments is None and self.included_student_ids is None:
            raise ValueError("请提供名单或逐行绑定")
        if self.assignments is not None:
            if len({a.row_key for a in self.assignments}) != len(self.assignments):
                raise ValueError("榜单行不能重复")
            if len({a.student_id for a in self.assignments}) != len(self.assignments):
                raise ValueError("学号不能重复")
        ids = self.included_student_ids or []
        if len(ids) != len(set(ids)):
            raise ValueError("学号不能重复")
        return self


class AdminPendingBackfillContestRef(BaseModel):
    contest_id: int
    slug: str
    title: str
    contest_time: datetime
    is_rated: bool
    scoring_mode: str
    solved: int
    penalty: int
    score: float | None
    award: str | None
    entry_is_rated: bool


class AdminPendingBackfillMember(BaseModel):
    student_id: str
    display_name: str
    grade: str | None
    is_active: bool
    contests: list[AdminPendingBackfillContestRef]


class AdminSeasonBackfillsResponse(BaseModel):
    season_id: int
    contest_pending_counts: dict[int, int]
    contest_ambiguous_counts: dict[int, int] = Field(default_factory=dict)
    members: list[AdminPendingBackfillMember]


class AdminSeasonBackfillRequest(BaseModel):
    student_ids: list[str] = Field(min_length=1)


class AdminSeasonBackfillResponse(BaseModel):
    season_id: int
    updated_contests_count: int
    added_entries_count: int
    replay_queued: bool


# --- Online contests and upcoming events ---
DeciPoint = Annotated[float, Field(ge=0, multiple_of=0.1, allow_inf_nan=False, strict=True)]


class ExactMatch(BaseModel):
    kind: Literal["exact"]
    count: int = Field(ge=1, strict=True)


class FromTopMatch(BaseModel):
    kind: Literal["from_top"]
    offset: int = Field(ge=0, strict=True)


class PracticeTierStep(BaseModel):
    match: ExactMatch | FromTopMatch = Field(discriminator="kind")
    points: DeciPoint


class PracticeTierConfig(BaseModel):
    key: str
    platform: Literal["codeforces", "atcoder", "nowcoder"]
    label: str
    short_label: str
    description: str
    enabled: bool = True
    steps: list[PracticeTierStep]


# Positive thresholds are absolute. Zero means AK and -1 means N-1.
PRACTICE_TIERS = {
    "cf_div1": ("codeforces", "CF Div. 1", "Div.1", "纯 Div.1（3 档，已去掉 ≥5 题档）",
                   [(2, 1.0), (3, 2.0), (4, 2.5)]),
    "cf_div1_div2": ("codeforces", "CF Div. 1 + Div. 2 / Global", "Div.1+2", "4 档，4 题对齐 Div.2 4 题难度",
                   [(4, 1.0), (5, 1.5), (6, 2.0), (7, 2.5)]),
    "cf_div2": ("codeforces", "CF Div. 2 / Educational", "Div.2", "核心基准锚点（4 题 +1.0）",
                   [(4, 1.0), (5, 1.5), (6, 2.0)]),
    "cf_div3": ("codeforces", "CF Div. 3", "Div.3", "相对总槽位数 N 评定（N-1 起评）",
                   [(-1, 1.0), (0, 1.5)]),
    "cf_div4": ("codeforces", "CF Div. 4", "Div.4", "高于周赛门槛，AK 不低于牛客周赛",
                   [(-1, 0.5), (0, 1.0)]),
    "atc_arc_div1": ("atcoder", "AtCoder ARC++ (Div. 1)", "ARC++", "ARC Div.1（Rated 1600~2799），对标 CF Div.1",
                   [(2, 1.0), (3, 2.0), (4, 2.5)]),
    "atc_arc": ("atcoder", "AtCoder ARC（标准）", "ARC", "标准 ARC（Rated ~2799），对标 CF Div.2",
                   [(2, 1.0), (3, 1.5), (4, 2.0)]),
    "atc_arc_div2": ("atcoder", "AtCoder ARC-- (Div. 2)", "ARC--", "ARC Div.2（Rated ~1999），介于 Div.2 与 Div.3 之间",
                   [(3, 1.0), (4, 1.5), (0, 1.5)]),
    "atc_abc": ("atcoder", "AtCoder ABC", "ABC", "7 题结构，5 题 (A-E) 起评",
                   [(5, 0.5), (6, 1.5), (7, 2.5)]),
    "nc_challenge": ("nowcoder", "牛客挑战赛", "挑战赛", "高难常规赛，对标 CF Div.2+ / Div.1",
                   [(3, 1.0), (4, 1.5), (5, 2.0), (0, 2.5)]),
    "nc_practice": ("nowcoder", "牛客练习赛", "练习赛", "常规 6 题场，对标 CF Div.2",
                   [(4, 1.0), (5, 1.5), (0, 2.0)]),
    "nc_newbie": ("nowcoder", "牛客小白月赛", "小白月赛", "难于周赛：N-1 题 +0.5，AK +1.0",
                   [(-1, 0.5), (0, 1.0)]),
    "nc_weekly": ("nowcoder", "牛客周赛", "周赛", "入门常规赛：必须 AK 才得 +1.0",
                   [(0, 1.0)]),
}


def default_practice_tiers():
    return {
        key: PracticeTierConfig(
            key=key, platform=platform, label=label, short_label=short, description=description,
            steps=[PracticeTierStep(
                match=ExactMatch(kind="exact", count=n) if n > 0 else FromTopMatch(kind="from_top", offset=-n),
                points=points,
            ) for n, points in steps],
        )
        for key, (platform, label, short, description, steps) in PRACTICE_TIERS.items()
    }


class PracticeSyncSchedule(BaseModel):
    hot_days: int = Field(3, ge=0)
    hot_hours: int = Field(12, gt=0)
    warm_days: int = Field(14, ge=0)
    warm_hours: int = Field(72, gt=0)
    cold_days: int = Field(30, ge=0)
    cold_hours: int = Field(168, gt=0)

    @model_validator(mode="after")
    def ordered(self):
        if not self.hot_days <= self.warm_days <= self.cold_days:
            raise ValueError("Expected hot_days <= warm_days <= cold_days")
        return self


class DifficultyRangeStep(BaseModel):
    min_value: int
    max_value: int | None = None
    points: DeciPoint


def difficulty_steps(bounds):
    return [DifficultyRangeStep(min_value=a, max_value=b, points=p)
            for a, b, p in zip(bounds, [*bounds[1:], None], [0.1, 0.3, 0.4, 0.5], strict=True)]


class PracticeRatingConfig(BaseModel):
    problem_practice_enabled: bool = True
    problem_daily_cap: DeciPoint | None = None
    sheet_min_points: DeciPoint = 0.1
    rating_difficulty_steps: list[DifficultyRangeStep] = Field(
        default_factory=lambda: difficulty_steps([1600, 1800, 2000, 2400]))
    atcoder_score_steps: list[DifficultyRangeStep] = Field(
        default_factory=lambda: difficulty_steps([450, 550, 625, 750]))
    enabled: bool = True
    daily_cap: DeciPoint = 6.0
    weekly_cap: DeciPoint = 18.0
    season_cap: DeciPoint = 200.0
    season_start_at: datetime | None = Field(None, validation_alias=AliasChoices("season_start_at", "start_at"))
    merge_subproblems: bool = True
    sync_schedule: PracticeSyncSchedule = Field(default_factory=PracticeSyncSchedule)
    tiers: dict[str, PracticeTierConfig] = Field(default_factory=default_practice_tiers)

    @field_validator("tiers")
    @classmethod
    def check_tiers(cls, tiers):
        if tiers.keys() != PRACTICE_TIERS.keys() or any(
            t.key != k or t.platform != PRACTICE_TIERS[k][0] for k, t in tiers.items()
        ):
            raise ValueError("Invalid practice tiers")
        return tiers


class MyContestProgress(BaseModel):
    solved_count: int
    total_count: int
    merged_slots: int
    total_slots: int
    has_merged_subproblems: bool
    participation_type: str
    earned_points: float
    matched_label: str | None


class PracticeOverrides(BaseModel):
    practice_enabled: bool | None = None
    practice_tier_override: str | None = None
    practice_steps_override: list[PracticeTierStep] | None = None

    @field_validator("practice_tier_override")
    @classmethod
    def known_tier(cls, key):
        if key is not None and key not in PRACTICE_TIERS:
            raise ValueError("Unknown practice tier")
        return key


class OnlineContestSummary(PracticeOverrides):
    practice_tier: str | None = None
    practice_tier_label: str | None = None
    practice_effective_steps: list[PracticeTierStep] = Field(default_factory=list)
    is_practice_eligible: bool = False
    has_custom_steps: bool = False
    my_progress: MyContestProgress | None = None
    id: int
    platform: str
    external_id: str
    title: str
    phase: Literal["BEFORE", "CODING", "FINISHED"]
    start_time: datetime
    duration_seconds: int
    url: str
    problems_count: int
    participants_count: int
    bound_members_count: int
    standings_synced_at: datetime | None
    is_hidden: bool = False


class AdminOnlineContestUpdate(PracticeOverrides):
    is_hidden: bool | None = None


class AdminOnlineContestVisibilityOut(PracticeOverrides):
    id: int
    platform: str
    external_id: str
    is_hidden: bool


class OnlineContestSettingsOut(BaseModel):
    upcoming_days: int | None = None


class AdminOnlineContestSettingsUpdate(BaseModel):
    upcoming_days: int | None = Field(default=None, ge=0, le=365)

    @field_validator("upcoming_days")
    @classmethod
    def normalize_zero_to_none(cls, value: int | None) -> int | None:
        return None if value == 0 else value


class OnlineContestProblem(BaseModel):
    index: str
    problem_id: str
    title: str
    url: str
    rating: int | None = None
    points: float | None = None


class OnlineContestDetail(OnlineContestSummary):
    problems: list[OnlineContestProblem]


class OnlineProblemCell(BaseModel):
    ac_time: int | None = None
    status: Literal["ac", "upsolved", "wa", "none"]
    time_seconds: int | None = None
    wrong_count: int = 0
    points: float | None = None
    first_blood: bool = False


class OnlineMember(BaseModel):
    student_id: str
    display_name: str
    grade: str | None
    avatar_url: str | None
    handle_display: str | None


class OnlineContestResultRow(OnlineMember):
    practice_points: float = 0
    merged_solved_slots: int = 0
    participation_type: Literal["official", "virtual", "upsolve"] = "official"
    team_rank: int | None
    global_rank: int | None
    is_active: bool
    handle: str
    solved_count: int
    points: float | None
    penalty_seconds: int
    old_rating: int | None
    new_rating: int | None
    rating_delta: int | None
    performance: int | None
    problems: dict[str, OnlineProblemCell]


class OnlineBoundMemberOut(OnlineMember):
    handles: list[str]
    primary_handle: str
    current_rating: int | None
    rank_title: str | None


class OnlineContestDetailResponse(BaseModel):
    contest: OnlineContestDetail
    results: list[OnlineContestResultRow]
    bound_members: list[OnlineBoundMemberOut]


class UpcomingContestCard(BaseModel):
    kind: Literal["offline", "online"]
    id: int
    platform: Literal["offline", "codeforces", "atcoder", "nowcoder"]
    external_id: str | None = None
    title: str
    phase: Literal["BEFORE", "CODING"]
    start_time: datetime
    duration_seconds: int
    location: str | None = None
    url: str | None = None
    note: str | None = None


class OfflineContestFields(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    location: str | None = Field(None, max_length=256)
    url: str | None = Field(None, max_length=512)
    note: str | None = Field(None, max_length=512)

    @field_validator("url")
    @classmethod
    def validate_url(cls, value: str | None) -> str | None:
        if not value:
            return None
        try:
            if re.match(r"^https?://[^/\\?#\s]", value, re.I) and HttpUrl(value).host:
                return value
        except ValueError:
            pass
        raise ValueError("比赛链接必须是包含主机名的 http:// 或 https:// 地址")


class OfflineContestCreate(OfflineContestFields):
    title: str = Field(min_length=1, max_length=256)
    start_time: datetime
    duration_minutes: int = Field(180, gt=0, le=2147483647)


class OfflineContestUpdate(OfflineContestFields):
    title: str | None = Field(None, min_length=1, max_length=256)
    start_time: datetime | None = None
    duration_minutes: int | None = Field(None, gt=0, le=2147483647)

    @field_validator("title", "start_time", "duration_minutes")
    @classmethod
    def reject_null(cls, value: Any) -> Any:
        if value is None:
            raise ValueError("必填字段不能为空")
        return value


class OfflineContestOut(OfflineContestCreate):
    model_config = ConfigDict(from_attributes=True)

    @field_validator("url")
    @classmethod
    def validate_url(cls, value: str | None) -> str | None:
        # Keep legacy rows with invalid links readable and editable.
        try:
            return super().validate_url(value)
        except ValueError:
            return None

    id: int
    created_at: datetime


class AtCoderVerifyRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


class AtCoderVerifiedProblem(BaseModel):
    problem_key: str
    title: str
    url: str
    official_score: int | None
    first_ac_at: datetime
    effective_points: float


class AtCoderVerifyResponse(BaseModel):
    checked_contests: list[str]
    verified_problems: list[AtCoderVerifiedProblem]
    matched_count: int
    practice_rating_after: float


class QuickSyncRequest(BaseModel):
    sheet_slug: str | None = Field(default=None, max_length=128)


class QuickSyncResponse(BaseModel):
    mode: Literal["today", "sheets"]
    sheet_slug: str | None = None
    synced_platforms: list[str] = Field(default_factory=list)
    new_solves_count: int = 0
    practice_rating_after: float = 0.0
    today_points: float = 0.0
    warnings: list[str] = Field(default_factory=list)


class PracticeSyncTriggerRequest(BaseModel):
    platforms: list[Literal["codeforces", "atcoder", "nowcoder", "hydro"]] | None = None


class AdminSeasonPracticeBackfillRequest(BaseModel):
    since: datetime | None = None
    force: bool = True
    all_contests: bool = False


class AdminSeasonBackfillJobOut(AdminSeasonPracticeBackfillRequest):
    job_id: str | None = None
    status: Literal["idle", "running", "completed", "failed"] = "idle"
    season_id: int | None = None
    season_name: str | None = None
    total_contests: int = 0
    processed_contests: int = 0
    ok_contests: int = 0
    failed_contests: int = 0
    scored_users: int = 0
    current_platform: str | None = None
    current_contest_title: str | None = None
    message: str | None = None
    error: str | None = None
    started_at: datetime | None = None
    updated_at: datetime | None = None
    finished_at: datetime | None = None


class AdminAtCoderSessionUpdate(BaseModel):
    revel_session: str | None = Field(default=None, max_length=4096)
    verify: bool = True


class AtCoderSessionStatusOut(BaseModel):
    configured: bool
    source: Literal["db", "env", "none"]
    status: Literal["active", "expired", "unconfigured"]
    account_handle: str | None = None
    updated_at: datetime | None = None
    last_verified_at: datetime | None = None
    last_error: str | None = None


class PracticeSyncJobOut(BaseModel):
    job_id: str | None = None
    status: Literal["idle", "queued", "running", "completed", "failed"] = "idle"
    trigger: Literal["bind", "manual", "admin"] | None = None
    platforms: list[str] = Field(default_factory=list)
    total_contests: int = 0
    processed_contests: int = 0
    matched_contests: int = 0
    failed_contests: int = 0
    current_platform: str | None = None
    current_contest_title: str | None = None
    practice_rating_before: float | None = None
    practice_rating_after: float | None = None
    message: str | None = None
    error: str | None = None
    started_at: datetime | None = None
    finished_at: datetime | None = None
    updated_at: datetime | None = None
