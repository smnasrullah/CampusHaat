"""Races on money endpoints, fired truly concurrently (asyncio.gather -> separate DB connections) on PostgreSQL.

SQLite serialises everything and has no row locks, so these only run with TEST_DATABASE_URL set to a throwaway
PostgreSQL:  TEST_DATABASE_URL=postgresql+asyncpg://t:t@localhost:55432/ttest pytest tests/test_money_concurrency.py
"""
import asyncio

import pytest
from sqlalchemy import func, select

from app.core.db import SessionLocal, engine
from app.models import DeliveryOffer, LedgerTransaction, Order, Payout
from app.models.enums import LedgerTxnKind, OfferStatus
from tests import helpers as h
from tests import money_flow as m

pytestmark = [
    pytest.mark.postgres,
    pytest.mark.skipif(engine.dialect.name != "postgresql", reason="needs TEST_DATABASE_URL (PostgreSQL row locks)"),
]
N = 6


def codes(responses):
    return sorted(r.status_code for r in responses)


async def count(model, *where) -> int:
    async with SessionLocal() as db:
        return (await db.execute(select(func.count()).select_from(model).where(*where))).scalar_one()


async def test_concurrent_select_offer_assigns_exactly_one_courier(client, totp_clock):
    w = await m.world(client, totp_clock)
    couriers = [w["courier"]] + [await h.make_courier(client, totp_clock, w["admin"], i, ["Dhaka"]) for i in range(2, N + 1)]
    oid = await m.open_for_offers(client, w)
    offers = [await m.offer(client, w, oid, str(40 + i), c) for i, c in enumerate(couriers)]

    rs = await asyncio.gather(*(client.post(f"/orders/{oid}/offers/{o}/select", headers=w["buyer"]["headers"]) for o in offers))
    assert codes(rs) == [200] + [400] * (N - 1), [r.text for r in rs]
    winner = next(r.json() for r in rs if r.status_code == 200)
    async with SessionLocal() as db:
        order = (await db.execute(select(Order).where(Order.id == winner["id"]))).scalar_one()
        selected = (await db.execute(select(DeliveryOffer).where(DeliveryOffer.order_id == order.id, DeliveryOffer.status == OfferStatus.SELECTED))).scalars().all()
    assert len(selected) == 1 and selected[0].courier_id == order.courier_id and order.delivery_fee == selected[0].fee


async def test_concurrent_verify_pays_in_once(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w, fee="75")
    pay = await m.submit_payment(client, w, oid)
    rs = await asyncio.gather(*(client.post(f"/admin/payments/{pay['id']}/verify", headers=h.ik(w["admin"]["headers"])) for _ in range(N)))
    assert codes(rs) == [200] + [400] * (N - 1), [r.text for r in rs]
    assert await count(LedgerTransaction, LedgerTxnKind.PAYMENT == LedgerTransaction.kind) == 1
    assert (await m.recon(client, w))["escrow_balance"] == "75.00"


async def test_concurrent_payment_submissions_with_one_trx_id(client, totp_clock):
    """Same TrxID on two different orders at the same moment: only one can ever be accepted."""
    w = await m.world(client, totp_clock)
    oids = [await m.awaiting_payment(client, w) for _ in range(2)]
    trx = m.trx()
    body = {"method": "bkash", "sender_number": "01712345678", "trx_id": trx}
    rs = await asyncio.gather(*(client.post(f"/orders/{o}/fee-payment", headers=h.ik(w["buyer"]["headers"]), json=body) for o in oids))
    assert codes(rs) == [201, 400], [r.text for r in rs]


async def test_concurrent_payouts_never_overdraw(client, totp_clock, settings):
    from decimal import Decimal

    settings(payout_minimum=Decimal("10"))
    w = await m.world(client, totp_clock)
    await m.completed(client, w, fee="90")
    await m.set_wallet(client, totp_clock, w["courier"])
    body = {"payee_id": w["courier"]["id"], "payee_kind": "courier", "amount": "60.00"}
    rs = await asyncio.gather(*(client.post("/admin/payouts", headers=h.ik(w["admin"]["headers"]), json=body | {"trx_id": m.trx("NG")}) for _ in range(N)))
    assert codes(rs) == [201] + [400] * (N - 1), [r.text for r in rs]  # 60 + 60 > 90: only one fits
    assert await count(Payout) == 1
    assert (await m.wallet(client, w["courier"]))["courier_balance"] == "30.00"


async def test_concurrent_retries_with_one_idempotency_key(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w)
    key = h.ik(w["buyer"]["headers"])
    body = {"method": "nagad", "sender_number": "01712345678", "trx_id": m.trx("NG")}
    rs = await asyncio.gather(*(client.post(f"/orders/{oid}/fee-payment", headers=key, json=body) for _ in range(N)))
    # one does the work; the rest either wait and replay it, or are told it is in progress -- never a second payment
    assert all(r.status_code in (201, 409) for r in rs) and sum(r.status_code == 201 for r in rs) >= 1, [r.text for r in rs]
    assert len({r.json()["id"] for r in rs if r.status_code == 201}) == 1
    assert len((await client.get("/admin/payments", headers=w["admin"]["headers"])).json()) == 1


async def test_concurrent_refund_approval_settles_once(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid, _ = await m.delivered(client, w, method="escrow", fee="60")
    await client.post(f"/orders/{oid}/dispute", headers=w["buyer"]["headers"], json={"reason": "wrong edition"})
    rid = (await client.post(f"/admin/orders/{oid}/refunds", headers=h.ik(w["admin"]["headers"]),
                             json={"item_refund": "450", "fee_bearer": "seller", "reason": "wrong edition"})).json()["id"]
    rs = await asyncio.gather(*(client.post(f"/admin/refunds/{rid}/approve", headers=h.ik(w["admin"]["headers"])) for _ in range(N)))
    assert codes(rs) == [200] + [400] * (N - 1), [r.text for r in rs]
    assert await count(LedgerTransaction, LedgerTransaction.kind == LedgerTxnKind.REFUND_APPROVED) == 1
    # and a racing "complete" (resolve-dispute) cannot also release the same money
    r = await client.post(f"/admin/orders/{oid}/resolve-dispute", headers=h.ik(w["admin"]["headers"]), json={"reason": "no fault found"})
    assert r.status_code == 400
