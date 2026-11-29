"""Phase 5: paying through the bKash API (fake bKash from tests/fake_bkash.py), manual fallback, refunds by API.
After every test conftest also asserts that the ledger reconciles."""
import logging
import uuid
from datetime import timedelta

import httpx
from sqlalchemy import func, select, update

from app.core.config import Settings
from app.core.db import SessionLocal
from app.models import AuditLog, LedgerTransaction, Payment
from app.models.base import utcnow
from tests import helpers as h
from tests import money_flow as m
from tests.fake_bkash import PAYER


async def _start(client, w, oid: str, method: str = "bkash") -> httpx.Response:
    return await client.post(f"/orders/{oid}/gateway-payment", headers=h.ik(w["buyer"]["headers"]), json={"method": method})


async def _return(client, u, ref: str, status: str = "success", method: str = "bkash") -> httpx.Response:
    return await client.post(f"/payments/{method}/return", headers=u["headers"], json={"payment_ref": ref, "status": status})


async def _order(client, w, oid):
    return (await client.get(f"/orders/{oid}", headers=w["buyer"]["headers"])).json()


async def _age(pid: str, seconds: int = 120, expire: bool = False):
    """Pretend the checkout was opened `seconds` ago (and, optionally, has run past its deadline)."""
    vals = {"created_at": utcnow() - timedelta(seconds=seconds)}
    if expire:
        vals["gateway_expires_at"] = utcnow() - timedelta(seconds=1)
    async with SessionLocal() as db:
        await db.execute(update(Payment).where(Payment.id == uuid.UUID(pid)).values(**vals))
        await db.commit()


async def _stock(client, w, qty: int = 5) -> None:
    """Give the seller a listing with enough copies for several open orders."""
    r = await client.patch(f"/listings/{w['listing']['id']}", headers=w["seller"]["headers"], json={"quantity": qty})
    assert r.status_code == 200, r.text


async def _ledger_payments() -> int:
    async with SessionLocal() as db:
        return (await db.execute(select(func.count()).select_from(LedgerTransaction).where(LedgerTransaction.kind == "payment"))).scalar_one()


# ------------------------------------------------------------------ happy path
async def test_bkash_checkout_end_to_end(client, totp_clock, bkash, caplog):
    caplog.set_level(logging.DEBUG, logger="campushaat")
    caplog.set_level(logging.DEBUG, logger="httpx")
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w, method="escrow", fee="60")

    methods = (await client.get("/payments/methods", headers=w["buyer"]["headers"])).json()
    by = {x["method"]: x for x in methods}
    assert (by["bkash"]["mode"], by["bkash"]["number"], by["nagad"]["mode"]) == ("api", None, "manual")  # no wallet number in api mode
    # api mode: the typed-TrxID path is closed for bKash
    r = await client.post(f"/orders/{oid}/fee-payment", headers=h.ik(w["buyer"]["headers"]),
                          json={"method": "bkash", "sender_number": PAYER, "trx_id": m.trx()})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "use_gateway_checkout"

    r = await _start(client, w, oid)
    assert r.status_code == 201, r.text
    out = r.json()
    assert out["redirect_url"].startswith("https://") and out["payment"]["status"] == "initiated" and out["payment"]["channel"] == "api"
    assert out["payment"]["amount"] == "510.00"  # 450 item (escrow) + 60 fee
    ref = bkash.last
    assert bkash.payments[ref]["amount"] == "510.00" and bkash.payments[ref]["invoice"] == out["payment"]["id"]
    order = await _order(client, w, oid)
    assert order["status"] == "fee_verifying"
    # the amount is locked while the checkout is open
    assert (await client.post(f"/orders/{oid}/change-courier", headers=w["buyer"]["headers"])).status_code == 400

    bkash.authorize(ref)
    r = await _return(client, w["buyer"], ref)
    assert r.status_code == 200 and r.json()["status"] == "verified" and r.json()["trx_id"].startswith("BKT"), r.text
    assert (await _order(client, w, oid))["status"] == "courier_assigned"
    assert await _ledger_payments() == 1

    # a reloaded return page / duplicate redirect changes nothing
    again = await _return(client, w["buyer"], ref)
    assert again.status_code == 200 and again.json()["trx_id"] == r.json()["trx_id"]
    assert await _ledger_payments() == 1 and bkash.calls.count("/payment/execute") == 1
    rep = await m.recon(client, w)
    assert rep["ok"] and rep["escrow_balance"] == "510.00"

    # nothing secret or personal was logged or audited
    assert bkash.token not in caplog.text and "app-secret-1" not in caplog.text and "sandbox-pass" not in caplog.text
    assert PAYER not in caplog.text and PAYER[1:] not in caplog.text
    async with SessionLocal() as db:
        metas = [str(a.meta) for a in (await db.execute(select(AuditLog))).scalars()]
        stored = (await db.execute(select(Payment))).scalar_one()
    assert not any(PAYER[1:] in s for s in metas)
    assert stored.sender_number_enc and PAYER[1:] not in stored.sender_number_enc  # kept for refunds, encrypted


