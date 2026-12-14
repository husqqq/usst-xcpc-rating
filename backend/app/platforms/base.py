"""Abstract interface and registry for external competitive programming platforms."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any


@dataclass
class PlatformRatingResult:
    platform: str
    handle: str
    status: str  # 'ok' | 'not_found' | 'rate_limited' | 'error'
    current_rating: int | None = None
    max_rating: int | None = None
    rank_title: str | None = None
    history: list[dict[str, Any]] | None = None
    stats: dict[str, Any] | None = None
    error: str | None = None
    canonical_handle: str | None = None


class ExternalPlatformAdapter(ABC):
    """Contract for syncing ratings from an external OJ (Codeforces, AtCoder, etc.)."""

    platform_name: str = "base"

    @abstractmethod
    def fetch_one(self, handle: str, include_history: bool = True) -> PlatformRatingResult:
        """Verify and fetch rating data for a single handle."""

    def fetch_many(
        self, handles: list[str], include_history: bool = False
    ) -> dict[str, PlatformRatingResult]:
        """Fetch ratings for multiple handles (override for native batch APIs)."""
        return {h: self.fetch_one(h, include_history=include_history) for h in handles}


_PLATFORMS: dict[str, type[ExternalPlatformAdapter]] = {}


def register_platform_adapter(name: str, cls: type[ExternalPlatformAdapter]) -> None:
    _PLATFORMS[name.lower()] = cls


def get_platform_adapter(name: str, **kwargs: Any) -> ExternalPlatformAdapter:
    key = name.lower()
    if key not in _PLATFORMS:
        raise ValueError(f"Unsupported platform '{name}'. Supported: {sorted(_PLATFORMS)}")
    return _PLATFORMS[key](**kwargs)


def list_platforms() -> list[str]:
    return sorted(_PLATFORMS.keys())


def register_platform(cls: type[ExternalPlatformAdapter]) -> type[ExternalPlatformAdapter]:
    register_platform_adapter(cls.platform_name, cls)
    return cls
