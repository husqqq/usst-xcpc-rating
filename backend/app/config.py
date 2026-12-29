"""Application configuration powered by Pydantic Settings."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    log_level: str = "INFO"
    log_format: Literal["text", "json"] = "text"
    log_to_file: bool = True
    log_dir: str = "logs"
    log_rotation: str = "20 MB"
    log_retention: str = "14 days"
    log_error_retention: str = "30 days"

    @property
    def log_path(self) -> Path:
        return Path(__file__).resolve().parents[1] / self.log_dir

    database_url: str = (
        "postgresql+psycopg://usst_rating:usst_rating_pass@localhost:5432/usst_xcpc_rating"
    )
    jwt_secret_key: str = "change-me-to-a-long-random-secret-key"
    jwt_algorithm: str = "HS256"
    jwt_expire_hours: int = 168
    login_max_failures: int = 15
    login_window_seconds: int = 300
    login_lockout_seconds: int = 60

    # Sole super-admin bootstrap account
    admin_username: str = "admin"
    admin_password: str = "admin123456"
    admin_display_name: str = "USST XCPC 教练"

    # Initial season defaults
    default_season_name: str = "2026 秋季新生训练赛"
    default_initial_rating: int = 1400

    # External platform sync settings
    hydro_enabled: bool = False
    hydro_base_url: str = "http://10.16.2.20:8080"
    hydro_mongo_uri: str | None = None
    hydro_default_domain: str = "system"

    sync_enabled: bool = True
    sync_interval_hours: int = 6
    manual_sync_cooldown_seconds: int = 600
    outbound_proxy: str | None = None
    atcoder_revel_session: str | None = None
    blog_public_url: str = ""

    cors_origins: str = "http://localhost:5173,http://localhost:5174,http://127.0.0.1:5174,http://127.0.0.1:5173,http://localhost:3000,http://localhost:8080"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
