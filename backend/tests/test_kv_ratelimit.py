"""KV backends share one contract; rate limits use it; client IP is taken from trusted proxies only; Redis down = 503."""
import os
import uuid

import pytest
from starlette.requests import Request

from app.core import kv
from app.core.errors import AppError
from app.core.net import client_ip, rate_key_ip


def _backends():
    out = [pytest.param("memory", id="memory")]
    out.append(pytest.param("redis", id="redis", marks=pytest.mark.skipif(not os.environ.get("TEST_REDIS_URL"), reason="set TEST_REDIS_URL to run against a real Redis")))
    return out


@pytest.fixture(params=_backends())
async def backend(request, kv_clock):
    if request.param == "memory":
        b = kv.MemoryBackend()
        yield b
    else:
        b = kv.RedisBackend(os.environ["TEST_REDIS_URL"])
        yield b
        await b.close()


async def test_kv_contract(backend, kv_clock):
    k = f"t:{uuid.uuid4().hex}"
    # sliding window
    assert await backend.hit(k + ":rl", 2, 60) == (True, 0)
    assert await backend.hit(k + ":rl", 2, 60) == (True, 0)
    ok, retry = await backend.hit(k + ":rl", 2, 60)
    assert not ok and 0 < retry <= 60
    # counters, set/get, set_nx, ttl, delete
    assert [await backend.incr(k + ":n", 30) for _ in range(3)] == [1, 2, 3]
    assert 0 < await backend.ttl(k + ":n") <= 30
    await backend.set(k + ":v", "x", 30)
    assert await backend.get(k + ":v") == "x"
    assert await backend.set_nx(k + ":v", "y", 30) is False
    assert await backend.set_nx(k + ":w", "y", 30) is True
    await backend.delete(k + ":v", k + ":w", k + ":n")
    assert await backend.get(k + ":v") is None and await backend.ttl(k + ":n") == 0


async def test_memory_backend_expires_keys(kv_clock):
    b = kv.MemoryBackend()
    await b.set("a", "1", 10)
    ok1, _ = await b.hit("r", 1, 10)
    kv_clock["t"] += 11
    assert await b.get("a") is None and await b.ttl("a") == 0
    assert (await b.hit("r", 1, 10))[0] and ok1


async def test_redis_unreachable_fails_closed_with_503():
    b = kv.RedisBackend("redis://127.0.0.1:1/0")
    with pytest.raises(AppError) as e:
        await b.hit("x", 1, 1)
    assert e.value.status_code == 503 and e.value.detail["code"] == "service_unavailable"
    await b.close()


async def test_rate_limit_sets_retry_after(client, settings):
    settings(rate_limit_enabled=True)
    for _ in range(15):
        await client.post("/auth/login", json={"identifier": "nobody@example.com", "password": "x"})
    r = await client.post("/auth/login", json={"identifier": "nobody@example.com", "password": "x"})
    assert r.status_code == 429 and r.json()["detail"]["code"] == "rate_limited" and int(r.headers["retry-after"]) >= 1


def _req(peer: str, xff: str | None = None) -> Request:
    headers = [(b"x-forwarded-for", xff.encode())] if xff else []
    return Request({"type": "http", "client": (peer, 1234), "headers": headers, "method": "GET", "path": "/"})


def test_forwarded_for_is_ignored_from_untrusted_peers(settings):
    settings(trusted_proxies=[])
    assert client_ip(_req("203.0.113.9", "1.1.1.1")) == "203.0.113.9"


def test_forwarded_for_from_trusted_proxy_uses_rightmost_untrusted_hop(settings):
    settings(trusted_proxies=["172.16.0.0/12", "10.0.0.0/8"])
    # client spoofs "6.6.6.6"; nginx appends the real address; a second proxy appends nginx
    assert client_ip(_req("172.18.0.3", "6.6.6.6, 198.51.100.7, 10.0.0.2")) == "198.51.100.7"
    assert client_ip(_req("172.18.0.3", "not-an-ip")) == "172.18.0.3"
    assert client_ip(_req("172.18.0.3")) == "172.18.0.3"


def test_ipv6_clients_share_a_limit_per_64(settings):
    settings(trusted_proxies=[])
    a = rate_key_ip(_req("2001:db8:1:2::1"))
    b = rate_key_ip(_req("2001:db8:1:2:ffff::9"))
    c = rate_key_ip(_req("2001:db8:1:3::1"))
    assert a == b != c