async def test_return_is_payer_only(client, totp_clock, bkash):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w)
    pay = (await _start(client, w, oid)).json()["payment"]
    bkash.authorize(bkash.last)
    for u in (w["seller"], w["courier"], w["admin"]):  # not the payer: same answer as an unknown payment
        r = await _return(client, u, bkash.last)
        assert r.status_code == 404 and r.json()["detail"]["code"] == "payment_not_found"
        r = await client.post(f"/orders/{oid}/gateway-payment/{pay['id']}/cancel", headers=u["headers"])
        assert r.status_code in (403, 404)
    assert (await _return(client, w["buyer"], "TR0011NOPE")).status_code == 404
    assert "/payment/execute" not in bkash.calls
    r = await client.post(f"/orders/{oid}/gateway-payment", headers=h.ik(w["seller"]["headers"]), json={"method": "bkash"})
    assert r.status_code == 403


# ------------------------------------------------------------------ failure paths
async def test_cancelled_checkout_frees_the_order_and_is_never_executed(client, totp_clock, bkash):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w)
    first = (await _start(client, w, oid)).json()["payment"]
    old_ref = bkash.last
    r = await _return(client, w["buyer"], old_ref, status="cancel")
    assert r.json()["status"] == "failed"
    assert (await _order(client, w, oid))["status"] == "awaiting_fee_payment"

    # the buyer starts again; the old checkout is dead even if the buyer later authorizes it on bKash
    second = (await _start(client, w, oid)).json()["payment"]
    assert second["id"] != first["id"]
    bkash.authorize(old_ref)
    assert (await _return(client, w["buyer"], old_ref)).json()["status"] == "failed"
    await _age(first["id"])
    await client.post("/admin/payments/gateway/poll", headers=w["admin"]["headers"])
    assert bkash.payments[old_ref]["status"] == "Initiated"  # never captured -> the buyer was never charged

    # the buyer can also give up the open one explicitly
    r = await client.post(f"/orders/{oid}/gateway-payment/{second['id']}/cancel", headers=w["buyer"]["headers"])
    assert r.status_code == 200 and r.json()["status"] == "failed"
    assert (await _order(client, w, oid))["status"] == "awaiting_fee_payment"
    assert await _ledger_payments() == 0


async def test_success_redirect_without_authorization_is_not_paid(client, totp_clock, bkash):
    """A buyer forging ?status=success gets nothing: Execute refuses and Query says not completed."""
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w)
    await _start(client, w, oid)
    r = await _return(client, w["buyer"], bkash.last, status="success")
    assert r.json()["status"] == "failed"
    assert (await _order(client, w, oid))["status"] == "awaiting_fee_payment" and await _ledger_payments() == 0


async def test_execute_response_lost_is_recovered_by_query(client, totp_clock, bkash):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w)
    await _start(client, w, oid)
    bkash.authorize(bkash.last)
    bkash.lose_response.add("/payment/execute")  # captured at bKash, our side times out
    r = await _return(client, w["buyer"], bkash.last)
    assert r.json()["status"] == "verified" and bkash.calls[-1] == "/query/payment"
    assert await _ledger_payments() == 1


