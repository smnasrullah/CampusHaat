"""bKash Instant Payment Notification (AWS SNS): only authentic, fresh, first-time messages from our topic count,
and even those only make us ask bKash's API. Forged and replayed notifications are rejected."""
import base64
import copy
import json
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.x509.oid import NameOID
from sqlalchemy import func, select

from app.core.db import SessionLocal
from app.models import AuditLog, LedgerTransaction, WebhookEvent
from app.services.payment_providers import sns
from tests import helpers as h
from tests import money_flow as m

TOPIC = "arn:aws:sns:ap-southeast-1:000000000000:bkash-ipn-test"
CERT_URL = "https://sns.ap-southeast-1.amazonaws.com/SimpleNotificationService-test.pem"
SUBSCRIBE_URL = "https://sns.ap-southeast-1.amazonaws.com/?Action=ConfirmSubscription&Token=t"


def _key_and_cert():
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "sns.amazonaws.com")])
    now = datetime.now(UTC)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(x509.random_serial_number()).not_valid_before(now - timedelta(days=1)).not_valid_after(now + timedelta(days=1))
            .sign(key, hashes.SHA256()))
    return key, cert.public_bytes(serialization.Encoding.PEM)


KEY, PEM = _key_and_cert()
OTHER_KEY, _ = _key_and_cert()


@pytest.fixture
def aws(monkeypatch, settings, bkash):
    """Serve our test certificate as if from SNS, and record every URL the webhook code fetches."""
    settings(bkash_ipn_topic_arn=TOPIC)
    fetched: list[str] = []

    def handler(req: httpx.Request) -> httpx.Response:
        fetched.append(str(req.url))
        if str(req.url) == CERT_URL:
            return httpx.Response(200, content=PEM)
        if str(req.url).startswith("https://sns.ap-southeast-1.amazonaws.com/?Action=ConfirmSubscription"):
            return httpx.Response(200, text="<ConfirmSubscriptionResponse/>")
        return httpx.Response(404)

    monkeypatch.setattr(sns, "CERT_TRANSPORT", httpx.MockTransport(handler))
    sns._cert_cache.clear()
    return fetched


def sign(msg: dict, key=KEY, version: str = "1") -> dict:
    msg = {**msg, "SignatureVersion": version, "SigningCertURL": msg.get("SigningCertURL", CERT_URL)}
    algo = hashes.SHA1() if version == "1" else hashes.SHA256()  # noqa: S303 - what SNS v1 uses
    msg["Signature"] = base64.b64encode(key.sign(sns.canonical(msg), padding.PKCS1v15(), algo)).decode()
    return msg


