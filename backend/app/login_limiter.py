"""Process-local sliding window of failed logins per normalized account."""

from collections import deque
from dataclasses import dataclass, field
from math import ceil
from threading import Lock
from time import monotonic

from app.config import get_settings


@dataclass
class _Attempts:
    failures: deque[float] = field(default_factory=deque)
    locked_until: float = 0


_lock = Lock()
_accounts: dict[str, _Attempts] = {}
_next_cleanup = 0.0


def reset_login_rate_limiter() -> None:
    global _next_cleanup
    with _lock:
        _accounts.clear()
        _next_cleanup = 0.0


def clear_failures(username: str) -> None:
    with _lock:
        _accounts.pop(username.strip().lower(), None)


def lockout_remaining(username: str) -> int:
    if get_settings().login_max_failures <= 0:
        return 0
    with _lock:
        account = _accounts.get(username.strip().lower())
        return max(0, ceil(account.locked_until - monotonic())) if account else 0


def record_failure(username: str) -> None:
    global _next_cleanup
    settings = get_settings()
    if settings.login_max_failures <= 0:
        return
    with _lock:
        now = monotonic()
        cutoff = now - settings.login_window_seconds
        # Expire abandoned keys too, including attempts against unknown users.
        if now >= _next_cleanup:
            for key, state in list(_accounts.items()):
                if state.locked_until <= now and (not state.failures or state.failures[-1] <= cutoff):
                    del _accounts[key]
            _next_cleanup = now + 60
        account = _accounts.setdefault(username.strip().lower(), _Attempts())
        if account.locked_until > now:
            return
        while account.failures and account.failures[0] <= cutoff:
            account.failures.popleft()
        account.failures.append(now)
        if len(account.failures) >= settings.login_max_failures:
            account.locked_until = now + settings.login_lockout_seconds
            account.failures.clear()
