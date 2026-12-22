"""Gioi han tan suat va so luot chay dong thoi theo user cho AI Assistant."""

from __future__ import annotations

import math
import threading
import time
from collections import defaultdict, deque
from collections.abc import Callable

from . import config

_WINDOW_SECONDS = 60.0


class AssistantRateLimiter:
    """Sliding-window rate limiter + concurrent in-flight cap (thread-safe)."""

    def __init__(
        self,
        *,
        per_minute: int | None = None,
        max_concurrent: int | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._per_minute = per_minute
        self._max_concurrent = max_concurrent
        self._clock = clock
        self._lock = threading.Lock()
        self._timestamps: dict[str, deque[float]] = defaultdict(deque)
        self._in_flight: dict[str, int] = defaultdict(int)

    def acquire(self, user_key: str) -> tuple[bool, int | None, str | None]:
        """Thu cap 1 slot cho `user_key`.

        Tra ve `(allowed, retry_after_seconds, reason)`.
        `reason` la `"concurrent"` hoac `"rate_limit"` khi bi tu choi.
        """
        per_minute = config.ASSISTANT_RATE_LIMIT_PER_MINUTE if self._per_minute is None else self._per_minute
        max_concurrent = (
            config.ASSISTANT_MAX_CONCURRENT_PER_USER
            if self._max_concurrent is None
            else self._max_concurrent
        )
        now = self._clock()
        cutoff = now - _WINDOW_SECONDS

        with self._lock:
            window = self._timestamps[user_key]
            while window and window[0] <= cutoff:
                window.popleft()

            if max_concurrent > 0 and self._in_flight[user_key] >= max_concurrent:
                return False, 2, "concurrent"

            if per_minute > 0 and len(window) >= per_minute:
                retry_after = max(1, math.ceil(_WINDOW_SECONDS - (now - window[0])))
                return False, retry_after, "rate_limit"

            window.append(now)
            self._in_flight[user_key] += 1
            return True, None, None

    def release(self, user_key: str) -> None:
        with self._lock:
            current = self._in_flight.get(user_key, 0)
            if current <= 1:
                self._in_flight.pop(user_key, None)
            else:
                self._in_flight[user_key] = current - 1

    def reset(self) -> None:
        with self._lock:
            self._timestamps.clear()
            self._in_flight.clear()


default_rate_limiter = AssistantRateLimiter()
