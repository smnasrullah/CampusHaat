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
