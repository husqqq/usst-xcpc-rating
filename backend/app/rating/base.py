"""Abstract rating algorithm interface and plugin registry for extensibility."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class ContestStandingInput:
    user_id: int
    rank: int  # 1-based rank; equal ranks indicate ties


@dataclass(frozen=True)
class ContestReplayInput:
    contest_id: int
    timestamp_seconds: int
    weight: float
    standings: list[ContestStandingInput]
    scoring_mode: str = "icpc"


@dataclass(frozen=True)
class RatingChangeOutput:
    contest_id: int
    user_id: int
    rank: int
    old_rating: int
    new_rating: int
    delta: int
    perf_rating: int
    mu_after: float
    sig_after: float


class RatingAlgorithm(ABC):
    """Base contract for any full-season replay rating algorithm."""

    name: str = "base"

    def __init__(self, initial_rating: int = 1400, config: dict[str, Any] | None = None) -> None:
        self.initial_rating = float(initial_rating)
        self.config = config or {}

    @abstractmethod
    def replay_season(self, contests: list[ContestReplayInput]) -> list[RatingChangeOutput]:
        """Deterministically replay all contests in chronological order from scratch."""


_REGISTRY: dict[str, type[RatingAlgorithm]] = {}


def register_rating_algorithm(name: str, cls: type[RatingAlgorithm]) -> None:
    _REGISTRY[name] = cls


def get_rating_algorithm(
    name: str,
    initial_rating: int = 1400,
    config: dict[str, Any] | None = None,
) -> RatingAlgorithm:
    if name not in _REGISTRY:
        raise ValueError(f"Unknown rating algorithm '{name}'. Available: {sorted(_REGISTRY)}")
    return _REGISTRY[name](initial_rating=initial_rating, config=config)


def list_rating_algorithms() -> list[str]:
    return sorted(_REGISTRY.keys())
