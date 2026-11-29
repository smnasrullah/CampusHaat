"""Money in through a provider API (PAYMENT_MODE_<METHOD>=api). The manual TrxID path stays in services/payments.py.

Flow (bKash Tokenized Checkout):
  buyer: start_checkout  -> Payment INITIATED, order AWAITING_FEE_PAYMENT -> FEE_VERIFYING (amount locked in)
  buyer pays on bKash's page, bKash redirects the browser to our frontend with paymentID + status
  buyer: complete_from_return -> Execute (status=success) or Query (failure/cancel) -> _apply
  bKash IPN (SNS, signed) -> handle_bkash_ipn -> Query -> _apply           (lost redirect / execute timeout)
  scheduler / admin: poll -> Query, Execute if authorized, give up after GATEWAY_PAYMENT_MINUTES   (safety net)

Rules:
- Only the provider's API response is believed. The redirect's `status` and the IPN body only decide WHEN we ask.
- _confirm marks a payment VERIFIED only if provider ref, our invoice (= payment id), BDT, amount, a fresh TrxID and
  the order's current amount due all match. Anything else is parked as gateway_status="mismatch" for an admin.
- A payment is only marked FAILED after a successful Query says it is not Completed. We never Execute a FAILED
  payment, so a buyer is never charged for a payment we gave up on.
- Lock order is payment, then order (same as services/payments.py).
"""
from __future__ import annotations

import json
import logging
import uuid
from datetime import timedelta
from decimal import Decimal, InvalidOperation

import httpx
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.deps import audit
from app.core.errors import AppError, bad_request, forbidden, not_found, unavailable
from app.core.security import encrypt_str, normalize_bd_phone
from app.models import Order, Payment, UsedTrxId, User, WebhookEvent
from app.models.base import utcnow
from app.models.enums import LedgerTxnKind, OrderStatus as S, PaymentChannel, PaymentMethod, PaymentPurpose, PaymentStatus
from app.services import ledger, money_rules as mr, order_service, order_state
from app.services.idempotency import claim_trx
from app.services.payment_providers import GatewayResult, ProviderError, channel_for, provider_for, sns

log = logging.getLogger("campushaat.payments")

POLL_GRACE_SECONDS = 60  # let the buyer's own redirect finish before the poll touches a fresh checkout


def _app_error(e: ProviderError) -> AppError:
    return unavailable(e.code) if e.transient else bad_request(e.code)


async def _locked(db: AsyncSession, *where) -> Payment | None:
    stmt = select(Payment).where(*where)
    if ledger.is_postgres(db):
        stmt = stmt.with_for_update()
    return (await db.execute(stmt)).scalar_one_or_none()


def callback_url(order: Order, method: PaymentMethod) -> str:
    """The frontend page bKash sends the buyer's browser back to (it calls complete_from_return, signed in)."""
    return f"{get_settings().frontend_base_url.rstrip('/')}/app/orders/{order.id}/pay/{method.value}"


# ------------------------------------------------------------------ buyer
async def start_checkout(db: AsyncSession, order: Order, buyer: User, method: PaymentMethod) -> tuple[Payment, str]:
    if order.buyer_id != buyer.id:
        raise forbidden("not_order_buyer")
    if order.status != S.AWAITING_FEE_PAYMENT:
        raise bad_request("fee_payment_not_expected")
    if method not in (PaymentMethod.BKASH, PaymentMethod.NAGAD):
        raise bad_request("invalid_payment_method")
    if channel_for(method) != PaymentChannel.API:
        raise bad_request("gateway_disabled")
    fee, items = order_service.amount_parts(order)
    if fee + items <= 0:
        raise bad_request("nothing_to_pay")
    pay = Payment(
        id=uuid.uuid4(), payer_id=buyer.id, order_id=order.id, purpose=PaymentPurpose.ORDER if items else PaymentPurpose.DELIVERY_FEE,
        method=method, amount=fee + items, fee_amount=fee, items_amount=items, channel=PaymentChannel.API,
        status=PaymentStatus.INITIATED, gateway_expires_at=utcnow() + timedelta(minutes=get_settings().gateway_payment_minutes),
    )
    try:
        co = await provider_for(method, PaymentChannel.API).create_payment(
            invoice=str(pay.id), amount=pay.amount, payer_reference=order.order_no, callback_url=callback_url(order, method)
        )
    except ProviderError as e:
        raise _app_error(e) from e
    pay.gateway_ref, pay.gateway_status = co.gateway_ref, "Initiated"
    db.add(pay)
    # FEE_VERIFYING locks the amount: the buyer cannot change courier (and so the fee) while a checkout is open
    await order_service.apply_transition(db, order, S.FEE_VERIFYING, order_state.BUYER, buyer.id, f"{method.value} checkout started")
    await db.flush()
    return pay, co.redirect_url or ""


