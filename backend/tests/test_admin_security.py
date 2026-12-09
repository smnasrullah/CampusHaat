"""Admin console hardening (docs/superpowers/specs/2026-12-09-admin-console-design.md, section 1).

Every route under /admin answers 401 to a guest and 403 to every account type but admin."""
import re
import uuid

from fastapi.routing import APIRoute

from app.main import app
from tests.helpers import register

PREFIX = "/api/v1"


def _http_routes():
    """Every HTTP route with its full path. FastAPI 0.165 keeps included routers as `_IncludedRouter` entries in
    `app.routes`; their routes come from `effective_route_contexts()`."""
    for route in app.routes:
        if isinstance(route, APIRoute):
            yield route.path, route.methods
        elif hasattr(route, "effective_route_contexts"):
            for ctx in route.effective_route_contexts():
                if ctx.methods:
                    yield ctx.path, ctx.methods


def admin_routes_unfilled() -> list[tuple[str, str]]:
    return [
        (method, path)
        for path, methods in _http_routes()
        if path.startswith(f"{PREFIX}/admin")
        for method in sorted(methods - {"HEAD", "OPTIONS"})
    ]


def _fill(path: str) -> str:
    fixed = {"which": "front", "index": "0"}
    return re.sub(r"\{(\w+)(?::\w+)?\}", lambda m: fixed.get(m.group(1), str(uuid.uuid4())), path)


def admin_routes() -> list[tuple[str, str]]:
    """(method, path under /api/v1) for every admin route, path parameters filled in."""
    return [(method, _fill(path)[len(PREFIX):]) for method, path in admin_routes_unfilled()]


def test_admin_routes_are_registered_once():
    routes = admin_routes_unfilled()
    assert len(routes) == len(set(routes)), sorted({r for r in routes if routes.count(r) > 1})


async def test_no_one_but_an_admin_gets_in(client, totp_clock):
    others = [await register(client, totp_clock, account_type=t) for t in ("user", "delivery", "shop")]
    routes = admin_routes()
    assert len(routes) > 60
    holes = []
    for method, path in routes:
        r = await client.request(method, path)
        if r.status_code != 401:
            holes.append((method, path, "guest", r.status_code))
        for who in others:
            r = await client.request(method, path, headers=who["headers"])
            code = r.json().get("detail", {}).get("code") if r.headers.get("content-type", "").startswith("application/json") else None
            if r.status_code != 403 or code != "account_type_forbidden":
                holes.append((method, path, who["account_type"], r.status_code, code))
    assert holes == []


# ---------------------------------------------------------------- Task 2: IP allow-list and rate limits
def test_ip_in_unwraps_ipv4_mapped_addresses():
    from app.core.net import ip_in

    assert ip_in("::ffff:10.1.2.3", ["10.0.0.0/8"]) is True
    assert ip_in("10.1.2.3", ["10.0.0.0/8"]) is True
    assert ip_in("11.0.0.1", ["10.0.0.0/8"]) is False
    assert ip_in("unknown", ["10.0.0.0/8"]) is False


def test_a_bad_allow_list_entry_stops_startup():
    import pytest
    from pydantic import ValidationError

    from app.core.config import Settings

    with pytest.raises(ValidationError):
        Settings(admin_ip_allowlist=["10.0.0.0/33"])
    assert Settings(admin_ip_allowlist=["10.0.0.0/8", "2001:db8::/32"]).admin_ip_allowlist == ["10.0.0.0/8", "2001:db8::/32"]


def _code(r) -> str | None:
    return r.json()["detail"]["code"]


async def test_an_admin_outside_the_allow_list_is_refused(client, totp_clock, settings):
    from tests.helpers import PASSWORD, login, make_admin

    member = await register(client, totp_clock)
    admin = await make_admin(client, totp_clock)  # signs in last: this browser's cookie is the admin's
    settings(admin_ip_allowlist=["10.0.0.0/8"])  # the test client is 127.0.0.1
    for path in ("/admin/stats", "/admin/dashboard"):
        r = await client.get(path, headers=admin["headers"])
        assert (r.status_code, _code(r)) == (403, "admin_ip_not_allowed"), path
    # refresh rotates the admin's session: refused too (the cookie is this browser's admin session)
    r = await client.post("/auth/refresh")
    assert (r.status_code, _code(r)) == (403, "admin_ip_not_allowed")
    # a wrong password answers as before: the list is not revealed before both factors
    r = await client.post("/auth/login", json={"identifier": admin["email"], "password": PASSWORD + "x", "account_type": "admin"})
    assert r.status_code == 401 and _code(r) != "admin_ip_not_allowed"
    r = await client.post("/auth/login", json={"identifier": admin["email"], "password": PASSWORD, "account_type": "admin"})
    assert r.status_code == 200
    from tests.helpers import next_code

    r = await client.post("/auth/login/totp", json={"mfa_token": r.json()["mfa_token"], "code": next_code(totp_clock, admin["secret"])})
    assert (r.status_code, _code(r)) == (403, "admin_ip_not_allowed")
    # other account types are not affected
    await login(client, totp_clock, member)
    assert (await client.get("/me", headers=member["headers"])).status_code == 200


async def test_an_admin_inside_the_allow_list_gets_in(client, totp_clock, settings):
    from tests.helpers import login, make_admin

    admin = await make_admin(client, totp_clock)
    settings(admin_ip_allowlist=["127.0.0.0/8"])
    assert (await client.get("/admin/stats", headers=admin["headers"])).status_code == 200
    assert (await client.post("/auth/refresh")).status_code == 200
    await login(client, totp_clock, admin)
    settings(admin_ip_allowlist=[])
    assert (await client.get("/admin/stats", headers=admin["headers"])).status_code == 200


async def test_admin_requests_are_rate_limited(client, totp_clock, settings):
    from tests.helpers import make_admin

    admin = await make_admin(client, totp_clock)
    settings(rate_limit_enabled=True, admin_requests_per_minute=3)
    for _ in range(3):
        assert (await client.get("/admin/stats", headers=admin["headers"])).status_code == 200
    r = await client.get("/admin/stats", headers=admin["headers"])
    assert (r.status_code, _code(r)) == (429, "rate_limited")


async def test_exports_have_their_own_tighter_limit(client, totp_clock, settings):
    from tests.helpers import make_admin

    admin = await make_admin(client, totp_clock)
    settings(rate_limit_enabled=True, admin_exports_per_hour=1)
    assert (await client.get("/admin/payouts/due.csv", headers=admin["headers"])).status_code == 200
    r = await client.get("/admin/reconciliation.csv", headers=admin["headers"])
    assert (r.status_code, _code(r)) == (429, "rate_limited")


async def test_personal_data_reads_have_their_own_tighter_limit(client, totp_clock, settings):
    from tests.helpers import make_admin

    admin = await make_admin(client, totp_clock)
    member = await register(client, totp_clock)
    settings(rate_limit_enabled=True, admin_pii_reads_per_hour=1)
    path = f"/admin/users/{member['id']}/verification"
    assert (await client.get(path, headers=admin["headers"])).status_code == 200
    r = await client.get(path, headers=admin["headers"])
    assert (r.status_code, _code(r)) == (429, "rate_limited")
