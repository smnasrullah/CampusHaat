"""Admin console hardening (docs/superpowers/specs/2026-12-09-admin-console-design.md, section 1).

Every route under /admin answers 401 to a guest and 403 to every account type but admin."""
import re
import uuid
from datetime import timedelta

import pytest
from fastapi.routing import APIRoute
from pydantic import ValidationError
from sqlalchemy import select

from app.core.config import Settings
from app.core.db import SessionLocal
from app.core.deps import session_still_valid
from app.core.net import ip_in
from app.main import app
from app.models import UserSession
from app.models.base import utcnow
from tests.helpers import PASSWORD, login, make_admin, next_code, register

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
    assert ip_in("::ffff:10.1.2.3", ["10.0.0.0/8"]) is True
    assert ip_in("10.1.2.3", ["10.0.0.0/8"]) is True
    assert ip_in("11.0.0.1", ["10.0.0.0/8"]) is False
    assert ip_in("unknown", ["10.0.0.0/8"]) is False


def test_a_bad_allow_list_entry_stops_startup():
    with pytest.raises(ValidationError):
        Settings(admin_ip_allowlist=["10.0.0.0/33"])
    assert Settings(admin_ip_allowlist=["10.0.0.0/8", "2001:db8::/32"]).admin_ip_allowlist == ["10.0.0.0/8", "2001:db8::/32"]


def _code(r) -> str | None:
    return r.json()["detail"]["code"]


async def test_an_admin_outside_the_allow_list_is_refused(client, totp_clock, settings):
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
    r = await client.post("/auth/login/totp", json={"mfa_token": r.json()["mfa_token"], "code": next_code(totp_clock, admin["secret"])})
    assert (r.status_code, _code(r)) == (403, "admin_ip_not_allowed")
    # other account types are not affected
    await login(client, totp_clock, member)
    assert (await client.get("/me", headers=member["headers"])).status_code == 200


async def test_an_admin_inside_the_allow_list_gets_in(client, totp_clock, settings):
    admin = await make_admin(client, totp_clock)
    settings(admin_ip_allowlist=["127.0.0.0/8"])
    assert (await client.get("/admin/stats", headers=admin["headers"])).status_code == 200
    assert (await client.post("/auth/refresh")).status_code == 200
    await login(client, totp_clock, admin)
    settings(admin_ip_allowlist=[])
    assert (await client.get("/admin/stats", headers=admin["headers"])).status_code == 200


async def test_admin_requests_are_rate_limited(client, totp_clock, settings):
    admin = await make_admin(client, totp_clock)
    settings(rate_limit_enabled=True, admin_requests_per_minute=3)
    for _ in range(3):
        assert (await client.get("/admin/stats", headers=admin["headers"])).status_code == 200
    r = await client.get("/admin/stats", headers=admin["headers"])
    assert (r.status_code, _code(r)) == (429, "rate_limited")


async def test_exports_have_their_own_tighter_limit(client, totp_clock, settings):
    admin = await make_admin(client, totp_clock)
    settings(rate_limit_enabled=True, admin_exports_per_hour=1)
    assert (await client.get("/admin/payouts/due.csv", headers=admin["headers"])).status_code == 200
    r = await client.get("/admin/reconciliation.csv", headers=admin["headers"])
    assert (r.status_code, _code(r)) == (429, "rate_limited")


async def test_personal_data_reads_have_their_own_tighter_limit(client, totp_clock, settings):
    admin = await make_admin(client, totp_clock)
    member = await register(client, totp_clock)
    settings(rate_limit_enabled=True, admin_pii_reads_per_hour=1)
    path = f"/admin/users/{member['id']}/verification"
    assert (await client.get(path, headers=admin["headers"])).status_code == 200
    r = await client.get(path, headers=admin["headers"])
    assert (r.status_code, _code(r)) == (429, "rate_limited")


# ---------------------------------------------------------------- Task 3: admin sessions end
async def _age_sessions(user_id: str, *, created: timedelta | None = None, seen: timedelta | None = None) -> list:
    async with SessionLocal() as db:
        rows = (await db.execute(select(UserSession).where(UserSession.user_id == uuid.UUID(user_id)))).scalars().all()
        for s in rows:
            if created is not None:
                s.created_at = utcnow() - created
            if seen is not None:
                s.last_seen_at = utcnow() - seen
        await db.commit()
        return [(s.user_id, s.id) for s in rows]