async def complete_from_return(db: AsyncSession, user: User, method: PaymentMethod, gateway_ref: str, status: str) -> Payment:
    """The buyer's browser came back from the provider. `status` (success|failure|cancel) is a hint, not proof."""
    p = await _locked(db, Payment.method == method, Payment.gateway_ref == gateway_ref)
    if p is None or p.payer_id != user.id:
        raise not_found("payment_not_found")  # same answer for "not yours" and "does not exist"
    if p.status != PaymentStatus.INITIATED:
        return p  # already settled (IPN or poll got there first): replaying the redirect changes nothing
    provider = provider_for(p.method, p.channel)
    if status == "success":
        try:
            return await _apply(db, p, await provider.execute(p.gateway_ref), terminal=False, actor_id=user.id)
        except ProviderError as e:
            log.info("execute did not complete payment %s: %s", p.id, e.provider_code or e.code)
            definitive = not e.transient  # bKash refused to execute: unless Query says Completed, it never will be
    else:
        definitive = True
    try:
        result = await provider.query(p.gateway_ref)
    except ProviderError:
        return p  # cannot tell yet; the poll will settle it
    return await _apply(db, p, result, terminal=definitive, actor_id=user.id, reason=f"{method.value} checkout {status}")


async def cancel_checkout(db: AsyncSession, order_id: uuid.UUID, buyer: User, payment_id: uuid.UUID) -> Payment:
    """Buyer gives up an open checkout to start again. Refused while the provider cannot be asked."""
    p = await _locked(db, Payment.id == payment_id)
    if p is None or p.payer_id != buyer.id or p.order_id != order_id:
        raise not_found("payment_not_found")
    if p.status != PaymentStatus.INITIATED:
        raise bad_request("payment_not_pending")
    try:
        result = await provider_for(p.method, p.channel).query(p.gateway_ref)
    except ProviderError as e:
        raise _app_error(e) from e
    return await _apply(db, p, result, terminal=True, actor_id=buyer.id, reason="cancelled by buyer")


# ------------------------------------------------------------------ settle
async def _apply(db, p: Payment, result: GatewayResult, *, terminal: bool, actor_id, reason: str = "") -> Payment:
    p.gateway_checked_at, p.gateway_status = utcnow(), (result.provider_status or p.gateway_status)
    if result.state == "completed":
        return await _confirm(db, p, result, actor_id)
    if terminal and p.status == PaymentStatus.INITIATED:
        await _fail(db, p, reason or "not completed at provider", actor_id)
    return p


async def _fail(db, p: Payment, reason: str, actor_id) -> None:
    p.status, p.reject_reason = PaymentStatus.FAILED, reason[:200]
    order = await order_service.get_order(db, p.order_id)
    if order.status == S.FEE_VERIFYING:
        await order_service.apply_transition(db, order, S.AWAITING_FEE_PAYMENT, order_state.SYSTEM, actor_id, f"{p.method.value} payment not completed")
    await audit(db, "payment.gateway_failed", actor_id, "payment", p.id, None, reason=reason[:100])