async def test_provider_down_leaves_payment_pending_then_poll_settles(client, totp_clock, bkash):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w)
    pay = (await _start(client, w, oid)).json()["payment"]
    ref = bkash.last
    bkash.authorize(ref)
    bkash.lose_response.add("/payment/execute")
    bkash.fail["/query/payment"] = httpx.ConnectError("down")
    r = await _return(client, w["buyer"], ref)
    assert r.json()["status"] == "initiated"  # unknown -> neither paid nor failed
    assert (await _order(client, w, oid))["status"] == "fee_verifying"
    # the buyer may not "cancel" while bKash cannot confirm it was not captured
    bkash.fail["/query/payment"] = httpx.ConnectError("down")
    r = await client.post(f"/orders/{oid}/gateway-payment/{pay['id']}/cancel", headers=w["buyer"]["headers"])
    assert r.status_code == 503 and r.json()["detail"]["code"] == "gateway_unreachable"

    await _age(pay["id"])
    counts = (await client.post("/admin/payments/gateway/poll", headers=w["admin"]["headers"])).json()
    assert counts["verified"] == 1
    assert (await _order(client, w, oid))["status"] == "courier_assigned" and await _ledger_payments() == 1


async def test_poll_executes_lost_redirects_and_gives_up_abandoned_checkouts(client, totp_clock, bkash):
    w = await m.world(client, totp_clock)
    await _stock(client, w)
    paid_oid = await m.awaiting_payment(client, w)
    paid = (await _start(client, w, paid_oid)).json()["payment"]
    bkash.authorize(bkash.last)  # buyer paid on bKash, closed the tab before the redirect
    gone_oid = await m.awaiting_payment(client, w)
    gone = (await _start(client, w, gone_oid)).json()["payment"]
    fresh_oid = await m.awaiting_payment(client, w)
    await _start(client, w, fresh_oid)

    assert (await client.post("/admin/payments/gateway/poll", headers=w["buyer"]["headers"])).status_code == 403
    await _age(paid["id"])
    await _age(gone["id"], expire=True)
    counts = (await client.post("/admin/payments/gateway/poll", headers=w["admin"]["headers"])).json()
    assert counts == {"checked": 2, "verified": 1, "failed": 1, "pending": 0, "errors": 0}  # the fresh one is left alone
    assert (await _order(client, w, paid_oid))["status"] == "courier_assigned"
    assert (await _order(client, w, gone_oid))["status"] == "awaiting_fee_payment"
    assert (await _order(client, w, fresh_oid))["status"] == "fee_verifying"


async def test_provider_amount_mismatch_is_never_marked_paid(client, totp_clock, bkash):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w, fee="60")
    pay = (await _start(client, w, oid)).json()["payment"]
    bkash.authorize(bkash.last)
    bkash.tamper["/payment/execute"] = {"amount": "6.00"}
    r = await _return(client, w["buyer"], bkash.last)
    assert r.json()["status"] == "initiated" and r.json()["gateway_status"] == "mismatch"
    assert (await _order(client, w, oid))["status"] == "fee_verifying" and await _ledger_payments() == 0
    async with SessionLocal() as db:
        a = (await db.execute(select(AuditLog).where(AuditLog.action == "payment.gateway_mismatch"))).scalar_one()
    assert a.target_id == pay["id"] and "amount" in a.meta["problems"]
    # parked for an admin: the poll does not keep hammering it
    await _age(pay["id"])
    assert (await client.post("/admin/payments/gateway/poll", headers=w["admin"]["headers"])).json()["checked"] == 0


async def test_wrong_invoice_or_currency_is_refused(client, totp_clock, bkash):
    w = await m.world(client, totp_clock)
    for field, value in (("merchantInvoiceNumber", "00000000-0000-0000-0000-000000000000"), ("currency", "USD")):
        oid = await m.awaiting_payment(client, w)
        await _start(client, w, oid)
        bkash.authorize(bkash.last)
        bkash.tamper["/payment/execute"] = {field: value}
        r = await _return(client, w["buyer"], bkash.last)
        assert r.json()["gateway_status"] == "mismatch", field
    assert await _ledger_payments() == 0


# ------------------------------------------------------------------ modes
async def test_manual_mode_keeps_the_trxid_flow(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w)
    r = await _start(client, w, oid)
    assert r.status_code == 400 and r.json()["detail"]["code"] == "gateway_disabled"
    await m.submit_payment(client, w, oid)  # Phase 4 path still works


async def test_nagad_api_is_refused_until_integrated(client, totp_clock, settings):
    assert any("NAGAD" in p for p in Settings(payment_mode_nagad="api").payment_problems())
    assert any("BKASH_APP_KEY" in p for p in Settings(payment_mode_bkash="api").payment_problems())
    assert Settings().payment_problems() == []
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w)
    settings(payment_mode_nagad="api")
    r = await _start(client, w, oid, method="nagad")
    assert r.status_code == 400 and r.json()["detail"]["code"] == "provider_not_available"
    assert (await _order(client, w, oid))["status"] == "awaiting_fee_payment"