async def _revoked_reasons(user_id: str) -> list:
    async with SessionLocal() as db:
        return list((await db.execute(select(UserSession.revoked_reason).where(UserSession.user_id == uuid.UUID(user_id)))).scalars())


async def test_an_admin_session_ends_after_12_hours(client, totp_clock):
    admin = await make_admin(client, totp_clock)
    ids = await _age_sessions(admin["id"], created=timedelta(hours=11, minutes=59))
    assert (await client.get("/admin/stats", headers=admin["headers"])).status_code == 200
    async with SessionLocal() as db:
        assert await session_still_valid(db, *ids[0]) is True
    ids = await _age_sessions(admin["id"], created=timedelta(hours=12, minutes=1))
    r = await client.get("/admin/stats", headers=admin["headers"])
    assert (r.status_code, _code(r)) == (401, "session_expired")
    async with SessionLocal() as db:
        assert await session_still_valid(db, *ids[0]) is False
    r = await client.post("/auth/refresh")
    assert (r.status_code, _code(r)) == (401, "session_expired")
    assert "admin_expired" in await _revoked_reasons(admin["id"])


async def test_an_admin_session_left_unused_cannot_be_renewed(client, totp_clock):
    admin = await make_admin(client, totp_clock)
    await _age_sessions(admin["id"], seen=timedelta(minutes=29))
    assert (await client.post("/auth/refresh")).status_code == 200
    await _age_sessions(admin["id"], seen=timedelta(minutes=31))
    r = await client.post("/auth/refresh")
    assert (r.status_code, _code(r)) == (401, "session_expired")
    assert "admin_idle" in await _revoked_reasons(admin["id"])
    assert (await client.get("/admin/stats", headers=admin["headers"])).status_code == 401


async def test_other_accounts_keep_long_sessions(client, totp_clock):
    member = await register(client, totp_clock)
    ids = await _age_sessions(member["id"], created=timedelta(hours=13), seen=timedelta(minutes=31))
    assert (await client.get("/me", headers=member["headers"])).status_code == 200
    async with SessionLocal() as db:
        assert await session_still_valid(db, *ids[0]) is True
    assert (await client.post("/auth/refresh")).status_code == 200


# ---------------------------------------------------------------- Task 4: acting on an admin needs the authenticator
async def _user_row(user_id: str):
    from app.models import User

    async with SessionLocal() as db:
        return (await db.execute(select(User).where(User.id == uuid.UUID(user_id)))).scalar_one()


async def _set_status(user_id: str, status) -> None:
    from app.models import User

    async with SessionLocal() as db:
        u = (await db.execute(select(User).where(User.id == uuid.UUID(user_id)))).scalar_one()
        u.status = status
        await db.commit()


async def _audit_actions(actor_id: str) -> list[str]:
    from app.models import AuditLog

    async with SessionLocal() as db:
        return list((await db.execute(select(AuditLog.action).where(AuditLog.actor_id == uuid.UUID(actor_id)))).scalars())


async def test_blocking_an_admin_needs_the_authenticator(client, totp_clock):
    from app.models.enums import AccountStatus

    a = await make_admin(client, totp_clock, n=9000)
    b = await make_admin(client, totp_clock, n=9001)
    path, body = f"/admin/users/{b['id']}/block", {"reason": "Left the team"}
    r = await client.post(path, json=body, headers=a["headers"])
    assert (r.status_code, _code(r)) == (403, "step_up_required")
    assert (await _user_row(b["id"])).status == AccountStatus.ACTIVE
    r = await client.post(path, json=body | {"totp_code": "000000"}, headers=a["headers"])
    assert (r.status_code, _code(r)) == (403, "invalid_code")
    assert (await _user_row(b["id"])).status == AccountStatus.ACTIVE
    assert (await _user_row(a["id"])).failed_logins == 1
    assert "admin.step_up_failed" in await _audit_actions(a["id"])
    r = await client.post(path, json=body | {"totp_code": next_code(totp_clock, a["secret"])}, headers=a["headers"])
    assert r.status_code == 200 and r.json()["status"] == "blocked"


