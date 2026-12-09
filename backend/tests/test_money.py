"""Phase 4 money flow: settlement, commission, weekly payouts, escrow, refunds, idempotency, reconciliation.
After every test conftest also asserts that the ledger reconciles."""
import uuid
from decimal import Decimal

import pytest
from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import LedgerEntry, LedgerTransaction, Payment
from app.models.enums import LedgerTxnKind, PaymentMethod, PaymentPurpose, PaymentStatus
from tests import helpers as h
from tests import money_flow as m


# ------------------------------------------------------------------ release + commission + payout
async def test_cod_fee_commission_release_and_weekly_payout(client, totp_clock, settings):
    settings(delivery_commission_percent=Decimal("10"), payout_minimum=Decimal("100"))
    w = await m.world(client, totp_clock)
    admin, courier = w["admin"], w["courier"]

    oid = await m.completed(client, w, fee="80")
    assert (await m.wallet(client, courier))["courier_balance"] == "72.00"  # 80 - 10 %
    rep = await m.recon(client, w)
    assert rep["ok"] and rep["balances_by_kind"]["platform_revenue"] == "8.00" and rep["escrow_balance"] == "80.00"
    assert (await client.get(f"/orders/{oid}", headers=w["buyer"]["headers"])).json()["commission_percent"] == "10.00"

    # below the weekly minimum: not due yet
    assert (await client.get("/admin/payouts/due", headers=admin["headers"])).json() == []
    # the commission rate is fixed per order when the courier is chosen: a later change does not touch it
    settings(delivery_commission_percent=Decimal("0"))
    first_trx = None
    async with SessionLocal() as db:
        first_trx = (await db.execute(select(Payment.trx_id))).scalars().first()
    await m.completed(client, w, fee="50")
    assert (await m.wallet(client, courier))["courier_balance"] == "122.00"

    due = (await client.get("/admin/payouts/due", headers=admin["headers"])).json()
    assert [(d["payee_id"], d["payee_kind"], d["balance"], d["method"]) for d in due] == [(courier["id"], "courier", "122.00", None)]

    body = {"payee_id": courier["id"], "payee_kind": "courier", "amount": "122.00", "trx_id": m.trx("NG")}
    r = await client.post("/admin/payouts", headers=h.ik(admin["headers"]), json=body)
    assert r.status_code == 400 and r.json()["detail"]["code"] == "no_payout_account"

    # changing the wallet needs the authenticator
    bad = await client.post("/wallet/payout-account", headers=courier["headers"], json={"method": "bkash", "number": "01911223344", "totp_code": "000000"})
    assert bad.status_code == 403
    acct = await m.set_wallet(client, totp_clock, courier)
    assert acct["number"].endswith("344") and "1122" not in acct["number"]  # masked for the owner
    assert (await client.get("/admin/payouts/due", headers=admin["headers"])).json()[0]["receiver_number"] == "+8801911223344"

    for amount, code in (("500.00", "payout_exceeds_balance"), ("50.00", "payout_below_minimum")):
        r = await client.post("/admin/payouts", headers=h.ik(admin["headers"]), json=body | {"amount": amount})
        assert r.status_code == 400 and r.json()["detail"]["code"] == code
    # a TrxID that came IN can never be recorded as going OUT
    r = await client.post("/admin/payouts", headers=h.ik(admin["headers"]), json=body | {"trx_id": first_trx})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "trx_already_used"
    # strangers cannot pay out or see the batch
    assert (await client.post("/admin/payouts", headers=h.ik(courier["headers"]), json=body)).status_code == 403
    assert (await client.get("/admin/payouts/due", headers=courier["headers"])).status_code == 403

    key = h.ik(admin["headers"])
    r1 = await client.post("/admin/payouts", headers=key, json=body)
    r2 = await client.post("/admin/payouts", headers=key, json=body)  # network retry: replayed, not paid twice
    assert r1.status_code == r2.status_code == 201 and r1.json()["id"] == r2.json()["id"] and r2.headers["idempotent-replayed"] == "true"
    assert (await client.post("/admin/payouts", headers=key, json=body | {"amount": "100.00"})).status_code == 409  # same key, other body
    assert (await client.post("/admin/payouts", headers=h.ik(admin["headers"]), json=body)).json()["detail"]["code"] == "payout_exceeds_balance"

    wal = await m.wallet(client, courier)
    assert wal["courier_balance"] == "0.00" and [p["amount"] for p in wal["payouts"]] == ["122.00"]
    assert [p["amount"] for p in (await client.get("/delivery/my-payouts", headers=courier["headers"])).json()] == ["122.00"]
    rep = await m.recon(client, w)
    assert rep["ok"] and rep["payouts_paid"] == "122.00" and rep["escrow_balance"] == "8.00" == rep["expected_escrow"]