def notification(payment_id: str, amount: str, trx: str, **over) -> dict:
    body = {"trxID": trx, "transactionStatus": "Completed", "amount": amount, "currency": "BDT", "merchantInvoiceNumber": payment_id,
            "transactionReference": "", "debitMSISDN": "01712345678", "transactionType": "10002294"} | over
    return {"Type": "Notification", "MessageId": str(uuid.uuid4()), "TopicArn": TOPIC, "Message": json.dumps(body),
            "Timestamp": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z"), "UnsubscribeURL": "https://sns.ap-southeast-1.amazonaws.com/?Action=Unsubscribe"}


async def post(client, msg: dict) -> httpx.Response:
    return await client.post("/payments/webhooks/bkash", content=json.dumps(msg), headers={"Content-Type": "text/plain; charset=UTF-8"})


async def checkout_completed_at_bkash(client, w, bkash) -> tuple[str, dict]:
    """A checkout bKash captured, but whose result never reached us (lost redirect + lost execute response)."""
    oid = await m.awaiting_payment(client, w, fee="60")
    pay = (await client.post(f"/orders/{oid}/gateway-payment", headers=h.ik(w["buyer"]["headers"]), json={"method": "bkash"})).json()["payment"]
    bkash.complete(bkash.last)
    return oid, pay | {"trx": bkash.payments[bkash.last]["trx"]}


async def status(client, w, oid) -> str:
    return (await client.get(f"/orders/{oid}", headers=w["buyer"]["headers"])).json()["status"]


async def ledger_payments() -> int:
    async with SessionLocal() as db:
        return (await db.execute(select(func.count()).select_from(LedgerTransaction).where(LedgerTransaction.kind == "payment"))).scalar_one()


async def test_authentic_notification_confirms_and_replays_are_ignored(client, totp_clock, bkash, aws):
    w = await m.world(client, totp_clock)
    oid, pay = await checkout_completed_at_bkash(client, w, bkash)
    msg = sign(notification(pay["id"], "60.00", pay["trx"]))

    r = await post(client, msg)
    assert r.status_code == 200 and r.json() == {"status": "verified"}, r.text
    assert await status(client, w, oid) == "courier_assigned" and await ledger_payments() == 1
    assert bkash.calls[-1] == "/query/payment"  # confirmed by asking bKash, not by believing the message

    # exact replay: same MessageId
    r = await post(client, msg)
    assert r.json() == {"status": "duplicate"}
    # re-sent with a new MessageId (validly signed): nothing more happens either
    r = await post(client, sign(notification(pay["id"], "60.00", pay["trx"])))
    assert r.json() == {"status": "already_verified"}
    assert await ledger_payments() == 1
    async with SessionLocal() as db:
        assert (await db.execute(select(func.count()).select_from(WebhookEvent))).scalar_one() == 2


async def test_sha256_signatures_are_accepted(client, totp_clock, bkash, aws):
    w = await m.world(client, totp_clock)
    oid, pay = await checkout_completed_at_bkash(client, w, bkash)
    r = await post(client, sign(notification(pay["id"], "60.00", pay["trx"]), version="2"))
    assert r.json() == {"status": "verified"}


@pytest.mark.parametrize("forge", [
    "tampered_amount", "tampered_invoice", "other_key", "evil_cert_host", "http_cert", "wrong_topic", "stale", "future",
    "no_signature", "bad_version", "message_as_object",
])
async def test_forged_notifications_are_rejected(client, totp_clock, bkash, aws, forge):
    w = await m.world(client, totp_clock)
    oid, pay = await checkout_completed_at_bkash(client, w, bkash)
    good = sign(notification(pay["id"], "60.00", pay["trx"]))
    old = (datetime.now(UTC) - timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    soon = (datetime.now(UTC) + timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    msg = {
        "tampered_amount": lambda: good | {"Message": good["Message"].replace('"60.00"', '"6.00"')},
        "tampered_invoice": lambda: good | {"Message": good["Message"].replace(pay["id"], str(uuid.uuid4()))},
        "other_key": lambda: sign(notification(pay["id"], "60.00", pay["trx"]), key=OTHER_KEY),
        "evil_cert_host": lambda: sign(notification(pay["id"], "60.00", pay["trx"]) | {"SigningCertURL": "https://sns.evil.example/cert.pem"}),
        "http_cert": lambda: sign(notification(pay["id"], "60.00", pay["trx"]) | {"SigningCertURL": CERT_URL.replace("https", "http")}),
        "wrong_topic": lambda: sign(notification(pay["id"], "60.00", pay["trx"]) | {"TopicArn": TOPIC + "-other"}),
        "stale": lambda: sign(notification(pay["id"], "60.00", pay["trx"]) | {"Timestamp": old}),
        "future": lambda: sign(notification(pay["id"], "60.00", pay["trx"]) | {"Timestamp": soon}),
        "no_signature": lambda: {k: v for k, v in good.items() if k != "Signature"},
        "bad_version": lambda: good | {"SignatureVersion": "3"},
        "message_as_object": lambda: good | {"Message": json.loads(good["Message"])},
    }[forge]()
    r = await post(client, msg)
    assert r.status_code == 403 and r.json()["detail"]["code"] == "invalid_signature", r.text
    assert await status(client, w, oid) == "fee_verifying" and await ledger_payments() == 0
    assert not any("evil" in u for u in aws)  # never fetch a certificate from a host that is not SNS
    async with SessionLocal() as db:
        assert (await db.execute(select(func.count()).select_from(WebhookEvent))).scalar_one() == 0
        refused = (await db.execute(select(AuditLog).where(AuditLog.action == "webhook.refused"))).scalar_one()
    assert "01712345678" not in str(refused.meta)


async def test_unconfigured_topic_refuses_everything(client, totp_clock, bkash, aws, settings):
    settings(bkash_ipn_topic_arn="")
    w = await m.world(client, totp_clock)
    oid, pay = await checkout_completed_at_bkash(client, w, bkash)
    r = await post(client, sign(notification(pay["id"], "60.00", pay["trx"])))
    assert r.status_code == 403 and await status(client, w, oid) == "fee_verifying"


async def test_signed_but_wrong_amount_is_not_paid(client, totp_clock, bkash, aws):
    """Authentic message whose amount disagrees with what this payment is for: recorded, never paid."""
    w = await m.world(client, totp_clock)
    oid, pay = await checkout_completed_at_bkash(client, w, bkash)
    r = await post(client, sign(notification(pay["id"], "6.00", pay["trx"])))
    assert r.json() == {"status": "mismatch"} and await status(client, w, oid) == "fee_verifying"
    r = await post(client, sign(notification(pay["id"], "60.00", "NOTTHETRX1")))
    assert r.json() == {"status": "mismatch"} and await ledger_payments() == 0


async def test_notification_alone_never_marks_paid(client, totp_clock, bkash, aws):
    """Signed notification for a checkout bKash has NOT captured: the API says Initiated, so nothing changes."""
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w, fee="60")
    pay = (await client.post(f"/orders/{oid}/gateway-payment", headers=h.ik(w["buyer"]["headers"]), json={"method": "bkash"})).json()["payment"]
    r = await post(client, sign(notification(pay["id"], "60.00", "BKT9999999")))
    assert r.json() == {"status": "initiated"} and await status(client, w, oid) == "fee_verifying"
    assert "/payment/execute" not in bkash.calls


async def test_unrelated_and_malformed_messages(client, totp_clock, bkash, aws):
    r = await post(client, sign(notification(str(uuid.uuid4()), "60.00", "BKT1")))  # e.g. a QR payment, not our checkout
    assert r.json() == {"status": "unrelated"}
    r = await post(client, sign(notification("not-a-uuid", "60.00", "BKT1")))
    assert r.json() == {"status": "unrelated"}
    assert (await client.post("/payments/webhooks/bkash", content=b"not json")).status_code == 400
    assert (await client.post("/payments/webhooks/bkash", content=b"x" * (70 * 1024))).status_code == 413


async def test_subscription_confirmation(client, totp_clock, bkash, aws):
    base = {"Type": "SubscriptionConfirmation", "MessageId": str(uuid.uuid4()), "TopicArn": TOPIC, "Token": "t",
            "Message": "You have chosen to subscribe", "SubscribeURL": SUBSCRIBE_URL,
            "Timestamp": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z")}
    r = await post(client, sign(base))
    assert r.json() == {"status": "subscribed"} and SUBSCRIBE_URL in aws
    evil = copy.deepcopy(base) | {"MessageId": str(uuid.uuid4()), "SubscribeURL": "https://evil.example/confirm"}
    r = await post(client, sign(evil))
    assert r.json() == {"status": "bad_subscribe_url"} and not any("evil" in u for u in aws)