async def _confirm(db, p: Payment, r: GatewayResult, actor_id) -> Payment:
    if p.status == PaymentStatus.VERIFIED:
        return p  # idempotent: webhook + redirect + poll may all report the same completion
    if p.status != PaymentStatus.INITIATED:
        # we never execute a FAILED payment, so this means someone else captured it: a human must look
        p.gateway_status = "completed_after_failure"
        log.error("payment %s completed at provider after it was marked %s", p.id, p.status.value)
        await audit(db, "payment.gateway_anomaly", None, "payment", p.id, None, status=p.status.value)
        return p
    order = await order_service.get_order(db, p.order_id)
    fee, items = order_service.amount_parts(order)
    problems = [name for name, bad in (
        ("ref", r.gateway_ref != p.gateway_ref),
        ("invoice", r.invoice != str(p.id)),
        ("currency", r.currency != "BDT"),
        ("amount", r.amount is None or mr.q(r.amount) != mr.q(p.amount)),
        ("amount_due", mr.q(p.amount) != fee + items or mr.q(p.fee_amount) != fee or mr.q(p.items_amount) != items),
        ("trx", not r.trx_id),
        ("order_status", order.status != S.FEE_VERIFYING),
    ) if bad]
    if not problems and (await db.execute(select(UsedTrxId.trx_id).where(UsedTrxId.method == p.method, UsedTrxId.trx_id == r.trx_id.strip().upper()))).first():
        problems.append("trx_reused")
    if problems:
        p.gateway_status = "mismatch"
        log.error("payment %s provider result mismatch: %s", p.id, ",".join(problems))
        await audit(db, "payment.gateway_mismatch", None, "payment", p.id, None, problems=",".join(problems))
        return p
    p.trx_id = await claim_trx(db, p.method, r.trx_id, "payment", p.id)
    if r.payer_account and (phone := normalize_bd_phone(r.payer_account)):
        p.sender_number_enc = encrypt_str(phone)  # where an admin-sent refund would go
    p.status, p.verified_by, p.verified_at = PaymentStatus.VERIFIED, None, utcnow()
    await order_service.apply_transition(db, order, S.COURIER_ASSIGNED, order_state.SYSTEM, actor_id, f"{p.method.value} payment confirmed")
    await ledger.post(
        db, LedgerTxnKind.PAYMENT, f"payment:{p.id}", mr.payment_lines(p.payer_id, p.amount),
        order_id=order.id, payment_id=p.id, actor_id=None, memo=f"{p.method.value} api {p.trx_id}",
    )
    await audit(db, "payment.gateway_verified", None, "payment", p.id, None, amount=str(p.amount))
    return p


# ------------------------------------------------------------------ safety net
async def poll(db: AsyncSession, actor_id: uuid.UUID | None = None, limit: int = 100) -> dict:
    """Settle every open API checkout: confirm completed ones, execute authorized ones whose redirect was lost,
    give up expired ones. Each payment in its own savepoint: one provider error does not undo the others."""
    cutoff = utcnow() - timedelta(seconds=POLL_GRACE_SECONDS)
    ids = (await db.execute(
        select(Payment.id).where(
            Payment.channel == PaymentChannel.API, Payment.status == PaymentStatus.INITIATED, Payment.created_at <= cutoff,
            or_(Payment.gateway_status.is_(None), Payment.gateway_status != "mismatch"),
        ).order_by(Payment.created_at).limit(limit)
    )).scalars().all()
    counts = {"checked": 0, "verified": 0, "failed": 0, "pending": 0, "errors": 0}
    for pid in ids:
        counts["checked"] += 1
        try:
            async with db.begin_nested():
                p = await _locked(db, Payment.id == pid)
                if p is None or p.status != PaymentStatus.INITIATED:
                    continue
                provider = provider_for(p.method, p.channel)
                result = await provider.query(p.gateway_ref)
                if result.state != "completed" and result.customer_authorized:
                    try:
                        result = await provider.execute(p.gateway_ref)  # buyer paid on bKash, the redirect never came back
                    except ProviderError:
                        result = await provider.query(p.gateway_ref)
                expired = p.gateway_expires_at is not None and p.gateway_expires_at <= utcnow()
                await _apply(db, p, result, terminal=expired, actor_id=actor_id, reason="checkout expired")
                key = {PaymentStatus.VERIFIED: "verified", PaymentStatus.FAILED: "failed"}.get(p.status, "pending")
                counts[key] += 1
        except (ProviderError, AppError) as e:
            counts["errors"] += 1
            log.warning("poll payment %s: %s", pid, getattr(e, "code", type(e).__name__))
    return counts


