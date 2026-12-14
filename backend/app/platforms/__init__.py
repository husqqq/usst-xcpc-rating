"""Pluggable external OJ platform rating adapters."""

from app.platforms.atcoder import AtCoderAdapter
from app.platforms.base import (
    ExternalPlatformAdapter,
    PlatformRatingResult,
    get_platform_adapter,
    list_platforms,
    register_platform_adapter,
)
from app.platforms.codeforces import CodeforcesAdapter
from app.platforms.nowcoder import NowCoderAdapter

register_platform_adapter("codeforces", CodeforcesAdapter)
register_platform_adapter("atcoder", AtCoderAdapter)

__all__ = [
    "AtCoderAdapter",
    "CodeforcesAdapter",
    "NowCoderAdapter",
    "ExternalPlatformAdapter",
    "PlatformRatingResult",
    "get_platform_adapter",
    "list_platforms",
    "register_platform_adapter",
]
