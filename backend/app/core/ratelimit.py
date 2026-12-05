"""Sliding-window rate limits on the shared KV store (Redis in production, memory in tests).

`RateLimit(times, seconds, scope)` is a FastAPI dependency keyed on the client IP.
`check_limit(...)` is the same thing for any other key, e.g. the blind index of an email or phone.
Both honour RATE_LIMIT_ENABLED, except `check_limit(..., always=True)`. Abuse limits that must never be switched off
(code attempts per token, email OTP send limits) are counted on the KV store directly and do not.
"""
from fastapi import Request

from app.core import kv
from app.core.config import get_settings
from app.core.errors import too_many
from app.core.net import rate_key_ip


def reset_rate_limits() -> None:
    """Tests: forget every counter in the in-memory store."""
    kv.memory.reset()


async def check_limit(scope: str, key: str, times: int, seconds: int, *, always: bool = False) -> None:
    if not always and not get_settings().rate_limit_enabled:
        return
    allowed, retry = await kv.get_kv().hit(f"rl:{scope}:{key}", times, seconds)
    if not allowed:
        raise too_many("rate_limited", "Too many attempts, slow down.", retry_after=retry)


class RateLimit:
    def __init__(self, times: int, seconds: int, scope: str = ""):
        self.times, self.seconds, self.scope = times, seconds, scope

    async def __call__(self, request: Request) -> None:
        await check_limit(self.scope or request.url.path, rate_key_ip(request), self.times, self.seconds)
