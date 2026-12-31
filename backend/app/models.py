"""PostgreSQL ORM models with JSONB extensibility and student_id unique identity."""

from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Text,
    UniqueConstraint,
    inspect as sa_inspect,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        CheckConstraint(
            "role = 'admin' OR (student_id IS NOT NULL AND username = student_id)",
            name="chk_member_student_id",
        ),
        CheckConstraint("role IN ('admin', 'member')", name="chk_user_role"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, nullable=False, index=True)
    student_id: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True, index=True)
    display_name: Mapped[str] = mapped_column(String(128), nullable=False)
    grade: Mapped[str | None] = mapped_column(String(32), nullable=True)
    token_version: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(16), nullable=False, default="member")
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    cf_handle: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    atcoder_handle: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    hydro_handle: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    nowcoder_handle: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    avatar_version: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    extra: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    external_ratings: Mapped[list[ExternalRating]] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )

    def _ordered_platform_handles(self, platform: str, fallback: str | None) -> list[str]:
        if "external_ratings" not in sa_inspect(self).unloaded:
            rows = [e for e in self.external_ratings if e.platform == platform]
            if rows:
                rows.sort(key=lambda e: (not e.is_primary, e.id or 0))
                return [e.handle for e in rows]
        return [fallback] if fallback else []

    @property
    def cf_handles(self) -> list[str]:
        return self._ordered_platform_handles("codeforces", self.cf_handle)

    @property
    def atcoder_handles(self) -> list[str]:
        return self._ordered_platform_handles("atcoder", self.atcoder_handle)

    @property
    def hydro_handles(self) -> list[str]:
        return self._ordered_platform_handles("hydro", self.hydro_handle)

    @property
    def nowcoder_handles(self) -> list[str]:
        return self._ordered_platform_handles("nowcoder", self.nowcoder_handle)

    @property
    def avatar_url(self) -> str | None:
        if not self.avatar_version:
            return None
        return f"/api/avatars/{self.id}?v={self.avatar_version}"


class UserAvatar(Base):
    __tablename__ = "user_avatars"

    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    content_type: Mapped[str] = mapped_column(String(32), nullable=False)
    data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)


class Season(Base):
    __tablename__ = "seasons"
    __table_args__ = (
        Index("uq_seasons_single_current", "is_current", unique=True, postgresql_where=text("is_current")),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    is_current: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    initial_rating: Mapped[int] = mapped_column(Integer, nullable=False, default=1400)
    algorithm: Mapped[str] = mapped_column(String(32), nullable=False, default="elo_mmr")
    algorithm_config: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    start_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))
    end_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    frozen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    replay_requested_version: Mapped[int] = mapped_column(BigInteger, nullable=False, server_default="0")
    replay_applied_version: Mapped[int] = mapped_column(BigInteger, nullable=False, server_default="0")
    replay_last_records: Mapped[int | None] = mapped_column(Integer, nullable=True)
    replay_status: Mapped[str] = mapped_column(String(16), nullable=False, default="idle")
    replay_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    replay_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)

    contests: Mapped[list[Contest]] = relationship(back_populates="season")

    @property
    def is_frozen(self) -> bool:
        # Reactivation keeps the archive but serves live results until switched out.
        return not self.is_current and self.frozen_at is not None