@pytest.mark.parametrize("action,start", [("unblock", "BLOCKED"), ("reopen", "CLOSED")])
async def test_unblocking_or_reopening_an_admin_needs_the_authenticator(client, totp_clock, action, start):
    from app.models.enums import AccountStatus

    a = await make_admin(client, totp_clock, n=9000)
    b = await make_admin(client, totp_clock, n=9001)
    await _set_status(b["id"], AccountStatus[start])
    path = f"/admin/users/{b['id']}/{action}"
    r = await client.post(path, headers=a["headers"])
    assert (r.status_code, _code(r)) == (403, "step_up_required")
    r = await client.post(path, json={"totp_code": "000000"}, headers=a["headers"])
    assert (r.status_code, _code(r)) == (403, "invalid_code")
    assert (await _user_row(b["id"])).status == AccountStatus[start]
    r = await client.post(path, json={"totp_code": next_code(totp_clock, a["secret"])}, headers=a["headers"])
    assert r.status_code == 200 and (await _user_row(b["id"])).status == AccountStatus.ACTIVE


async def test_acting_on_other_accounts_needs_no_code(client, totp_clock):
    member = await register(client, totp_clock)
    a = await make_admin(client, totp_clock)
    r = await client.post(f"/admin/users/{member['id']}/block", json={"reason": "Spam listings"}, headers=a["headers"])
    assert r.status_code == 200
    assert (await client.post(f"/admin/users/{member['id']}/unblock", headers=a["headers"])).status_code == 200


# ---------------------------------------------------------------- Task 5: large payouts need the authenticator
async def test_large_payouts_need_the_authenticator(client, totp_clock, settings):
    from decimal import Decimal

    from app.models import Payout
    from tests import helpers as h
    from tests import money_flow as m

    settings(admin_payout_stepup_amount=Decimal("100"), payout_minimum=Decimal("50"))
    w = await m.world(client, totp_clock)
    admin, courier = w["admin"], w["courier"]
    await m.completed(client, w, fee="90")
    await m.completed(client, w, fee="90")
    await m.set_wallet(client, totp_clock, courier)
    assert (await m.wallet(client, courier))["courier_balance"] == "180.00"
    # the service checks again under the payee's ledger lock (two payouts racing past the route's check)
    from app.core.errors import AppError
    from app.models import User
    from app.models.enums import PayeeKind
    from app.services import payouts as payouts_svc

    async with SessionLocal() as db:
        actor = (await db.execute(select(User).where(User.id == uuid.UUID(admin["id"])))).scalar_one()
        with pytest.raises(AppError) as refused:
            await payouts_svc.record_payout(db, actor, uuid.UUID(courier["id"]), PayeeKind.COURIER, Decimal("120.00"), m.trx("BP"))
        assert refused.value.detail["code"] == "step_up_required"
        await db.rollback()

    def body(amount: str) -> dict:
        return {"payee_id": courier["id"], "payee_kind": "courier", "amount": amount, "trx_id": m.trx("BP")}

    assert (await client.post("/admin/payouts", headers=h.ik(admin["headers"]), json=body("60.00"))).status_code == 201
    # 60 already paid today + 60 reaches 100: the code is needed, nothing is recorded without it
    key, b = h.ik(admin["headers"]), body("60.00")
    r = await client.post("/admin/payouts", headers=key, json=b)
    assert (r.status_code, _code(r)) == (403, "step_up_required")
    assert (await m.wallet(client, courier))["courier_balance"] == "120.00"
    r = await client.post("/admin/payouts", headers=key, json=b | {"totp_code": "000000"})
    assert (r.status_code, _code(r)) == (403, "invalid_code")
    assert (await m.wallet(client, courier))["courier_balance"] == "120.00"
    code = next_code(totp_clock, admin["secret"])
    r1 = await client.post("/admin/payouts", headers=key, json=b | {"totp_code": code})
    assert r1.status_code == 201
    # the browser retries the very same request (code already used): the recorded payout is returned, not refused
    r2 = await client.post("/admin/payouts", headers=key, json=b | {"totp_code": code})
    assert r2.status_code == 201 and r2.json()["id"] == r1.json()["id"] and r2.headers["idempotent-replayed"] == "true"
    r3 = await client.post("/admin/payouts", headers=key, json=b | {"totp_code": next_code(totp_clock, admin["secret"])})
    assert r3.status_code == 201 and r3.json()["id"] == r1.json()["id"]
    async with SessionLocal() as db:
        payouts = (await db.execute(select(Payout))).scalars().all()
        assert len(payouts) == 2
        for p in payouts:  # a day later they no longer count
            p.paid_at = utcnow() - timedelta(hours=24, minutes=1)
        await db.commit()
    assert (await client.post("/admin/payouts", headers=h.ik(admin["headers"]), json=body("60.00"))).status_code == 201
    assert (await m.wallet(client, courier))["courier_balance"] == "0.00"


