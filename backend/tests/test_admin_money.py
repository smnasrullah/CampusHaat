"""Phase 23-4 part 2: the admin's money screens (payment queue, order detail, payout reversal, reconciliation)."""
import pytest

from tests import helpers as h
from tests import money_flow as m


async def _queue(client, w) -> list[dict]:
    r = await client.get("/admin/payments", headers=w["admin"]["headers"])
    assert r.status_code == 200, r.text
    return r.json()


async def test_payment_queue_names_the_order_and_the_payer(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w)
    await m.submit_payment(client, w, oid)
    order = (await client.get(f"/orders/{oid}", headers=w["buyer"]["headers"])).json()
    me = (await client.get("/me", headers=w["buyer"]["headers"])).json()
    [row] = await _queue(client, w)
    assert row["order_no"] == order["order_no"]
    assert row["payer_name"] == me["full_name"]
    assert row["earlier_rejections"] == []


async def test_payment_queue_lists_this_orders_earlier_rejections(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w)
    first = await m.submit_payment(client, w, oid, trx_id="BKREJECT01")
    r = await client.post(f"/admin/payments/{first['id']}/reject", headers=h.ik(w["admin"]["headers"]), json={"reason": "TrxID not found"})
    assert r.status_code == 200, r.text
    await m.submit_payment(client, w, oid)
    [row] = await _queue(client, w)
    assert row["id"] != first["id"]
    assert [(x["trx_id"], x["reason"]) for x in row["earlier_rejections"]] == [("BKREJECT01", "TrxID not found")]
    assert row["earlier_rejections"][0]["at"]


async def test_payment_queue_costs_the_same_queries_for_one_or_three_rows(client, totp_clock, count_queries):
    w = await m.world(client, totp_clock)
    await m.submit_payment(client, w, await m.awaiting_payment(client, w))
    with count_queries() as one:
        assert len(await _queue(client, w)) == 1
    w["listing"] = await h.make_listing(client, w["seller"], await h.first_institution_id(), area_id=w["dhaka"])  # 2 in stock
    for _ in range(2):
        await m.submit_payment(client, w, await m.awaiting_payment(client, w))
    with count_queries() as three:
        assert len(await _queue(client, w)) == 3
    assert len(one) == len(three)


# ------------------------------------------------------------------ a dispute completed needs a reason
async def _disputed(client, w) -> str:
    oid, _ = await m.delivered(client, w, fee="40")
    r = await client.post(f"/orders/{oid}/dispute", headers=w["buyer"]["headers"], json={"reason": "late"})
    assert r.status_code == 200, r.text
    return oid


