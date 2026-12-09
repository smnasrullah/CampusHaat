"""Live fan-out to WebSocket clients, across any number of API workers, plus presence.

Every worker keeps its own sockets in a `Hub`. An event is published once to the broker; every worker receives it and
hands it to the sockets of the addressed users that are connected to *it*.

- RedisBroker: Redis pub/sub (one channel), used whenever REDIS_URL is set (required in production).
- MemoryBroker: one process only; tests and a quick local start.

Delivery is best effort on purpose: the database is the truth. If Redis is unreachable the request still succeeds,
and clients refetch when they reconnect or receive `resync`.
"""
from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from collections.abc import Iterable
from typing import Protocol

from app.core.config import get_settings
from app.core.errors import unavailable

log = logging.getLogger("campushaat.realtime")
CHANNEL = "ch:events"
QUEUE_SIZE = 200  # events waiting for one slow socket before it is dropped


class Connection:
    """One socket's outgoing queue: a slow reader can never hold up the others."""

    def __init__(self, user_id: uuid.UUID) -> None:
        self.id = uuid.uuid4().hex
        self.user_id = str(user_id)
        self.queue: asyncio.Queue[dict] = asyncio.Queue(maxsize=QUEUE_SIZE)
        self.overflowed = asyncio.Event()

    def offer(self, event: dict) -> None:
        try:
            self.queue.put_nowait(event)
        except asyncio.QueueFull:
            self.overflowed.set()  # the socket is closed; the client reconnects and refetches


class Hub:
    def __init__(self) -> None:
        self._by_user: dict[str, set[Connection]] = {}

    def add(self, conn: Connection, limit: int) -> bool:
        conns = self._by_user.setdefault(conn.user_id, set())
        if len(conns) >= limit:
            return False
        conns.add(conn)
        return True

    def remove(self, conn: Connection) -> None:
        conns = self._by_user.get(conn.user_id)
        if conns:
            conns.discard(conn)
            if not conns:
                del self._by_user[conn.user_id]

    def deliver(self, user_ids: Iterable[str], event: dict) -> None:
        for uid in user_ids:
            for conn in self._by_user.get(uid, ()):
                conn.offer(event)

    def deliver_all(self, event: dict) -> None:
        for conns in self._by_user.values():
            for conn in conns:
                conn.offer(event)


class Broker(Protocol):
    hub: Hub
    kind: str

    async def healthy(self) -> bool:
        """The fan-out backend answers (always true in memory)."""

    async def start(self) -> None:
        """Make sure this worker receives events (idempotent). Called before a socket is announced as ready."""

    async def publish(self, user_ids: Iterable[uuid.UUID | str], event: dict) -> None: ...

    async def presence_touch(self, user_id: str, conn_id: str) -> bool:
        """Mark the connection alive. True if the user was offline until now."""

    async def presence_drop(self, user_id: str, conn_id: str) -> bool:
        """Forget the connection. True if the user has no other connection anywhere."""

    async def online(self, user_ids: Iterable[str]) -> set[str]: ...

    async def close(self) -> None: ...


class MemoryBroker:
    kind = "memory"

    def __init__(self, hub: Hub | None = None) -> None:
        self.hub = hub or Hub()
        self._presence: dict[str, dict[str, float]] = {}

    async def start(self) -> None:
        return None

    async def healthy(self) -> bool:
        return True

    async def publish(self, user_ids: Iterable[uuid.UUID | str], event: dict) -> None:
        self.hub.deliver({str(u) for u in user_ids}, event)

    def _alive(self, user_id: str) -> dict[str, float]:
        now = time.time()
        live = {c: exp for c, exp in self._presence.get(user_id, {}).items() if exp > now}
        if live:
            self._presence[user_id] = live
        else:
            self._presence.pop(user_id, None)
        return live

    async def presence_touch(self, user_id: str, conn_id: str) -> bool:
        was_offline = not self._alive(user_id)
        self._presence.setdefault(user_id, {})[conn_id] = time.time() + get_settings().presence_ttl_seconds
        return was_offline

    async def presence_drop(self, user_id: str, conn_id: str) -> bool:
        self._presence.get(user_id, {}).pop(conn_id, None)
        return not self._alive(user_id)

    async def online(self, user_ids: Iterable[str]) -> set[str]:
        return {u for u in user_ids if self._alive(u)}

    async def close(self) -> None:
        self._presence.clear()