# ---------------------------------------------------------------- Task 8: export the audit log
def test_the_audit_log_has_no_write_routes():
    assert [r for r in admin_routes_unfilled() if "audit-logs" in r[1] and r[0] != "GET"] == []


async def test_the_audit_log_exports_what_the_filter_shows(client, totp_clock, settings):
    import csv
    import io
    import json

    member = await register(client, totp_clock)
    admin = await make_admin(client, totp_clock)
    r = await client.post(f"/admin/users/{member['id']}/block", json={"reason": "=HYPERLINK(\"x\")"}, headers=admin["headers"])
    assert r.status_code == 200
    assert (await client.get("/admin/stats", headers=admin["headers"])).status_code == 200
    settings(rate_limit_enabled=True, admin_exports_per_hour=1)
    r = await client.get("/admin/audit-logs.csv", params={"action": "admin.user_block"}, headers=admin["headers"])
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store"
    assert r.headers["content-type"].startswith("text/csv") and "attachment" in r.headers["content-disposition"]
    assert r.text.startswith("﻿")  # UTF-8 marker: spreadsheets show Bangla
    rows = list(csv.reader(io.StringIO(r.text.removeprefix("﻿"))))
    assert rows[0] == ["at", "actor_id", "action", "target", "ip", "meta"]
    assert [row[2] for row in rows[1:]] == ["admin.user_block"]
    assert rows[1][3] == f"user:{member['id']}" and rows[1][1] == admin["id"]
    assert json.loads(rows[1][5]) == {"reason": "=HYPERLINK(\"x\")"}  # JSON: starts with "{", never a formula
    assert "admin.audit_export" in await _audit_actions(admin["id"])
    r = await client.get("/admin/audit-logs.csv", headers=admin["headers"])  # exports have their own limit
    assert (r.status_code, _code(r)) == (429, "rate_limited")


# ---------------------------------------------------------------- final review fixes
async def test_the_allow_list_covers_every_route_an_admin_token_reaches(client, totp_clock, settings):
    admin = await make_admin(client, totp_clock)
    settings(admin_ip_allowlist=["10.0.0.0/8"])
    for method, path in (("GET", "/me"), ("POST", "/ws/ticket"), ("GET", f"/orders/{uuid.uuid4()}")):
        r = await client.request(method, path, headers=admin["headers"])
        assert (r.status_code, _code(r)) == (403, "admin_ip_not_allowed"), path


async def test_a_refused_admin_sign_in_is_audited(client, totp_clock, settings):
    from app.models import AuditLog

    admin = await make_admin(client, totp_clock)
    settings(admin_ip_allowlist=["10.0.0.0/8"])
    r = await client.post("/auth/login", json={"identifier": admin["email"], "password": PASSWORD, "account_type": "admin"})
    r = await client.post("/auth/login/totp", json={"mfa_token": r.json()["mfa_token"], "code": next_code(totp_clock, admin["secret"])})
    assert (r.status_code, _code(r)) == (403, "admin_ip_not_allowed")
    async with SessionLocal() as db:
        row = (await db.execute(select(AuditLog).where(AuditLog.action == "admin.ip_refused"))).scalar_one()
    assert str(row.actor_id) == admin["id"] and row.ip == "127.0.0.1"
