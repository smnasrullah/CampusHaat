"""Races found by the Phase 10 security audit (docs/SECURITY-AUDIT.md), fired truly concurrently. PostgreSQL only:
TEST_DATABASE_URL=postgresql+asyncpg://t:t@localhost:55432/ttest pytest tests/test_security_concurrency.py"""
import asyncio
import uuid

import pytest
from sqlalchemy import delete, func, select, text, update

from app.core.db import SessionLocal, engine
from app.models import AuditLog, KycSubmission, Listing, Order, User
from tests import helpers as h
from tests import money_flow as m

pytestmark = [
    pytest.mark.postgres,
    pytest.mark.skipif(engine.dialect.name != "postgresql", reason="needs TEST_DATABASE_URL (PostgreSQL row locks)"),
]
N = 8


def codes(responses):
    return sorted(r.status_code for r in responses)


async def _user(user_id: str) -> User:
    async with SessionLocal() as db:
        return (await db.execute(select(User).where(User.id == uuid.UUID(user_id)))).scalar_one()


async def _mfa(client, u) -> str:
    return (await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD})).json()["mfa_token"]


async def test_sa02_parallel_wrong_passwords_still_lock(client, totp_clock):
    u = await h.register(client, totp_clock)
    await asyncio.gather(*(client.post("/auth/login", json={"identifier": u["email"], "password": "Wrong-Guess-1"}) for _ in range(N)))
    assert (await _user(u["id"])).locked_until is not None


async def test_sa02_one_totp_code_opens_one_session(client, totp_clock):
    u = await h.register(client, totp_clock)
    tokens = [await _mfa(client, u) for _ in range(N)]
    code = h.next_code(totp_clock, u["secret"])
    rs = await asyncio.gather(*(client.post("/auth/login/totp", json={"mfa_token": t, "code": code}) for t in tokens))
    assert codes(rs).count(200) == 1, codes(rs)


async def test_sa02_a_backup_code_is_single_use_under_concurrency(client, totp_clock):
    u = await h.register(client, totp_clock)
    tokens = [await _mfa(client, u) for _ in range(N)]
    rs = await asyncio.gather(*(client.post("/auth/login/totp", json={"mfa_token": t, "code": u["backup_codes"][0]}) for t in tokens))
    assert codes(rs).count(200) == 1, codes(rs)


async def test_sa03_concurrent_orders_never_oversell(client, totp_clock):
    w = await m.world(client, totp_clock)  # the listing has 2 in stock
    body = {"items": [{"listing_id": w["listing"]["id"], "quantity": 1}], "fulfillment": "pickup", "item_payment_method": "cod"}
    rs = await asyncio.gather(*(client.post("/orders", headers=w["buyer"]["headers"], json=body) for _ in range(N)))
    assert codes(rs) == [201] * 2 + [400] * (N - 2), codes(rs)
    async with SessionLocal() as db:
        assert (await db.execute(select(Listing.quantity).where(Listing.id == uuid.UUID(w["listing"]["id"])))).scalar_one() == 0
        assert (await db.execute(select(func.count()).select_from(Order))).scalar_one() == 2


async def test_sa03_concurrent_cancellations_return_all_the_stock(client, totp_clock):
    w = await m.world(client, totp_clock)
    body = {"items": [{"listing_id": w["listing"]["id"], "quantity": 1}], "fulfillment": "pickup", "item_payment_method": "cod"}
    ids = [(await client.post("/orders", headers=w["buyer"]["headers"], json=body)).json()["id"] for _ in range(2)]
    rs = await asyncio.gather(*(client.post(f"/orders/{i}/cancel", headers=w["buyer"]["headers"], json={}) for i in ids))
    assert codes(rs) == [200, 200]
    async with SessionLocal() as db:
        assert (await db.execute(select(Listing.quantity).where(Listing.id == uuid.UUID(w["listing"]["id"])))).scalar_one() == 2


async def test_sa08_one_refresh_token_cannot_fork_a_session(client, totp_clock):
    await h.register(client, totp_clock)
    raw = client.cookies.get("ch_refresh")
    client.cookies.clear()
    rs = await asyncio.gather(*(client.post("/auth/refresh", headers={"Cookie": f"ch_refresh={raw}"}) for _ in range(N)))
    assert codes(rs) == [200] + [401] * (N - 1), codes(rs)


async def test_sa09_a_recovery_link_gets_one_try_even_in_parallel(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock)
    await h.verify_user(client, totp_clock, admin, u, nid="1990123456789")
    r = await client.post("/auth/recovery/start", json={"identifier": u["email"]})
    assert r.status_code == 202
    body = {"token": r.json()["recovery_token"], "nid_number": "1990123456789"}
    await asyncio.gather(*(client.post("/auth/recovery/verify", json=body | {"password": f"Wrong-Guess-{i}"}) for i in range(N)))
    async with SessionLocal() as db:
        tried = (await db.execute(select(func.count()).select_from(AuditLog).where(AuditLog.action == "recovery.factor_failed"))).scalar_one()
    assert tried == 1


async def test_sa13_one_nid_cannot_verify_two_accounts_in_parallel(client, totp_clock):
    # NIDs are for delivery and shop accounts only (Phase 19); a student account is refused before any NID check
    users = [await h.register(client, totp_clock, account_type="delivery") for _ in range(4)]
    rs = await asyncio.gather(*(h.submit_kyc(client, u, "1990123456789") for u in users))
    assert codes(rs) == [201, 409, 409, 409], [r.text for r in rs]
    async with SessionLocal() as db:
        assert (await db.execute(select(func.count()).select_from(KycSubmission))).scalar_one() == 1


@pytest.mark.parametrize("statement", ["update", "delete", "truncate"])
async def test_sa15_audit_rows_cannot_be_changed_in_the_database(client, totp_clock, statement):
    from sqlalchemy.exc import DBAPIError

    await h.register(client, totp_clock)
    run = {"update": update(AuditLog).values(action="nothing.happened"), "delete": delete(AuditLog), "truncate": text("TRUNCATE audit_logs")}[statement]
    async with SessionLocal() as db:
        with pytest.raises(DBAPIError, match="append-only"):
            await db.execute(run)


async def test_sa24_a_courier_cannot_withdraw_an_offer_that_is_being_selected(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await m.open_for_offers(client, w)
    off = await m.offer(client, w, oid, "60")
    a, b = await asyncio.gather(
        client.post(f"/orders/{oid}/offers/{off}/select", headers=w["buyer"]["headers"]),
        client.delete(f"/delivery/offers/{off}", headers=w["courier"]["headers"]),
    )
    assert not (a.status_code == 200 and b.status_code == 204), "selected and withdrawn at once"