class SeasonLeaderboardSnapshot(Base):
    __tablename__ = "season_leaderboard_snapshots"

    season_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("seasons.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), nullable=False)
    display_name: Mapped[str] = mapped_column(String(128), nullable=False)
    grade: Mapped[str | None] = mapped_column(String(32), nullable=True)
    practice_rating: Mapped[float] = mapped_column(Float, server_default="0")
    practice_contests_count: Mapped[int] = mapped_column(Integer, server_default="0")
    total_rating: Mapped[float] = mapped_column(Float, server_default="0")
    current_rating: Mapped[int] = mapped_column(Integer, nullable=False)
    max_rating: Mapped[int] = mapped_column(Integer, nullable=False)
    contests_count: Mapped[int] = mapped_column(Integer, nullable=False)
    last_delta: Mapped[int | None] = mapped_column(Integer, nullable=True)
    cf_handle: Mapped[str | None] = mapped_column(String(64), nullable=True)
    cf_handles: Mapped[list[str]] = mapped_column(JSONB, nullable=False)
    cf_rating: Mapped[int | None] = mapped_column(Integer, nullable=True)
    cf_max_rating: Mapped[int | None] = mapped_column(Integer, nullable=True)
    cf_rank_title: Mapped[str | None] = mapped_column(String(64), nullable=True)
    atcoder_handle: Mapped[str | None] = mapped_column(String(64), nullable=True)
    atcoder_handles: Mapped[list[str]] = mapped_column(JSONB, nullable=False)
    atcoder_rating: Mapped[int | None] = mapped_column(Integer, nullable=True)
    atcoder_max_rating: Mapped[int | None] = mapped_column(Integer, nullable=True)
    atcoder_rank_title: Mapped[str | None] = mapped_column(String(64), nullable=True)
    nowcoder_handle: Mapped[str | None] = mapped_column(String(64), nullable=True)
    nowcoder_handles: Mapped[list[str]] = mapped_column(JSONB, nullable=False, default=list, server_default="[]")
    nowcoder_rating: Mapped[int | None] = mapped_column(Integer, nullable=True)
    nowcoder_max_rating: Mapped[int | None] = mapped_column(Integer, nullable=True)
    nowcoder_rank_title: Mapped[str | None] = mapped_column(String(64), nullable=True)
    overall_rank: Mapped[int] = mapped_column(Integer, nullable=False)


class Contest(Base):
    __tablename__ = "contests"
    __table_args__ = (Index("idx_contests_season_time", "season_id", "contest_time", "id"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    season_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("seasons.id", ondelete="RESTRICT"), nullable=False
    )
    slug: Mapped[str] = mapped_column(String(128), unique=True, nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(256), nullable=False)
    contest_time: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    source_type: Mapped[str] = mapped_column(String(32), nullable=False, default="canonical_json")
    weight: Mapped[float] = mapped_column(Float, nullable=False, default=1.0)
    is_rated: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    raw_import_json: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    extra: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)

    season: Mapped[Season] = relationship(back_populates="contests")
    entries: Mapped[list[ContestEntry]] = relationship(
        back_populates="contest", cascade="all, delete-orphan"
    )
    rating_history: Mapped[list[RatingHistory]] = relationship(
        back_populates="contest", cascade="all, delete-orphan"
    )


class ContestEntry(Base):
    __tablename__ = "contest_entries"
    __table_args__ = (UniqueConstraint("contest_id", "user_id", name="uq_contest_entry_user"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    contest_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("contests.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False, index=True
    )
    rank: Mapped[int] = mapped_column(Integer, nullable=False)
    solved: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    penalty: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_rated: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    extra: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)

    contest: Mapped[Contest] = relationship(back_populates="entries")
    user: Mapped[User] = relationship()


class RatingHistory(Base):
    __tablename__ = "rating_history"
    __table_args__ = (
        UniqueConstraint("contest_id", "user_id", name="uq_rating_history_contest_user"),
        Index("idx_rating_history_season_user", "season_id", "user_id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    season_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("seasons.id", ondelete="CASCADE"), nullable=False
    )
    contest_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("contests.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    rank: Mapped[int] = mapped_column(Integer, nullable=False)
    old_rating: Mapped[int] = mapped_column(Integer, nullable=False)
    new_rating: Mapped[int] = mapped_column(Integer, nullable=False)
    delta: Mapped[int] = mapped_column(Integer, nullable=False)
    perf_rating: Mapped[int] = mapped_column(Integer, nullable=False)
    mu_after: Mapped[float] = mapped_column(Float, nullable=False)
    sig_after: Mapped[float] = mapped_column(Float, nullable=False)

    contest: Mapped[Contest] = relationship(back_populates="rating_history")
    user: Mapped[User] = relationship()


class SeasonRating(Base):
    __tablename__ = "season_ratings"

    season_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("seasons.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    current_rating: Mapped[int] = mapped_column(Integer, nullable=False)
    max_rating: Mapped[int] = mapped_column(Integer, nullable=False)
    contests_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_contest_id: Mapped[int | None] = mapped_column(
        BigInteger, ForeignKey("contests.id", ondelete="SET NULL"), nullable=True
    )

    user: Mapped[User] = relationship()


class ExternalRating(Base):
    __tablename__ = "external_ratings"
    __table_args__ = (
        Index(
            "uq_external_primary_per_platform", "user_id", "platform",
            unique=True, postgresql_where=text("is_primary"),
        ),
        Index("idx_external_ratings_user_platform", "user_id", "platform"),
        Index(
            "uq_external_ratings_platform_handle_lower",
            "platform",
            text("lower(handle)"),
            unique=True,
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    platform: Mapped[str] = mapped_column(String(32), nullable=False)
    handle: Mapped[str] = mapped_column(String(64), nullable=False)
    is_primary: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    current_rating: Mapped[int | None] = mapped_column(Integer, nullable=True)
    max_rating: Mapped[int | None] = mapped_column(Integer, nullable=True)
    rank_title: Mapped[str | None] = mapped_column(String(64), nullable=True)
    history_json: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB, nullable=True)
    stats_json: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)
    sync_status: Mapped[str] = mapped_column(String(24), nullable=False, default="pending")
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    user: Mapped[User] = relationship(back_populates="external_ratings")


class HonorContest(Base):
    __tablename__ = "honor_contests"
    __table_args__ = (
        UniqueConstraint("category", "subtype", "title", "contest_month", name="uq_honor_contest_identity"),
        CheckConstraint(
            "(category = 'xcpc' AND subtype IN ('regional','invitational','city')) OR "
            "(category = 'gplt' AND subtype = 'national') OR "
            "(category = 'lanqiao' AND subtype IN ('national','provincial'))",
            name="chk_honor_category",
        ),
        CheckConstraint(
            "(category = 'gplt' AND gplt_cutoff_nat1 IS NOT NULL AND gplt_cutoff_nat2 IS NOT NULL "
            "AND gplt_cutoff_nat3 IS NOT NULL AND gplt_cutoff_nat1 >= gplt_cutoff_nat2 "
            "AND gplt_cutoff_nat2 >= gplt_cutoff_nat3 AND gplt_cutoff_nat3 >= 0) OR "
            "(category <> 'gplt' AND gplt_cutoff_nat1 IS NULL AND gplt_cutoff_nat2 IS NULL "
            "AND gplt_cutoff_nat3 IS NULL)", name="chk_honor_cutoffs",
        ),
        Index("idx_honor_contests_cat_year", "category", "subtype", "year"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    category: Mapped[str] = mapped_column(String(16))
    subtype: Mapped[str] = mapped_column(String(24))
    title: Mapped[str] = mapped_column(String(256))
    contest_month: Mapped[str] = mapped_column(String(7))
    year: Mapped[int]
    gplt_cutoff_nat1: Mapped[int | None]
    gplt_cutoff_nat2: Mapped[int | None]
    gplt_cutoff_nat3: Mapped[int | None]
    extra: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, server_default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, server_default=text("now()"))
    awards: Mapped[list[HonorAward]] = relationship(
        back_populates="contest", cascade="all, delete-orphan", passive_deletes=True
    )


class HonorAward(Base):
    __tablename__ = "honor_awards"
    __table_args__ = (
        CheckConstraint("podium_title IN ('冠军','亚军','季军')", name="chk_honor_podium_title"),
        CheckConstraint(
            "award_level IN ('gold','silver','bronze','nat1','nat2','nat3','prov1','prov2','prov3')",
            name="chk_honor_level",
        ),
        CheckConstraint(
            "division IN ('C/C++ A组','C/C++ B组','Java A组','Java B组','Python A组','Python B组')",
            name="chk_honor_division",
        ),
        CheckConstraint(
            "solved_count >= 0 AND total_problems >= 1 AND solved_count <= total_problems "
            "AND overall_rank >= 1 AND total_teams >= 1 AND overall_rank <= total_teams "
            "AND official_rank >= 1 AND official_teams >= 1 AND official_rank <= official_teams "
            "AND score BETWEEN 0 AND 500", name="chk_honor_results",
        ),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    honor_contest_id: Mapped[int] = mapped_column(ForeignKey("honor_contests.id", ondelete="CASCADE"), index=True)
    award_level: Mapped[str] = mapped_column(String(16))
    team_name: Mapped[str | None] = mapped_column(String(128))
    solved_count: Mapped[int | None]
    total_problems: Mapped[int | None]
    overall_rank: Mapped[int | None]
    total_teams: Mapped[int | None]
    official_rank: Mapped[int | None]
    podium_title: Mapped[str | None] = mapped_column(String(16), nullable=True)
    official_teams: Mapped[int | None]
    score: Mapped[int | None]
    division: Mapped[str | None] = mapped_column(String(32))
    extra: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, server_default="{}")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, server_default=text("now()"))
    contest: Mapped[HonorContest] = relationship(back_populates="awards")
    members: Mapped[list[HonorAwardMember]] = relationship(
        back_populates="award", order_by="HonorAwardMember.seat_order",
        cascade="all, delete-orphan", passive_deletes=True,
    )


class HonorAwardMember(Base):
    __tablename__ = "honor_award_members"
    __table_args__ = (Index("idx_honor_award_members_user", "user_id"),)

    award_id: Mapped[int] = mapped_column(ForeignKey("honor_awards.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"), primary_key=True)
    seat_order: Mapped[int] = mapped_column(default=0, server_default="0")
    award: Mapped[HonorAward] = relationship(back_populates="members")
    user: Mapped[User] = relationship()


class ExternalContest(Base):
    __tablename__ = "external_contests"
    __table_args__ = (
        UniqueConstraint("platform", "external_id", name="uq_external_contest_platform_id"),
        Index("idx_external_contests_phase_start", "phase", "start_time"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    platform: Mapped[str] = mapped_column(String(16))
    external_id: Mapped[str] = mapped_column(String(128))
    title: Mapped[str] = mapped_column(String(256))
    phase: Mapped[str] = mapped_column(String(16))
    start_time: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    duration_seconds: Mapped[int] = mapped_column(Integer, default=7200, server_default="7200")
    url: Mapped[str] = mapped_column(String(512))
    problems_json: Mapped[list[dict[str, Any]]] = mapped_column(JSONB, default=list, server_default="[]")
    practice_enabled: Mapped[bool | None] = mapped_column(Boolean)
    practice_tier_override: Mapped[str | None] = mapped_column(String(32))
    practice_steps_override: Mapped[list[dict] | None] = mapped_column(JSONB(none_as_null=True))
    standings_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_hidden: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    extra: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, server_default="{}")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, server_default=text("now()")
    )


class ExternalContestResult(Base):
    __tablename__ = "external_contest_results"
    __table_args__ = (
        UniqueConstraint("contest_id", "user_id", name="uq_external_contest_result_user"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    contest_id: Mapped[int] = mapped_column(
        BigInteger, ForeignKey("external_contests.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="CASCADE"), index=True)
    handle: Mapped[str] = mapped_column(String(64))
    handle_display: Mapped[str | None] = mapped_column(String(128))
    participation_type: Mapped[str] = mapped_column(String(16), nullable=False, default="official", server_default="official")
    global_rank: Mapped[int | None] = mapped_column(Integer)
    team_rank: Mapped[int | None] = mapped_column(Integer)
    solved_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    points: Mapped[float | None] = mapped_column(Float)
    penalty_seconds: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    old_rating: Mapped[int | None] = mapped_column(Integer)
    new_rating: Mapped[int | None] = mapped_column(Integer)
    rating_delta: Mapped[int | None] = mapped_column(Integer)
    performance: Mapped[int | None] = mapped_column(Integer)
    problems_json: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, server_default="{}")


class UpcomingOfflineContest(Base):
    __tablename__ = "upcoming_offline_contests"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    title: Mapped[str] = mapped_column(String(256))
    start_time: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    duration_minutes: Mapped[int] = mapped_column(Integer, default=180, server_default="180")
    location: Mapped[str | None] = mapped_column(String(256))
    url: Mapped[str | None] = mapped_column(String(512))
    note: Mapped[str | None] = mapped_column(String(512))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, server_default=text("now()"))


class SystemSetting(Base):
    __tablename__ = "system_settings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value_json: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict, server_default="{}")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, server_default=text("now()")
    )


class SeasonPracticeRating(Base):
    __tablename__ = "season_practice_ratings"

    season_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("seasons.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    practice_deci_points: Mapped[int] = mapped_column(Integer, server_default="0")
    raw_deci_points: Mapped[int] = mapped_column(Integer, server_default="0")
    today_deci_points: Mapped[int] = mapped_column(Integer, server_default="0")
    week_deci_points: Mapped[int] = mapped_column(Integer, server_default="0")
    problems_scored_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    contests_scored_count: Mapped[int] = mapped_column(Integer, server_default="0")
    details_json: Mapped[dict[str, Any]] = mapped_column(JSONB, server_default=text("'{}'::jsonb"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=text("now()"))



class Problem(Base):
    __tablename__ = "problems"
    __table_args__ = (
        UniqueConstraint("platform", "problem_key"),
        Index("ix_problems_difficulty", "platform", "manual_difficulty", "official_difficulty"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    platform: Mapped[str] = mapped_column(String(32))
    problem_key: Mapped[str] = mapped_column(String(128))
    title: Mapped[str] = mapped_column(String(512), default="", server_default="")
    url: Mapped[str] = mapped_column(String(512), default="", server_default="")
    contest_external_id: Mapped[str | None] = mapped_column(String(128))
    official_difficulty: Mapped[int | None] = mapped_column(Integer)
    official_score: Mapped[int | None] = mapped_column(Integer)
    manual_difficulty: Mapped[int | None] = mapped_column(Integer)
    manual_difficulty_by: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="SET NULL"))
    manual_difficulty_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    tags_json: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]")
    extra: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}")
    meta_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, server_default=text("now()"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, server_default=text("now()"))


class UserProblemSolve(Base):
    __tablename__ = "user_problem_solves"
    __table_args__ = (
        Index("ix_solves_problem", "platform", "problem_key"),
        Index("ix_solves_user_time", "user_id", "first_ac_at"),
    )

    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    platform: Mapped[str] = mapped_column(String(32), primary_key=True)
    problem_key: Mapped[str] = mapped_column(String(128), primary_key=True)
    first_ac_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    source_handle: Mapped[str | None] = mapped_column(String(64))
    synced_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, server_default=text("now()"))


class ProblemSheet(Base):
    __tablename__ = "problem_sheets"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    slug: Mapped[str] = mapped_column(String(128), unique=True)
    title: Mapped[str] = mapped_column(String(256))
    summary: Mapped[str] = mapped_column(String(512), default="", server_default="")
    description_md: Mapped[str] = mapped_column(Text, default="", server_default="")
    tags_json: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]")
    sort_order: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    is_published: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    created_by: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("users.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, server_default=text("now()"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow, server_default=text("now()"))
    items: Mapped[list[ProblemSheetItem]] = relationship(cascade="all, delete-orphan", order_by="(ProblemSheetItem.sort_order, ProblemSheetItem.id)")


class ProblemSheetItem(Base):
    __tablename__ = "problem_sheet_items"
    __table_args__ = (
        UniqueConstraint("sheet_id", "problem_id"),
        Index("ix_sheet_items_order", "sheet_id", "sort_order", "id"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    sheet_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("problem_sheets.id", ondelete="CASCADE"))
    problem_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("problems.id", ondelete="RESTRICT"))
    section_name: Mapped[str] = mapped_column(String(128), default="", server_default="")
    sort_order: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    note: Mapped[str] = mapped_column(String(512), default="", server_default="")


class BlogPost(Base):
    __tablename__ = "blog_posts"
    __table_args__ = (
        CheckConstraint("visibility IN ('public','team','private','draft')", name="chk_blog_post_visibility"),
        Index("ix_blog_posts_feed", "visibility", "is_pinned", "published_at"),
        Index("ix_blog_posts_author_visibility", "author_id", "visibility", "updated_at"),
        Index("ix_blog_posts_plaza_feed", "visibility", "show_in_plaza", "plaza_hidden", "is_pinned", "published_at"),
        Index("ix_blog_posts_author_pinned", "author_id", "author_pinned", "published_at"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    slug: Mapped[str] = mapped_column(String(160), unique=True, index=True)
    author_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(256))
    summary: Mapped[str] = mapped_column(String(600), default="", server_default="")
    summary_confirmed: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"), nullable=False)
    summary_is_auto: Mapped[bool] = mapped_column(default=False, server_default="false")
    content_md: Mapped[str] = mapped_column(Text, default="", server_default="")
    cover_url: Mapped[str | None] = mapped_column(String(512))
    category: Mapped[str] = mapped_column(String(64), default="算法笔记", server_default="算法笔记", index=True)
    series_name: Mapped[str | None] = mapped_column(String(128), index=True)
    tags_json: Mapped[list[str]] = mapped_column(JSONB, default=list, server_default="[]")
    visibility: Mapped[str] = mapped_column(String(16), default="public", server_default="public")
    is_pinned: Mapped[bool] = mapped_column(default=False, server_default="false")
    is_featured: Mapped[bool] = mapped_column(default=False, server_default="false")
    author_pinned: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"), nullable=False)
    show_in_plaza: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text("true"), nullable=False)
    plaza_hidden: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"), nullable=False)
    comments_enabled: Mapped[bool] = mapped_column(default=True, server_default="true")
    password_hash: Mapped[str | None] = mapped_column(String(255))
    related_contest_slug: Mapped[str | None] = mapped_column(String(128))
    related_problem_url: Mapped[str | None] = mapped_column(String(512))
    word_count: Mapped[int] = mapped_column(default=0, server_default="0")
    reading_minutes: Mapped[int] = mapped_column(default=1, server_default="1")
    view_count: Mapped[int] = mapped_column(default=0, server_default="0")
    like_count: Mapped[int] = mapped_column(default=0, server_default="0")
    comment_count: Mapped[int] = mapped_column(default=0, server_default="0")
    bookmark_count: Mapped[int] = mapped_column(default=0, server_default="0")
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class BlogPostLike(Base):
    __tablename__ = "blog_post_likes"

    post_id: Mapped[int] = mapped_column(ForeignKey("blog_posts.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class BlogPostBookmark(Base):
    __tablename__ = "blog_post_bookmarks"

    post_id: Mapped[int] = mapped_column(ForeignKey("blog_posts.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class BlogComment(Base):
    __tablename__ = "blog_comments"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    post_id: Mapped[int] = mapped_column(ForeignKey("blog_posts.id", ondelete="CASCADE"), index=True)
    author_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    parent_id: Mapped[int | None] = mapped_column(ForeignKey("blog_comments.id", ondelete="CASCADE"), index=True)
    content: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class BlogApiToken(Base):
    __tablename__ = "blog_api_tokens"
    __table_args__ = (
        Index("ix_blog_api_tokens_user_active", "user_id", "revoked_at", "created_at"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(64))
    token_prefix: Mapped[str] = mapped_column(String(20))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    token_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    token_version: Mapped[int] = mapped_column(Integer, server_default="0")
    scopes_json: Mapped[list[str]] = mapped_column(
        JSONB, server_default=text("""'["blog:read","blog:write","media:write"]'::jsonb""")
    )
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class BlogImage(Base):
    __tablename__ = "blog_images"
    __table_args__ = (Index("ix_blog_images_uploader_sha256", "uploader_id", "sha256"),)

    sha256: Mapped[str] = mapped_column(String(64), nullable=False)

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    uploader_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    content_type: Mapped[str] = mapped_column(String(32))
    filename: Mapped[str] = mapped_column(String(255))
    size_bytes: Mapped[int]
    data: Mapped[bytes] = mapped_column(LargeBinary)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class BlogProfile(Base):
    __tablename__ = "blog_profiles"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    nickname: Mapped[str | None] = mapped_column(String(64))
    site_title: Mapped[str | None] = mapped_column(String(128))
    site_subtitle: Mapped[str | None] = mapped_column(String(256))
    bio: Mapped[str] = mapped_column(String(300), default="", server_default="")
    about_md: Mapped[str] = mapped_column(Text, default="", server_default="")
    hero_cover_url: Mapped[str | None] = mapped_column(String(512))
    social_links_json: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}")
    theme_config_json: Mapped[dict] = mapped_column(JSONB, default=dict, server_default="{}")
    playlist_json: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]")
    bangumi_json: Mapped[list] = mapped_column(JSONB, default=list, server_default="[]")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class BlogMoment(Base):
    __tablename__ = "blog_moments"
    __table_args__ = (
        CheckConstraint("visibility IN ('public','team','private')", name="chk_blog_moment_visibility"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    author_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    content: Mapped[str] = mapped_column(Text)
    images_json: Mapped[list[str]] = mapped_column(JSONB, default=list, server_default="[]")
    tags_json: Mapped[list[str]] = mapped_column(JSONB, default=list, server_default="[]")
    mood: Mapped[str | None] = mapped_column(String(32))
    visibility: Mapped[str] = mapped_column(String(16), default="public", server_default="public")
    like_count: Mapped[int] = mapped_column(default=0, server_default="0")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class BlogMomentLike(Base):
    __tablename__ = "blog_moment_likes"

    moment_id: Mapped[int] = mapped_column(ForeignKey("blog_moments.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class BlogSiteSettings(Base):
    __tablename__ = "blog_site_settings"
    __table_args__ = (
        CheckConstraint("broadcast_level IN ('info','tip','warning')", name="chk_blog_site_broadcast_level"),
        CheckConstraint("festival_mode IN ('none','christmas','spring','sakura-fest')", name="chk_blog_site_festival_mode"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    site_title: Mapped[str] = mapped_column(String(128), default="USST XCPC 博客园", server_default="USST XCPC 博客园")
    site_subtitle: Mapped[str] = mapped_column(
        String(256), default="记录每一道 AC 与每一次成长", server_default="记录每一道 AC 与每一次成长"
    )
    hero_cover_url: Mapped[str | None] = mapped_column(String(512))
    footer_copyright: Mapped[str] = mapped_column(String(160), default="© USST XCPC", server_default="© USST XCPC")
    footer_note: Mapped[str] = mapped_column(
        String(256), default="USST XCPC Blog Garden", server_default="USST XCPC Blog Garden"
    )
    broadcast_enabled: Mapped[bool] = mapped_column(default=False, server_default="false")
    broadcast_title: Mapped[str] = mapped_column(String(128), default="", server_default="")
    broadcast_content: Mapped[str] = mapped_column(String(1000), default="", server_default="")
    broadcast_level: Mapped[str] = mapped_column(String(16), default="info", server_default="info")
    broadcast_version: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    broadcast_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    comments_enabled: Mapped[bool] = mapped_column(default=True, server_default="true")
    festival_mode: Mapped[str] = mapped_column(String(32), default="none", server_default="none")
    analytics_enabled: Mapped[bool] = mapped_column(default=True, server_default="true")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class BlogCategory(Base):
    __tablename__ = "blog_categories"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    name: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    slug: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    description: Mapped[str] = mapped_column(String(256), default="", server_default="")
    color: Mapped[str] = mapped_column(String(16), default="#e9546b", server_default="#e9546b")
    sort_order: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    is_enabled: Mapped[bool] = mapped_column(default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class BlogNotification(Base):
    __tablename__ = "blog_notifications"
    __table_args__ = (
        Index("ix_blog_notifications_recipient_unread", "recipient_id", "is_read", "created_at"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    recipient_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    actor_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(32))
    post_id: Mapped[int] = mapped_column(ForeignKey("blog_posts.id", ondelete="CASCADE"))
    comment_id: Mapped[int | None] = mapped_column(ForeignKey("blog_comments.id", ondelete="CASCADE"))
    excerpt: Mapped[str] = mapped_column(String(200), default="", server_default="")
    is_read: Mapped[bool] = mapped_column(default=False, server_default="false")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class BlogDailyAnalytics(Base):
    __tablename__ = "blog_daily_analytics"

    day: Mapped[date] = mapped_column(Date, primary_key=True)
    path_key: Mapped[str] = mapped_column(String(128), primary_key=True)
    hits: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