# ------------------------------------------------------------------ bKash IPN (AWS SNS)
async def handle_bkash_ipn(db: AsyncSession, msg: dict) -> str:
    """Returns the outcome word. Raises sns.SnsError (-> 403) if the message is not authentic."""
    s = get_settings()
    await sns.verify(msg, s.bkash_ipn_topic_arn, s.webhook_max_age_minutes)
    ev = WebhookEvent(provider=PaymentMethod.BKASH, message_id=str(msg["MessageId"])[:120], kind=str(msg["Type"])[:40], outcome="received")
    try:
        async with db.begin_nested():
            db.add(ev)
    except IntegrityError:
        return "duplicate"  # replay of a message we already processed

    if msg["Type"] == "SubscriptionConfirmation":
        url = msg.get("SubscribeURL") or ""
        if not sns.is_aws_sns_url(url):
            ev.outcome = "bad_subscribe_url"
            return ev.outcome
        try:
            async with httpx.AsyncClient(timeout=10, transport=sns.CERT_TRANSPORT, follow_redirects=False) as c:
                (await c.get(url)).raise_for_status()
        except httpx.HTTPError as e:
            raise unavailable("webhook_subscribe_failed") from e
        ev.outcome = "subscribed"
        return ev.outcome
    if msg["Type"] != "Notification":
        ev.outcome = "ignored"
        return ev.outcome

    try:
        body = json.loads(msg["Message"])
        invoice = uuid.UUID(str(body.get("merchantInvoiceNumber")))
        amount = Decimal(str(body.get("amount")))
    except (ValueError, TypeError, AttributeError, InvalidOperation):
        ev.outcome = "unrelated"  # not one of our checkouts (e.g. a payment by QR or the bKash app)
        return ev.outcome
    p = await _locked(db, Payment.id == invoice)
    if p is None or p.method != PaymentMethod.BKASH or p.channel != PaymentChannel.API:
        ev.outcome = "unrelated"
        return ev.outcome
    ev.payment_id = p.id
    if p.status == PaymentStatus.VERIFIED:
        ev.outcome = "already_verified"
        return ev.outcome
    if body.get("currency") != "BDT" or mr.q(amount) != mr.q(p.amount):
        ev.outcome = "mismatch"
        await audit(db, "payment.webhook_mismatch", None, "payment", p.id, None)
        return ev.outcome
    try:
        result = await provider_for(p.method, p.channel).query(p.gateway_ref)  # believe the API, not the notification
    except ProviderError as e:
        raise _app_error(e) from e  # rolled back incl. the event row -> SNS retries later
    ipn_trx = str(body.get("trxID") or "").strip().upper()
    if ipn_trx and result.trx_id and ipn_trx != result.trx_id.strip().upper():
        ev.outcome = "mismatch"
        await audit(db, "payment.webhook_mismatch", None, "payment", p.id, None)
        return ev.outcome
    await _apply(db, p, result, terminal=False, actor_id=None)
    ev.outcome = p.status.value if p.gateway_status != "mismatch" else "mismatch"
    return ev.outcome
