"""The client's address behind Vercel and Render (docs/06-SECURITY.md "Client address"). Without these settings every
request reached the API from the proxy's address and all users shared one rate-limit bucket.

- Through Vercel's /api rewrite: Vercel adds ORIGIN_SECRET in x-origin-secret (its `set` replaces anything a visitor
  sent) and writes the visitor's address into x-vercel-forwarded-for. Only with the right secret is that trusted.
- Straight to Render (the live socket, or anyone calling the API host): Cloudflare overwrites cf-connecting-ip.
- Neither configured: the old behaviour (the peer, or TRUSTED_PROXIES)."""
from starlette.requests import Request
from starlette.websockets import WebSocket

from app.core.config import Settings
from app.core.net import client_ip, rate_key_ip

SECRET = "s" * 40
RENDER = {"client_ip_header": "cf-connecting-ip", "edge_secret": SECRET}


def req(peer: str = "10.0.0.5", **headers: str) -> Request:
    raw = [(k.replace("_", "-").encode(), v.encode()) for k, v in headers.items()]
    return Request({"type": "http", "client": (peer, 1234), "headers": raw, "method": "GET", "path": "/"})


def test_through_vercel_with_the_secret_the_visitor_address_is_used(settings):
    settings(**RENDER)
    r = req(x_origin_secret=SECRET, x_vercel_forwarded_for="198.51.100.7", cf_connecting_ip="76.76.21.9")
    assert client_ip(r) == "198.51.100.7"


def test_two_visitors_behind_vercel_get_two_buckets(settings):
    settings(**RENDER)
    a = req(x_origin_secret=SECRET, x_vercel_forwarded_for="198.51.100.7", cf_connecting_ip="76.76.21.9")
    b = req(x_origin_secret=SECRET, x_vercel_forwarded_for="203.0.113.50", cf_connecting_ip="76.76.21.9")
    assert rate_key_ip(a) != rate_key_ip(b)


def test_a_wrong_or_missing_secret_never_trusts_the_vercel_header(settings):
    settings(**RENDER)
    for secret in ("wrong", "", SECRET[:-1], SECRET + "x"):
        r = req(x_origin_secret=secret, x_vercel_forwarded_for="6.6.6.6", cf_connecting_ip="203.0.113.9")
        assert client_ip(r) == "203.0.113.9", secret
    assert client_ip(req(x_vercel_forwarded_for="6.6.6.6", cf_connecting_ip="203.0.113.9")) == "203.0.113.9"


def test_no_edge_secret_configured_means_the_vercel_header_is_ignored_even_if_sent(settings):
    settings(client_ip_header="cf-connecting-ip", edge_secret="")
    assert client_ip(req(x_origin_secret="", x_vercel_forwarded_for="6.6.6.6", cf_connecting_ip="203.0.113.9")) == "203.0.113.9"


def test_straight_to_render_cloudflare_header_wins_over_a_spoofed_forwarded_for(settings):
    settings(**RENDER)
    assert client_ip(req(x_forwarded_for="6.6.6.6", cf_connecting_ip="203.0.113.9")) == "203.0.113.9"


def test_garbage_in_a_header_falls_back_to_the_next_source(settings):
    settings(**RENDER)
    assert client_ip(req(x_origin_secret=SECRET, x_vercel_forwarded_for="not-an-ip", cf_connecting_ip="203.0.113.9")) == "203.0.113.9"
    assert client_ip(req(cf_connecting_ip="drop table")) == "10.0.0.5"


def test_a_list_in_the_vercel_header_takes_the_entry_vercel_wrote_last(settings):
    settings(**RENDER)
    assert client_ip(req(x_origin_secret=SECRET, x_vercel_forwarded_for="6.6.6.6, 198.51.100.7")) == "198.51.100.7"


def test_nothing_configured_keeps_the_old_behaviour(settings):
    settings(client_ip_header="", edge_secret="", trusted_proxies=[])
    assert client_ip(req("203.0.113.9", cf_connecting_ip="6.6.6.6", x_origin_secret="x", x_vercel_forwarded_for="6.6.6.6")) == "203.0.113.9"


def test_the_live_socket_uses_the_same_rules(settings):
    settings(**RENDER)
    ws = WebSocket({"type": "websocket", "client": ("10.0.0.5", 1), "headers": [(b"cf-connecting-ip", b"203.0.113.9")], "path": "/"},
                   receive=None, send=None)
    assert client_ip(ws) == "203.0.113.9"


def test_production_refuses_a_short_edge_secret():
    s = Settings(env="production", edge_secret="short")
    assert any("EDGE_SECRET" in p for p in s.production_problems())
    assert not any("EDGE_SECRET" in p for p in Settings(env="production", edge_secret=SECRET).production_problems())
    assert not any("EDGE_SECRET" in p for p in Settings(env="production").production_problems())  # optional