async def test_escrow_order_pays_seller_after_release(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w, method="escrow", fee="60")
    pay = await m.submit_payment(client, w, oid)
    assert (pay["amount"], pay["fee_amount"], pay["items_amount"], pay["purpose"]) == ("510.00", "60.00", "450.00", "order")
    money = (await client.get(f"/orders/{oid}/money", headers=w["buyer"]["headers"])).json()
    assert money["amount_due"] == "510.00" and money["held"] == "0.00"
    assert (await client.post(f"/admin/payments/{pay['id']}/verify", headers=h.ik(w["admin"]["headers"]))).status_code == 200
    assert (await client.get(f"/orders/{oid}/money", headers=w["buyer"]["headers"])).json()["held"] == "510.00"

    # participants only; the courier and seller never see the buyer's payment records
    outsider = await h.register(client, totp_clock)
    assert (await client.get(f"/orders/{oid}/money", headers=outsider["headers"])).status_code == 403
    assert (await client.get(f"/orders/{oid}/money", headers=w["seller"]["headers"])).json()["payments"] == []

    for step in ("picked-up", "out-for-delivery", "delivered"):
        await client.post(f"/orders/{oid}/courier/{step}", headers=w["courier"]["headers"], json=h.proof(step))
    assert (await m.wallet(client, w["seller"]))["seller_balance"] == "0.00"  # held during the dispute window
    await client.post(f"/orders/{oid}/confirm-received", headers=w["buyer"]["headers"])
    assert (await m.wallet(client, w["seller"]))["seller_balance"] == "450.00"
    assert (await m.wallet(client, w["courier"]))["courier_balance"] == "60.00"
    assert (await client.get(f"/orders/{oid}/money", headers=w["seller"]["headers"])).json()["my_earning"] == "450.00"

    await m.set_wallet(client, totp_clock, w["seller"], method="nagad", number="01811223344")
    r = await client.post("/admin/payouts", headers=h.ik(w["admin"]["headers"]),
                          json={"payee_id": w["seller"]["id"], "payee_kind": "seller", "amount": "450.00", "trx_id": m.trx("NG")})
    assert r.status_code == 201 and r.json()["method"] == "nagad"
    assert (await m.recon(client, w))["escrow_balance"] == "60.00"  # the courier's 60 is still to be paid


async def test_item_payment_method_rules(client, totp_clock, settings):
    w = await m.world(client, totp_clock)
    base = {"items": [{"listing_id": w["listing"]["id"], "quantity": 1}]}
    deliv = base | {"fulfillment": "delivery", "drop_area_id": w["dhaka"], "drop_address": "Flat 4B, Road 7, Dhanmondi"}
    for body in (base | {"fulfillment": "pickup", "item_payment_method": "escrow"}, deliv | {"item_payment_method": "cash_at_pickup"}, deliv | {"item_payment_method": "bkash"}):
        r = await client.post("/orders", headers=w["buyer"]["headers"], json=body)
        assert r.status_code == 400 and r.json()["detail"]["code"] == "invalid_item_payment_method", body
    settings(escrow_enabled=False)
    r = await client.post("/orders", headers=w["buyer"]["headers"], json=deliv | {"item_payment_method": "escrow"})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "escrow_disabled"


