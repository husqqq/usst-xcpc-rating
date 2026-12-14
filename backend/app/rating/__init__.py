"""Pluggable rating engine package."""

from app.rating.base import (
    ContestReplayInput,
    ContestStandingInput,
    RatingAlgorithm,
    RatingChangeOutput,
    get_rating_algorithm,
    list_rating_algorithms,
    register_rating_algorithm,
)
from app.rating.elo_mmr import EloMMRAlgorithm

# Register default built-in algorithms
register_rating_algorithm("elo_mmr", EloMMRAlgorithm)

__all__ = [
    "ContestReplayInput",
    "ContestStandingInput",
    "EloMMRAlgorithm",
    "RatingAlgorithm",
    "RatingChangeOutput",
    "get_rating_algorithm",
    "list_rating_algorithms",
    "register_rating_algorithm",
]