async def test_completing_a_dispute_needs_a_reason(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await _disputed(client, w)
    url, hdr = f"/admin/orders/{oid}/resolve-dispute", w["admin"]["headers"]
    assert (await client.post(url, headers=h.ik(hdr))).status_code == 422
    assert (await client.post(url, headers=h.ik(hdr), json={"reason": "ok"})).status_code == 422
    r = await client.post(url, headers=h.ik(hdr), json={"reason": "Courier's photo shows the book was handed over"})
    assert r.status_code == 200 and r.json() == {"status": "completed"}

    import uuid

    from sqlalchemy import select

    from app.core.db import SessionLocal
    from app.models import AuditLog, OrderEvent
    async with SessionLocal() as db:
        note = (await db.execute(select(OrderEvent.note).where(OrderEvent.order_id == uuid.UUID(oid)).order_by(OrderEvent.created_at.desc()).limit(1))).scalar_one()
        meta = (await db.execute(select(AuditLog.meta).where(AuditLog.action == "admin.dispute_resolved", AuditLog.target_id == oid))).scalar_one()
    assert note == "dispute resolved: completed — Courier's photo shows the book was handed over"
    assert meta["reason"] == "Courier's photo shows the book was handed over"


async def test_an_admin_cannot_complete_a_dispute_on_their_own_order(client, totp_clock):
    import uuid

    from sqlalchemy import update

    from app.core.db import SessionLocal
    from app.models import Order
    w = await m.world(client, totp_clock)
    oid = await _disputed(client, w)
    async with SessionLocal() as db:  # admins cannot place orders through the API; make this one theirs directly
        await db.execute(update(Order).where(Order.id == uuid.UUID(oid)).values(buyer_id=uuid.UUID(w["admin"]["id"])))
        await db.commit()
    r = await client.post(f"/admin/orders/{oid}/resolve-dispute", headers=h.ik(w["admin"]["headers"]), json={"reason": "looks fine to me"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "cannot_decide_own_order"


# ------------------------------------------------------------------ one order's money story
async def test_order_detail_shows_payments_and_held_money(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid, pay = await m.delivered(client, w, fee="60")
    r = await client.get(f"/admin/orders/{oid}", headers=w["admin"]["headers"])
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["order"]["id"] == oid and d["order"]["status"] == "delivered"
    assert [p["id"] for p in d["payments"]] == [pay["id"]]
    assert d["payments"][0]["payer_name"] and d["payments"][0]["order_no"] == d["order"]["order_no"]
    assert d["refunds"] == []
    assert d["held"] == "60.00"


async def test_order_detail_unknown_order_and_non_admin(client, totp_clock):
    import uuid
    w = await m.world(client, totp_clock)
    r = await client.get(f"/admin/orders/{uuid.uuid4()}", headers=w["admin"]["headers"])
    assert r.status_code == 404 and r.json()["detail"]["code"] == "order_not_found"
    oid = await m.awaiting_payment(client, w)
    assert (await client.get(f"/admin/orders/{oid}", headers=w["buyer"]["headers"])).status_code == 403


# ------------------------------------------------------------------ reverse a payout that never arrived
async def _paid_courier(client, totp_clock, settings, owed: str = "120.00"):
    from decimal import Decimal
    settings(payout_minimum=Decimal("50"), admin_payout_stepup_amount=Decimal("100000"))
    w = await m.world(client, totp_clock)
    await m.completed(client, w, fee="60")
    await m.completed(client, w, fee="60")
    await m.set_wallet(client, totp_clock, w["courier"])
    assert (await m.wallet(client, w["courier"]))["courier_balance"] == owed
    return w


async def _pay(client, w, amount: str, trx: str | None = None, code: str | None = None):
    body = {"payee_id": w["courier"]["id"], "payee_kind": "courier", "amount": amount, "trx_id": trx or m.trx("BP")}
    if code:
        body["totp_code"] = code
    return await client.post("/admin/payouts", headers=h.ik(w["admin"]["headers"]), json=body)


def _fail_body(w, totp_clock, reason: str = "bKash says the number does not exist") -> dict:
    return {"reason": reason, "totp_code": h.next_code(totp_clock, w["admin"]["secret"])}


async def _reversals() -> int:
    from sqlalchemy import func, select

    from app.core.db import SessionLocal
    from app.models import LedgerTransaction
    from app.models.enums import LedgerTxnKind
    async with SessionLocal() as db:
        return (await db.execute(select(func.count()).select_from(LedgerTransaction).where(LedgerTransaction.kind == LedgerTxnKind.PAYOUT_REVERSED))).scalar_one()


async def test_a_reversed_payout_is_owed_again_and_can_be_paid_again(client, totp_clock, settings):
    w = await _paid_courier(client, totp_clock, settings)
    r = await _pay(client, w, "120.00", trx="BPFIRST001")
    assert r.status_code == 201, r.text
    pid = r.json()["id"]
    assert (await m.wallet(client, w["courier"]))["courier_balance"] == "0.00"

    r = await client.post(f"/admin/payouts/{pid}/fail", headers=h.ik(w["admin"]["headers"]), json=_fail_body(w, totp_clock))
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "failed" and r.json()["failed_reason"] == "bKash says the number does not exist" and r.json()["failed_at"]
    assert (await m.wallet(client, w["courier"]))["courier_balance"] == "120.00"
    due = (await client.get("/admin/payouts/due", headers=w["admin"]["headers"])).json()
    assert [(d["payee_id"], d["balance"]) for d in due] == [(w["courier"]["id"], "120.00")]
    assert (await m.recon(client, w))["ok"]

    # the TrxID of the failed payout cannot be used again
    r = await _pay(client, w, "120.00", trx="BPFIRST001")
    assert r.status_code == 400 and r.json()["detail"]["code"] == "trx_already_used"
    assert (await _pay(client, w, "120.00")).status_code == 201
    assert (await m.wallet(client, w["courier"]))["courier_balance"] == "0.00"
    assert (await m.recon(client, w))["ok"]


async def test_a_payout_is_reversed_once(client, totp_clock, settings):
    w = await _paid_courier(client, totp_clock, settings)
    pid = (await _pay(client, w, "120.00")).json()["id"]
    url, key = f"/admin/payouts/{pid}/fail", h.ik(w["admin"]["headers"])
    body = _fail_body(w, totp_clock)
    first = await client.post(url, headers=key, json=body)
    assert first.status_code == 200
    again = await client.post(url, headers=key, json=body)  # the browser retries the same request: same answer
    assert again.status_code == 200 and again.json() == first.json()
    other = await client.post(url, headers=h.ik(w["admin"]["headers"]), json=_fail_body(w, totp_clock))
    assert other.status_code == 400 and other.json()["detail"]["code"] == "payout_not_paid"
    assert await _reversals() == 1
    assert (await m.wallet(client, w["courier"]))["courier_balance"] == "120.00"


async def test_reversing_a_payout_needs_a_reason_and_the_code(client, totp_clock, settings):
    w = await _paid_courier(client, totp_clock, settings)
    pid = (await _pay(client, w, "120.00")).json()["id"]
    url = f"/admin/payouts/{pid}/fail"
    assert (await client.post(url, headers=h.ik(w["admin"]["headers"]), json={"reason": "never arrived"})).status_code == 422
    r = await client.post(url, headers=h.ik(w["admin"]["headers"]), json={"reason": "never arrived", "totp_code": "000000"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "invalid_code"
    assert (await client.post(url, headers=h.ik(w["admin"]["headers"]), json={"reason": "no", "totp_code": h.next_code(totp_clock, w["admin"]["secret"])})).status_code == 422
    assert await _reversals() == 0
    rows = (await client.get("/admin/payouts", headers=w["admin"]["headers"])).json()
    assert [p["status"] for p in rows] == ["paid"]
    assert (await m.wallet(client, w["courier"]))["courier_balance"] == "0.00"
    import uuid
    r = await client.post(f"/admin/payouts/{uuid.uuid4()}/fail", headers=h.ik(w["admin"]["headers"]), json=_fail_body(w, totp_clock))
    assert r.status_code == 404 and r.json()["detail"]["code"] == "payout_not_found"
    assert (await client.post(url, headers=h.ik(w["courier"]["headers"]), json={"reason": "never arrived", "totp_code": "123456"})).status_code == 403


async def test_the_payee_and_the_admins_are_told(client, totp_clock, settings):
    w = await _paid_courier(client, totp_clock, settings)
    pid = (await _pay(client, w, "120.00")).json()["id"]
    assert (await client.post(f"/admin/payouts/{pid}/fail", headers=h.ik(w["admin"]["headers"]), json=_fail_body(w, totp_clock, "internal: wrong wallet"))).status_code == 200
    notes = (await client.get("/notifications", headers=w["courier"]["headers"])).json()
    failed = next(n for n in notes if n["type"] == "payout_failed")
    assert failed["target"]["route"] == "/delivery/earnings"
    assert "internal" not in str(failed)  # the admin's reason may be internal: the payee is told the amount only
    payouts = (await client.get("/delivery/my-payouts", headers=w["courier"]["headers"])).json()
    assert [p["status"] for p in payouts] == ["failed"] and "failed_reason" not in payouts[0]
    earnings = (await client.get("/delivery/earnings", headers=w["courier"]["headers"])).json()  # where the notice leads
    assert [p["status"] for p in earnings["payouts"]] == ["failed"] and "failed_reason" not in earnings["payouts"][0]
    assert earnings["paid"] == "0.00"  # a payout that never arrived is not money paid
    wallet = await m.wallet(client, w["courier"])
    assert [p["status"] for p in wallet["payouts"]] == ["failed"] and "internal" not in str(wallet)
    admin_notes = (await client.get("/notifications", headers=w["admin"]["headers"])).json()
    reversed_ = next(n for n in admin_notes if n["type"] == "payout_reversed")
    assert reversed_["target"]["route"] == "/admin/payouts"


async def test_a_failed_payout_does_not_count_towards_the_code_threshold(client, totp_clock, settings):
    from decimal import Decimal
    w = await _paid_courier(client, totp_clock, settings)
    settings(admin_payout_stepup_amount=Decimal("100"))
    pid = (await _pay(client, w, "60.00")).json()["id"]
    assert (await client.post(f"/admin/payouts/{pid}/fail", headers=h.ik(w["admin"]["headers"]), json=_fail_body(w, totp_clock))).status_code == 200
    assert (await _pay(client, w, "60.00")).status_code == 201  # 60 paid today; the failed 60 does not count
    r = await _pay(client, w, "60.00")
    assert r.status_code == 403 and r.json()["detail"]["code"] == "step_up_required"


async def test_reconciliation_flags_a_failed_payout_without_its_reversal(client, totp_clock, settings):
    import uuid

    from sqlalchemy import update

    from app.core.db import SessionLocal
    from app.models import Payout
    from app.models.enums import PayoutStatus
    w = await _paid_courier(client, totp_clock, settings)
    pid = (await _pay(client, w, "120.00")).json()["id"]
    async with SessionLocal() as db:  # a payout marked failed by hand, without the ledger reversal
        await db.execute(update(Payout).where(Payout.id == uuid.UUID(pid)).values(status=PayoutStatus.FAILED))
        await db.commit()
    rep = await m.recon(client, w)
    assert not rep["ok"] and any(i["code"] == "payout_reversal_not_posted" for i in rep["issues"])
    async with SessionLocal() as db:  # put it back: every test ends with a consistent ledger
        await db.execute(update(Payout).where(Payout.id == uuid.UUID(pid)).values(status=PayoutStatus.PAID))
        await db.commit()


# ------------------------------------------------------------------ reconciliation issues lead to their records
@pytest.mark.ledger_tampered
async def test_reconciliation_issues_name_their_record(client, totp_clock):
    import uuid
    from decimal import Decimal

    from sqlalchemy import update

    from app.core.db import SessionLocal
    from app.models import Order, Payment
    from app.models.enums import OrderStatus, PaymentMethod, PaymentPurpose, PaymentStatus
    w = await m.world(client, totp_clock)
    oid, _ = await m.paid(client, w)
    rogue = uuid.uuid4()
    async with SessionLocal() as db:
        # a payment marked verified behind the ledger's back, and an order finished while its money is still held
        db.add(Payment(id=rogue, payer_id=uuid.UUID(w["buyer"]["id"]), order_id=uuid.UUID(oid), purpose=PaymentPurpose.DELIVERY_FEE,
                       method=PaymentMethod.NAGAD, amount=Decimal("99"), fee_amount=Decimal("99"), trx_id="ROGUE0002", status=PaymentStatus.VERIFIED))
        await db.execute(update(Order).where(Order.id == uuid.UUID(oid)).values(status=OrderStatus.COMPLETED))
        await db.commit()
    issues = {i["code"]: i for i in (await m.recon(client, w))["issues"]}
    # the payments page lists only payments waiting for review; the order's page lists every payment
    assert issues["payment_not_posted"]["target"] == {"type": "order", "id": oid}
    assert issues["payment_not_posted"]["ref"] == str(rogue)  # ref and detail stay as they were (CSV, older readers)
    finished = issues["finished_order_holds_money"]
    assert finished["target"] == {"type": "order", "id": oid} and finished["ref"].startswith("CH")
    assert issues["escrow_mismatch"]["target"] is None