async def test_money_endpoints_require_idempotency_key(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w)
    body = {"method": "bkash", "sender_number": "01712345678", "trx_id": m.trx()}
    r = await client.post(f"/orders/{oid}/fee-payment", headers=w["buyer"]["headers"], json=body)
    assert r.status_code == 400 and r.json()["detail"]["code"] == "idempotency_key_required"
    key = h.ik(w["buyer"]["headers"])
    r1 = await client.post(f"/orders/{oid}/fee-payment", headers=key, json=body)
    r2 = await client.post(f"/orders/{oid}/fee-payment", headers=key, json=body)
    assert r1.status_code == r2.status_code == 201 and r1.json() == r2.json()
    assert (await client.post(f"/orders/{oid}/fee-payment", headers=key, json=body | {"trx_id": m.trx()})).status_code == 409
    assert len((await client.get("/admin/payments", headers=w["admin"]["headers"])).json()) == 1
    # admin endpoints too
    pid = r1.json()["id"]
    assert (await client.post(f"/admin/payments/{pid}/verify", headers=w["admin"]["headers"])).json()["detail"]["code"] == "idempotency_key_required"


async def test_rejected_payment_is_never_posted(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w)
    pay = await m.submit_payment(client, w, oid)
    r = await client.post(f"/admin/payments/{pay['id']}/reject", headers=h.ik(w["admin"]["headers"]), json={"reason": "TrxID not found"})
    assert r.status_code == 200
    assert (await client.get(f"/orders/{oid}", headers=w["buyer"]["headers"])).json()["status"] == "awaiting_fee_payment"
    assert (await client.post(f"/admin/payments/{pay['id']}/verify", headers=h.ik(w["admin"]["headers"]))).status_code == 400
    rep = await m.recon(client, w)
    assert rep["ok"] and rep["escrow_balance"] == "0.00"


# ------------------------------------------------------------------------------ refunds
async def test_cancel_after_payment_opens_full_refund_and_courier_gets_nothing(client, totp_clock):
    w = await m.world(client, totp_clock)
    admin = w["admin"]
    oid, _ = await m.paid(client, w, method="escrow", fee="60")
    r = await client.post(f"/orders/{oid}/cancel", headers=admin["headers"], json={"reason": "seller unreachable"})
    assert r.json()["status"] == "cancelled"
    assert (await client.get(f"/listings/{w['listing']['id']}")).json()["quantity"] == 2  # restocked before pickup

    refunds = (await client.get("/admin/refunds", headers=admin["headers"])).json()
    assert [(x["status"], x["buyer_amount"], x["fee_bearer"]) for x in refunds] == [("pending_approval", "510.00", "courier")]
    rid = refunds[0]["id"]
    # one open refund per order
    r = await client.post(f"/admin/orders/{oid}/refunds", headers=h.ik(admin["headers"]), json={"item_refund": "450", "fee_bearer": "courier", "reason": "again"})
    assert r.json()["detail"]["code"] == "refund_exists"
    # reject it and propose another: before pickup the courier can never be paid from a refund
    assert (await client.post(f"/admin/refunds/{rid}/reject", headers=h.ik(admin["headers"]), json={"reason": "redo"})).status_code == 200
    r = await client.post(f"/admin/orders/{oid}/refunds", headers=h.ik(admin["headers"]), json={"item_refund": "450", "fee_bearer": "platform", "reason": "test case"})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "fee_bearer_before_pickup"
    r = await client.post(f"/admin/orders/{oid}/refunds", headers=h.ik(admin["headers"]), json={"item_refund": "450", "fee_bearer": "courier", "reason": "cancelled"})
    assert r.status_code == 201
    rid = r.json()["id"]

    assert (await client.post(f"/admin/refunds/{rid}/pay", headers=h.ik(admin["headers"]), json={"trx_id": m.trx()})).json()["detail"]["code"] == "refund_not_approved"
    assert (await client.post(f"/admin/refunds/{rid}/approve", headers=h.ik(w["buyer"]["headers"]))).status_code == 403
    r = await client.post(f"/admin/refunds/{rid}/approve", headers=h.ik(admin["headers"]))
    assert r.status_code == 200 and r.json()["status"] == "approved" and r.json()["buyer_amount"] == "510.00"
    assert (await client.post(f"/admin/refunds/{rid}/approve", headers=h.ik(admin["headers"]))).status_code == 400  # no double settlement
    assert (await client.get(f"/admin/refunds/{rid}/receiver", headers=admin["headers"])).json() == {"method": "bkash", "number": "+8801712345678"}
    assert (await m.wallet(client, w["courier"]))["courier_balance"] == "0.00"

    r = await client.post(f"/admin/refunds/{rid}/pay", headers=h.ik(admin["headers"]), json={"trx_id": m.trx()})
    assert r.status_code == 200 and r.json()["status"] == "paid"
    notes = (await client.get("/notifications", headers=w["buyer"]["headers"])).json()
    assert {"refund_requested", "refund_approved", "refund_paid"} <= {n["type"] for n in notes}
    rep = await m.recon(client, w)
    assert rep["ok"] and rep["escrow_balance"] == "0.00" and rep["refunds_paid"] == "510.00"


