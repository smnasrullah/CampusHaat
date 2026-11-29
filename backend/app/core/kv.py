"""Short-lived shared state: rate limits, OTP codes, attempt counters, cooldowns.

Two backends with the same contract (see tests/test_kv_contract.py):
- RedisBackend: used whenever REDIS_URL is set (required in production, so every worker sees the same counters).
- MemoryBackend: one process only; for tests and a quick local start.

Redis errors fail CLOSED: callers get a 503 `service_unavailable`, never an unchecked OTP or an unlimited endpoint.
"""
from __future__ import annotations

import math
import time
import uuid
from typing import Protocol

from app.core.config import get_settings
from app.core.errors import unavailable

PREFIX = "ch:"


def _clock() -> float:  # tests move this to fast-forward TTLs
    return time.time()


class KVBackend(Protocol):
    async def hit(self, key: str, limit: int, window: int) -> tuple[bool, int]:
        """Sliding window. Records a hit if under `limit` in the last `window` s. Returns (allowed, retry_after_s)."""

    async def incr(self, key: str, ttl: int) -> int:
        """Atomic +1; the TTL is set when the key is created."""

    async def get(self, key: str) -> str | None: ...

    async def set(self, key: str, value: str, ttl: int) -> None: ...

    async def set_nx(self, key: str, value: str, ttl: int) -> bool:
        """Set only if missing. True if this call created it."""

    async def ttl(self, key: str) -> int:
        """Seconds left, 0 if the key does not exist."""

    async def delete(self, *keys: str) -> None: ...

    async def close(self) -> None: ...


class MemoryBackend:
    def __init__(self) -> None:
        self._vals: dict[str, tuple[str, float]] = {}
        self._hits: dict[str, list[float]] = {}

    def reset(self) -> None:
        self._vals.clear()
        self._hits.clear()

    def _live(self, key: str) -> tuple[str, float] | None:
        item = self._vals.get(key)
        if item and item[1] <= _clock():
            del self._vals[key]
            return None
        return item

    async def hit(self, key: str, limit: int, window: int) -> tuple[bool, int]:
        now = _clock()
        q = [t for t in self._hits.get(key, []) if t > now - window]
        if len(q) >= limit:
            self._hits[key] = q
            return False, math.ceil(q[0] + window - now)
        q.append(now)
        self._hits[key] = q
        return True, 0

    async def incr(self, key: str, ttl: int) -> int:
        item = self._live(key)
        n = int(item[0]) + 1 if item else 1
        self._vals[key] = (str(n), item[1] if item else _clock() + ttl)
        return n

    async def get(self, key: str) -> str | None:
        item = self._live(key)
        return item[0] if item else None

    async def set(self, key: str, value: str, ttl: int) -> None:
        self._vals[key] = (value, _clock() + ttl)

    async def set_nx(self, key: str, value: str, ttl: int) -> bool:
        if self._live(key):
            return False
        await self.set(key, value, ttl)
        return True

    async def ttl(self, key: str) -> int:
        item = self._live(key)
        return max(0, math.ceil(item[1] - _clock())) if item else 0

    async def delete(self, *keys: str) -> None:
        for k in keys:
            self._vals.pop(k, None)
            self._hits.pop(k, None)

    async def close(self) -> None:
        return None


_HIT_LUA = """
local now, window, limit = tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
if redis.call('ZCARD', KEYS[1]) >= limit then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return {0, math.ceil(tonumber(oldest[2]) + window - now)}
end
redis.call('ZADD', KEYS[1], now, ARGV[4])
redis.call('PEXPIRE', KEYS[1], math.ceil(window * 1000))
return {1, 0}
"""
_INCR_LUA = """
local v = redis.call('INCR', KEYS[1])
if v == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return v
"""


class RedisBackend:
    def __init__(self, url: str) -> None:
        import redis.asyncio as redis

        self._r = redis.from_url(url, decode_responses=True, socket_timeout=2, socket_connect_timeout=2)
        self._hit = self._r.register_script(_HIT_LUA)
        self._incr = self._r.register_script(_INCR_LUA)

    async def _do(self, coro):
        from redis.exceptions import RedisError

        try:
            return await coro
        except RedisError as e:
            import logging

            logging.getLogger("campushaat").error("redis unavailable: %s", type(e).__name__)
            raise unavailable() from e

    async def hit(self, key: str, limit: int, window: int) -> tuple[bool, int]:
        ok, retry = await self._do(self._hit(keys=[PREFIX + key], args=[_clock(), window, limit, uuid.uuid4().hex]))
        return bool(ok), int(retry)

    async def incr(self, key: str, ttl: int) -> int:
        return int(await self._do(self._incr(keys=[PREFIX + key], args=[ttl])))

    async def get(self, key: str) -> str | None:
        return await self._do(self._r.get(PREFIX + key))

    async def set(self, key: str, value: str, ttl: int) -> None:
        await self._do(self._r.set(PREFIX + key, value, ex=ttl))

    async def set_nx(self, key: str, value: str, ttl: int) -> bool:
        return bool(await self._do(self._r.set(PREFIX + key, value, ex=ttl, nx=True)))

    async def ttl(self, key: str) -> int:
        return max(0, int(await self._do(self._r.ttl(PREFIX + key))))

    async def delete(self, *keys: str) -> None:
        if keys:
            await self._do(self._r.delete(*(PREFIX + k for k in keys)))

    async def close(self) -> None:
        await self._r.aclose()


_backend: KVBackend | None = None
memory = MemoryBackend()  # the process-local instance (tests reset it between cases)


def get_kv() -> KVBackend:
    global _backend
    if _backend is None:
        url = get_settings().redis_url
        _backend = RedisBackend(url) if url else memory
    return _backend


def set_backend(backend: KVBackend | None) -> None:
    """Tests only: swap the backend (None = choose again from settings)."""
    global _backend
    _backend = backend


async def close() -> None:
    if _backend is not None and _backend is not memory:
        await _backend.close()