async def test_token_is_shared_encrypted_and_rate_limited(client, totp_clock, bkash, kv_clock):
    from app.core import kv
    from app.services.payment_providers.base import ProviderError
    from app.services.payment_providers.bkash import TOKEN_KEY, BkashProvider

    w = await m.world(client, totp_clock)
    await _stock(client, w)
    for _ in range(3):
        await _start(client, w, await m.awaiting_payment(client, w))
    assert bkash.tokens_issued == 1 and bkash.calls.count("/auth/grant-token") == 1
    stored = await kv.memory.get(TOKEN_KEY)
    assert stored and bkash.token not in stored  # encrypted at rest in the shared store

    kv_clock["t"] += 3000 + 1  # 50 min: renew with the refresh token, not a new grant
    await BkashProvider().query(bkash.last)
    assert bkash.calls.count("/auth/refresh-token") == 1 and bkash.tokens_issued == 2
    await kv.memory.delete(TOKEN_KEY)  # a third token call inside the same hour is refused (bKash allows two)
    try:
        await BkashProvider().query(bkash.last)
        raise AssertionError("expected the token limit")
    except ProviderError as e:
        assert e.code == "gateway_token_limit" and e.transient


# ------------------------------------------------------------------ refunds by API
async def _paid_by_api(client, w, bkash) -> str:
    oid = await m.awaiting_payment(client, w)
    await _start(client, w, oid)
    bkash.authorize(bkash.last)
    assert (await _return(client, w["buyer"], bkash.last)).json()["status"] == "verified"
    return oid


async def test_refund_through_bkash_and_recovery_from_a_lost_response(client, totp_clock, bkash):
    w = await m.world(client, totp_clock)
    admin = w["admin"]
    oid = await _paid_by_api(client, w, bkash)
    ref = bkash.last
    r = await client.post(f"/orders/{oid}/cancel", headers=admin["headers"], json={"reason": "seller out of stock"})
    assert r.status_code == 200, r.text
    refund = (await client.get("/admin/refunds", headers=admin["headers"])).json()[0]
    assert refund["gateway_refund"] is True
    assert (await client.post(f"/admin/refunds/{refund['id']}/approve", headers=h.ik(admin["headers"]))).status_code == 200

    # strangers cannot send it
    assert (await client.post(f"/admin/refunds/{refund['id']}/pay-gateway", headers=h.ik(w["buyer"]["headers"]))).status_code == 403
    # bKash refunds, but the response is lost: nothing recorded, admin retries, no second refund is sent
    bkash.lose_response.add("/refund/payment/transaction")
    r = await client.post(f"/admin/refunds/{refund['id']}/pay-gateway", headers=h.ik(admin["headers"]))
    assert r.status_code == 503
    r = await client.post(f"/admin/refunds/{refund['id']}/pay-gateway", headers=h.ik(admin["headers"]))
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "paid" and r.json()["trx_id"] == bkash.refunds[ref][0]["refundTrxId"]
    assert len(bkash.refunds[ref]) == 1 and bkash.refunds[ref][0]["refundAmount"] == "60.00"
    rep = await m.recon(client, w)
    assert rep["ok"] and rep["escrow_balance"] == "0.00"


async def test_manual_payment_cannot_be_refunded_by_api(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid, _ = await m.paid(client, w)
    await client.post(f"/orders/{oid}/cancel", headers=w["admin"]["headers"], json={"reason": "seller out of stock"})
    refund = (await client.get("/admin/refunds", headers=w["admin"]["headers"])).json()[0]
    assert refund["gateway_refund"] is False
    await client.post(f"/admin/refunds/{refund['id']}/approve", headers=h.ik(w["admin"]["headers"]))
    r = await client.post(f"/admin/refunds/{refund['id']}/pay-gateway", headers=h.ik(w["admin"]["headers"]))
    assert r.status_code == 400 and r.json()["detail"]["code"] == "refund_not_gateway"
    # settle it by hand so the after-test reconciliation sees a finished refund
    assert (await client.post(f"/admin/refunds/{refund['id']}/pay", headers=h.ik(w["admin"]["headers"]), json={"trx_id": m.trx("RF")})).status_code == 200