@pytest.mark.parametrize(
    "bearer,buyer,seller,courier,revenue,expense",
    [
        ("buyer", "200.00", "250.00", "54.00", "6.00", "0.00"),
        ("courier", "260.00", "250.00", "0.00", "0.00", "0.00"),
        ("seller", "260.00", "190.00", "54.00", "6.00", "0.00"),
        ("platform", "260.00", "250.00", "54.00", "6.00", "60.00"),
    ],
)
async def test_dispute_partial_refund_by_fee_bearer(client, totp_clock, settings, bearer, buyer, seller, courier, revenue, expense):
    settings(delivery_commission_percent=Decimal("10"))
    w = await m.world(client, totp_clock)
    admin = w["admin"]
    oid, _ = await m.delivered(client, w, method="escrow", fee="60")
    assert (await client.post(f"/orders/{oid}/dispute", headers=w["buyer"]["headers"], json={"reason": "cover torn"})).json()["status"] == "disputed"
    assert (await client.post(f"/admin/orders/{oid}/refunds", headers=h.ik(w["buyer"]["headers"]), json={"item_refund": "1", "fee_bearer": "buyer", "reason": "mine"})).status_code == 403
    r = await client.post(f"/admin/orders/{oid}/refunds", headers=h.ik(admin["headers"]), json={"item_refund": "451", "fee_bearer": bearer, "reason": "too much"})
    assert r.json()["detail"]["code"] == "refund_exceeds_held"

    r = await client.post(f"/admin/orders/{oid}/refunds", headers=h.ik(admin["headers"]), json={"item_refund": "200", "fee_bearer": bearer, "reason": "damaged cover"})
    assert r.status_code == 201 and r.json()["buyer_amount"] == buyer
    r = await client.post(f"/admin/refunds/{r.json()['id']}/approve", headers=h.ik(admin["headers"]))
    assert r.status_code == 200, r.text
    assert (await client.get(f"/orders/{oid}", headers=w["buyer"]["headers"])).json()["status"] == "refunded"
    assert (await client.get(f"/listings/{w['listing']['id']}")).json()["quantity"] == 1  # buyer has the item: no phantom stock
    assert (await m.wallet(client, w["seller"]))["seller_balance"] == seller
    assert (await m.wallet(client, w["courier"]))["courier_balance"] == courier
    rep = await m.recon(client, w)
    assert rep["ok"] and rep["balances_by_kind"]["platform_revenue"] == revenue and rep["balances_by_kind"]["platform_expense"] == expense
    assert rep["balances_by_kind"]["refunds"] == buyer  # owed to the buyer until sent
    assert (await client.post(f"/admin/refunds/{r.json()['id']}/pay", headers=h.ik(admin["headers"]), json={"trx_id": m.trx()})).status_code == 200
    assert (await m.recon(client, w))["balances_by_kind"]["refunds"] == "0.00"