class RedisBroker:
    """Presence is a sorted set per user (member = connection, score = expiry), so a crashed worker's sockets
    disappear on their own."""

    kind = "redis"

    def __init__(self, url: str, hub: Hub | None = None, channel: str = CHANNEL) -> None:
        import redis.asyncio as redis

        self.hub = hub or Hub()
        self.channel = channel
        self._r = redis.from_url(url, decode_responses=True, socket_timeout=2, socket_connect_timeout=2)
        # the subscriber waits for messages, so it has its own client without a read timeout
        self._sub = redis.from_url(url, decode_responses=True, socket_connect_timeout=2, health_check_interval=15)
        self._task: asyncio.Task | None = None
        self._ready = asyncio.Event()

    async def start(self) -> None:
        if self._task is None or self._task.done():
            self._ready = asyncio.Event()
            self._task = asyncio.create_task(self._listen())
        try:
            await asyncio.wait_for(self._ready.wait(), 3)
        except TimeoutError as e:
            raise unavailable() from e

    async def _listen(self) -> None:
        delay, connected_before = 0.5, False
        while True:
            pubsub = self._sub.pubsub()
            try:
                await pubsub.subscribe(self.channel)
                while True:
                    msg = await pubsub.get_message(timeout=5.0)
                    if msg is None:
                        continue
                    if msg["type"] == "subscribe":
                        self._ready.set()
                        if connected_before:  # events may have been missed while disconnected
                            self.hub.deliver_all({"type": "resync"})
                        connected_before, delay = True, 0.5
                    elif msg["type"] == "message":
                        data = json.loads(msg["data"])
                        self.hub.deliver(data["u"], data["e"])
            except asyncio.CancelledError:
                raise
            except Exception as e:  # noqa: BLE001 - connection problems and bad payloads: log, reconnect
                self._ready.clear()
                log.error("redis subscriber failed: %s", type(e).__name__)
            finally:
                try:
                    await pubsub.aclose()
                except Exception:  # noqa: BLE001, S110 - already broken
                    pass
            await asyncio.sleep(delay)
            delay = min(delay * 2, 10)

    async def healthy(self) -> bool:
        """Redis answers a PING (one command: /health/realtime is for people and alerts, not a load balancer)."""
        return bool(await self._safe("ping", self._r.ping(), False))

    async def _safe(self, what: str, coro, default):
        from redis.exceptions import RedisError

        try:
            return await coro
        except RedisError as e:
            log.error("redis %s failed: %s", what, type(e).__name__)
            return default

    async def publish(self, user_ids: Iterable[uuid.UUID | str], event: dict) -> None:
        payload = json.dumps({"u": sorted({str(u) for u in user_ids}), "e": event}, ensure_ascii=False)
        await self._safe("publish", self._r.publish(self.channel, payload), 0)

    async def presence_touch(self, user_id: str, conn_id: str) -> bool:
        key, now, ttl = f"ch:presence:{user_id}", time.time(), get_settings().presence_ttl_seconds
        pipe = self._r.pipeline(transaction=True)
        pipe.zremrangebyscore(key, "-inf", now)
        pipe.zcard(key)
        pipe.zadd(key, {conn_id: now + ttl})
        pipe.expire(key, ttl)
        res = await self._safe("presence", pipe.execute(), None)
        return bool(res) and res[1] == 0

    async def presence_drop(self, user_id: str, conn_id: str) -> bool:
        key = f"ch:presence:{user_id}"
        pipe = self._r.pipeline(transaction=True)
        pipe.zrem(key, conn_id)
        pipe.zremrangebyscore(key, "-inf", time.time())
        pipe.zcard(key)
        res = await self._safe("presence", pipe.execute(), None)
        return bool(res) and res[2] == 0

    async def online(self, user_ids: Iterable[str]) -> set[str]:
        ids = list(user_ids)
        if not ids:
            return set()
        pipe = self._r.pipeline(transaction=False)
        now = time.time()
        for u in ids:
            pipe.zcount(f"ch:presence:{u}", now, "+inf")
        res = await self._safe("presence", pipe.execute(), [0] * len(ids))
        return {u for u, n in zip(ids, res, strict=True) if n}

    async def close(self) -> None:
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None
        await self._sub.aclose()
        await self._r.aclose()


_broker: Broker | None = None


def get_broker() -> Broker:
    global _broker
    if _broker is None:
        url = get_settings().redis_url
        _broker = RedisBroker(url) if url else MemoryBroker()
    return _broker


def set_broker(broker: Broker | None) -> None:
    """Tests only: swap the broker (None = choose again from settings)."""
    global _broker
    _broker = broker


async def close() -> None:
    if _broker is not None:
        await _broker.close()
