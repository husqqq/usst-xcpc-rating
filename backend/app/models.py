"""PostgreSQL ORM models with JSONB extensibility and student_id unique identity."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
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
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(16), nullable=False, default="member")
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    cf_handle: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    atcoder_handle: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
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


class Season(Base):
    __tablename__ = "seasons"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    name: Mapped[str] = mapped_column(String(128), unique=True, nullable=False)
    is_current: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    initial_rating: Mapped[int] = mapped_column(Integer, nullable=False, default=1400)
    algorithm: Mapped[str] = mapped_column(String(32), nullable=False, default="elo_mmr")
    algorithm_config: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False, default=dict)
    replay_status: Mapped[str] = mapped_column(String(16), nullable=False, default="idle")
    replay_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    replay_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)

    contests: Mapped[list[Contest]] = relationship(back_populates="season")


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