async def test_cod_dispute_seller_bears_fee_goes_negative_and_resolve_complete_releases(client, totp_clock):
    w = await m.world(client, totp_clock)
    admin = w["admin"]
    oid, _ = await m.delivered(client, w, fee="60")
    await client.post(f"/orders/{oid}/dispute", headers=w["buyer"]["headers"], json={"reason": "late"})
    # COD: the item price never reached the platform, so only the fee can be refunded
    r = await client.post(f"/admin/orders/{oid}/refunds", headers=h.ik(admin["headers"]), json={"item_refund": "10", "fee_bearer": "seller", "reason": "test case"})
    assert r.json()["detail"]["code"] == "refund_exceeds_held"
    rid = (await client.post(f"/admin/orders/{oid}/refunds", headers=h.ik(admin["headers"]), json={"fee_bearer": "seller", "reason": "seller sent wrong book"})).json()["id"]
    assert (await client.post(f"/admin/refunds/{rid}/approve", headers=h.ik(admin["headers"]))).status_code == 200
    assert (await m.wallet(client, w["seller"]))["seller_balance"] == "-60.00"  # seller owes; netted against future sales
    assert (await m.recon(client, w))["ok"]

    # a second order whose dispute is rejected: completed, money released
    oid2, _ = await m.delivered(client, w, fee="40")
    await client.post(f"/orders/{oid2}/dispute", headers=w["buyer"]["headers"], json={"reason": "late"})
    assert (await client.post(f"/admin/orders/{oid2}/resolve-dispute", headers=w["buyer"]["headers"], json={"reason": "no fault found"})).status_code == 403
    r = await client.post(f"/admin/orders/{oid2}/resolve-dispute", headers=h.ik(admin["headers"]), json={"reason": "no fault found"})
    assert r.json() == {"status": "completed"}
    assert (await m.wallet(client, w["courier"]))["courier_balance"] == "100.00"
    assert (await client.post(f"/admin/orders/{oid2}/refunds", headers=h.ik(admin["headers"]), json={"fee_bearer": "buyer", "reason": "test case"})).json()["detail"]["code"] == "order_not_refundable"


# --------------------------------------------------------------- ledger integrity + reconciliation
async def test_ledger_rows_cannot_be_changed_or_deleted(client, totp_clock):
    w = await m.world(client, totp_clock)
    await m.paid(client, w)
    async with SessionLocal() as db:
        entry = (await db.execute(select(LedgerEntry))).scalars().first()
        entry.debit = Decimal("1000")
        with pytest.raises(RuntimeError, match="append-only"):
            await db.flush()
        await db.rollback()
        txn = (await db.execute(select(LedgerTransaction))).scalars().first()
        await db.delete(txn)
        with pytest.raises(RuntimeError, match="append-only"):
            await db.flush()
        await db.rollback()
    txns = (await m.recon(client, w))
    assert txns["ok"] and txns["escrow_balance"] == "60.00"


@pytest.mark.ledger_tampered
async def test_reconciliation_flags_discrepancies_and_exports_csv(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid, pay = await m.paid(client, w)
    async with SessionLocal() as db:
        # a payment marked verified behind the ledger's back, and a lopsided transaction
        db.add(Payment(payer_id=uuid.UUID(w["buyer"]["id"]), order_id=uuid.UUID(oid), purpose=PaymentPurpose.DELIVERY_FEE, method=PaymentMethod.NAGAD,
                       amount=Decimal("99"), fee_amount=Decimal("99"), trx_id="ROGUE0001", status=PaymentStatus.VERIFIED))
        acc = (await db.execute(select(LedgerEntry.account_id))).scalars().first()
        db.add(LedgerTransaction(kind=LedgerTxnKind.PAYMENT, event_key="rogue", entries=[LedgerEntry(account_id=acc, debit=Decimal("5"), credit=Decimal("0"))]))
        await db.commit()
    rep = await m.recon(client, w)
    codes = {i["code"] for i in rep["issues"]}
    assert not rep["ok"] and {"payment_not_posted", "unbalanced_transaction", "ledger_unbalanced", "escrow_mismatch"} <= codes
    r = await client.get("/admin/reconciliation.csv", headers=w["admin"]["headers"])
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv") and "attachment" in r.headers["content-disposition"]
    assert "issue,payment_not_posted" in r.text and "summary,ok,False" in r.text
    assert "+880" not in r.text and "0171" not in r.text  # no phone numbers in the export
    assert (await client.get("/admin/reconciliation.csv", headers=w["buyer"]["headers"])).status_code == 403
