"""Notifications: which events go to email / push, preferences, the message digest, retries, push subscriptions
(including that the server can only be pointed at real push services) and the delivery worker."""
import base64
from datetime import timedelta

import pytest
from sqlalchemy import select, update

from app.core import messaging, webpush
from app.core.db import SessionLocal
from app.models import Message, NotificationDelivery, NotificationPreference, PushSubscription
from app.models.base import utcnow
from app.models.enums import DeliveryChannel, DeliveryStatus
from app.services import notifications
from tests import helpers as h
from tests.test_order_flow import place, world

EVENTS = ["offer_new", "offer_selected", "fee_verified", "delivered", "message", "kyc", "invite", "new_request"]


def keys() -> dict:
    b64 = lambda raw: base64.urlsafe_b64encode(raw).rstrip(b"=").decode()  # noqa: E731
    return {"p256dh": b64(b"\x04" + b"k" * 64), "auth": b64(b"a" * 16)}


def endpoint(name: str) -> str:
    return f"https://fcm.googleapis.com/fcm/send/{name}"


async def subscribe(client, user, name: str):
    r = await client.post("/notifications/push/subscriptions", headers=user["headers"], json={"endpoint": endpoint(name), "keys": keys()})
    assert r.status_code == 204, r.text
    return endpoint(name)


async def deliveries(user_id: str | None = None) -> list[NotificationDelivery]:
    async with SessionLocal() as db:
        rows = (await db.execute(select(NotificationDelivery).order_by(NotificationDelivery.created_at))).scalars().all()
    return [d for d in rows if user_id is None or str(d.user_id) == user_id]


async def send_due() -> dict:
    return await notifications.deliver_due(SessionLocal)


async def make_due() -> None:
    async with SessionLocal() as db:
        await db.execute(update(NotificationDelivery).values(next_attempt_at=utcnow()))
        await db.commit()


def mails(user) -> list[str]:
    return [m.template for m in messaging.outbox if m.kind == "email" and m.to == user["email"] and m.template in notifications.templates.NOTIFY]


def pushes(url: str) -> list[dict]:
    return [p.payload for p in webpush.outbox if p.endpoint == url]


# ----------------------------------------------------------------- events
async def test_order_events_reach_email_and_push_in_the_users_language(client, totp_clock):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    await send_due()  # the sign-up KYC approvals
    messaging.outbox.clear()
    urls = {name: await subscribe(client, who, name) for name, who in (("buyer", buyer), ("seller", seller), ("courier", courier))}
    assert (await client.patch("/me", headers=seller["headers"], json={"language": "en"})).status_code == 200

    oid = (await place(client, buyer, listing, dhaka)).json()["id"]
    await client.post(f"/orders/{oid}/accept", headers=seller["headers"])
    offer = (await client.post(f"/delivery/requests/{oid}/offer", headers=courier["headers"], json={"fee": "50", "eta_minutes": 60})).json()
    await client.post(f"/delivery/requests/{oid}/offer", headers=courier["headers"], json={"fee": "45", "eta_minutes": 60})  # edited offer
    await client.post(f"/orders/{oid}/offers/{offer['id']}/select", headers=buyer["headers"])
    await client.post(f"/orders/{oid}/fee-payment", headers=h.ik(buyer["headers"]), json={"method": "bkash", "sender_number": "01712345678", "trx_id": "NOTIFTRX01"})
    pid = (await client.get("/admin/payments", headers=admin["headers"])).json()[0]["id"]
    assert (await client.post(f"/admin/payments/{pid}/verify", headers=h.ik(admin["headers"]))).status_code == 200
    for step in ("picked-up", "out-for-delivery", "delivered"):
        assert (await client.post(f"/orders/{oid}/courier/{step}", headers=courier["headers"], json=h.proof(step))).status_code == 200

    counts = await send_due()
    assert counts["failed"] == 0 and counts["sent"] > 0
    assert mails(buyer) == ["delivery_offer", "fee_verified", "order_delivered"]  # the edited offer did not mail again
    assert mails(seller) == ["fee_verified", "order_delivered"]
    assert mails(courier) == ["offer_selected", "pickup_ready"]  # the courier did the delivering: no mail to themself
    assert [p["url"] for p in pushes(urls["courier"])][:2] == ["/delivery/requests", f"/delivery/jobs/{oid}"]  # the request, then the choice
    assert pushes(urls["buyer"])[0]["url"] == f"/app/orders/{oid}"
    assert "অফার" in pushes(urls["buyer"])[0]["title"] and pushes(urls["seller"])[0]["title"].startswith("Payment verified")
    mail = h.sent("email", "order_delivered", seller["email"])
    assert f"http://web.test/app/orders/{oid}" in mail.body and "http://web.test/app/settings/notifications" in mail.body
    assert "Dhanmondi" not in mail.body and "+880" not in mail.body  # nothing personal leaves the app

    assert await send_due() == {"pending": 0, "sent": 0, "skipped": 0, "failed": 0}  # nothing twice


async def test_nid_result_is_sent_also_when_the_account_gets_closed(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    good, bad = await h.register(client, totp_clock, account_type="delivery"), await h.register(client, totp_clock, account_type="delivery")
    await h.verify_user(client, totp_clock, admin, good)
    kid = (await h.submit_kyc(client, bad, "1998000000123")).json()["id"]
    r = await client.post(f"/admin/kyc/{kid}/reject", headers=admin["headers"], json={"reason": "photo unreadable PRIVATE-NOTE"})
    assert r.status_code == 200, r.text
    await send_due()
    assert mails(good) == ["kyc_approved"] and mails(bad) == ["kyc_rejected"]
    assert "PRIVATE-NOTE" not in h.sent("email", "kyc_rejected", bad["email"]).body


# ------------------------------------------------------------ preferences
async def test_preferences_default_on_and_are_per_user_and_per_channel(client, totp_clock):
    a, b = await h.register(client, totp_clock), await h.register(client, totp_clock)
    r = await client.get("/notifications/preferences", headers=a["headers"])
    assert r.json()["preferences"] == {e: {"email": True, "push": True} for e in EVENTS}
    r = await client.patch("/notifications/preferences", headers=a["headers"], json={"preferences": {"kyc": {"email": False}}})
    assert r.status_code == 200 and r.json()["preferences"]["kyc"] == {"email": False, "push": True}
    await client.patch("/notifications/preferences", headers=a["headers"], json={"preferences": {"message": {"push": False}}})
    mine = (await client.get("/notifications/preferences", headers=a["headers"])).json()["preferences"]
    assert mine["kyc"]["email"] is False and mine["message"]["push"] is False and mine["delivered"] == {"email": True, "push": True}
    assert (await client.get("/notifications/preferences", headers=b["headers"])).json()["preferences"]["kyc"]["email"] is True
    for bad in ({"nope": {"email": False}}, {"kyc": {"pigeon": False}}, {"kyc": {"email": "maybe"}}):
        assert (await client.patch("/notifications/preferences", headers=a["headers"], json={"preferences": bad})).status_code == 422
    assert (await client.get("/notifications/preferences")).status_code == 401
    assert (await client.patch("/notifications/preferences", json={"preferences": {}})).status_code == 401


async def test_switched_off_channels_are_skipped(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock, account_type="delivery")
    url = await subscribe(client, u, "pref")
    await client.patch("/notifications/preferences", headers=u["headers"], json={"preferences": {"kyc": {"email": False}}})
    await h.verify_user(client, totp_clock, admin, u)
    counts = await send_due()
    assert mails(u) == [] and len(pushes(url)) == 1 and counts["skipped"] == 1
    states = {d.channel: d.status for d in await deliveries(u["id"])}
    assert states == {DeliveryChannel.EMAIL: DeliveryStatus.SKIPPED, DeliveryChannel.PUSH: DeliveryStatus.SENT}


async def test_daily_email_cap(client, totp_clock, settings):
    settings(notification_emails_per_user_per_day=2)
    u = await h.register(client, totp_clock)
    async with SessionLocal() as db:
        for _ in range(4):
            await notifications.notify(db, __import__("uuid").UUID(u["id"]), "kyc_approved")
        await db.commit()
    await send_due()
    assert len(mails(u)) == 2


# ----------------------------------------------------------------- digest
async def age_messages(minutes: int) -> None:
    """Make every message `minutes` older (user messages may be updated; system messages may not)."""
    async with SessionLocal() as db:
        for m in (await db.execute(select(Message).where(Message.is_system.is_(False)))).scalars():
            m.created_at = m.created_at - timedelta(minutes=minutes)
        await db.commit()


async def plan() -> int:
    async with SessionLocal() as db:
        return await notifications.plan_message_digests(db)


async def test_unread_messages_become_one_digest_not_one_mail_each(client, totp_clock):
    a, b = await h.register(client, totp_clock), await h.register(client, totp_clock)
    url = await subscribe(client, b, "digest")
    conv = (await client.post("/conversations", headers=a["headers"], json={"other_user_id": b["id"]})).json()["id"]
    await client.post(f"/conversations/{conv}/request/accept", headers=b["headers"])  # strangers: a message request first
    say = lambda text: client.post(f"/conversations/{conv}/messages", headers=a["headers"], json={"body": text})  # noqa: E731
    for i in range(3):
        await say(f"secret number {i}")
    assert await deliveries() == []  # a message itself never queues mail
    assert await plan() == 0  # too fresh: the reader gets a chance first
    await age_messages(5)
    assert await plan() == 1  # push after 2 minutes ...
    assert await plan() == 0
    await send_due()
    assert len(pushes(url)) == 1 and pushes(url)[0]["url"] == "/app/messages" and "৩" in pushes(url)[0]["body"]
    assert mails(b) == []
    await age_messages(30)
    await plan()  # ... email after 30
    await send_due()
    assert mails(b) == ["message_digest"] and mails(a) == []
    assert "secret" not in h.sent("email", "message_digest", b["email"]).body + str(pushes(url))

    # more messages inside the interval: still quiet
    await say("again")
    await age_messages(40)
    assert await plan() == 0
    # after the interval, only what the last digest did not cover
    async with SessionLocal() as db:
        pref = (await db.execute(select(NotificationPreference))).scalar_one()
        pref.push_digest_at = utcnow() - timedelta(minutes=16)
        pref.push_digest_until = utcnow() - timedelta(minutes=50)
        await db.commit()
    assert await plan() == 1
    assert (await deliveries(b["id"]))[-1].params == {"count": 1, "conversations": 1}


async def test_digest_ignores_read_system_and_blocked_messages(client, totp_clock):
    a, b = await h.register(client, totp_clock), await h.register(client, totp_clock)
    conv = (await client.post("/conversations", headers=a["headers"], json={"other_user_id": b["id"], "first_message": "hi"})).json()["id"]
    await client.post(f"/conversations/{conv}/request/accept", headers=b["headers"])
    await age_messages(60)
    assert await plan() == 2  # push and email for b
    await client.get(f"/conversations/{conv}/messages", headers=b["headers"])  # read before it was sent
    counts = await send_due()
    assert counts["sent"] == 0 and counts["skipped"] == 2 and mails(b) == []

    c, d = await h.register(client, totp_clock), await h.register(client, totp_clock)
    await client.post("/conversations", headers=c["headers"], json={"other_user_id": d["id"], "first_message": "spam"})
    await client.post("/blocks", headers=d["headers"], json={"user_id": c["id"]})
    await age_messages(60)
    assert await plan() == 0

    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    await place(client, buyer, listing, dhaka)  # order chat with only a system message
    await age_messages(60)
    assert await plan() == 0


async def test_no_digest_for_message_requests_muted_or_removed_messages(client, totp_clock):
    """A stranger must not be able to make us mail or push someone; mute and delete are respected too."""
    a, b = await h.register(client, totp_clock), await h.register(client, totp_clock)
    conv = (await client.post("/conversations", headers=a["headers"], json={"other_user_id": b["id"], "first_message": "buy my course"})).json()["id"]
    await age_messages(60)
    assert await plan() == 0  # a pending request: in-app only
    await client.post(f"/conversations/{conv}/request/accept", headers=b["headers"])
    await client.put(f"/conversations/{conv}/mute", headers=b["headers"], json={"hours": 24})
    assert await plan() == 0  # muted
    await client.put(f"/conversations/{conv}/mute", headers=b["headers"], json={})
    msg = (await client.get(f"/conversations/{conv}/messages", headers=a["headers"])).json()[0]
    await client.delete(f"/conversations/{conv}/messages/{msg['id']}", headers=a["headers"])
    assert await plan() == 0  # removed before anyone was told


# ---------------------------------------------------------------- retries
async def kyc_notice(client, user_id: str) -> None:
    import uuid

    async with SessionLocal() as db:
        await notifications.notify(db, uuid.UUID(user_id), "kyc_approved")
        await db.commit()


async def test_failures_are_retried_with_backoff_then_given_up(client, totp_clock, monkeypatch):
    u = await h.register(client, totp_clock)
    url = await subscribe(client, u, "flaky")
    webpush.failing_endpoints.add(url)

    async def broken(*args, **kwargs):
        raise OSError("smtp down")

    monkeypatch.setattr(messaging, "deliver_email", broken)
    await kyc_notice(client, u["id"])
    before = utcnow()
    assert (await send_due())["pending"] == 2
    assert all(d.attempts == 1 and d.next_attempt_at > before + timedelta(seconds=50) for d in await deliveries(u["id"]))
    assert await send_due() == {"pending": 0, "sent": 0, "skipped": 0, "failed": 0}  # backing off
    for _ in range(len(notifications.RETRY_MINUTES)):
        await make_due()
        await send_due()
    assert {d.status for d in await deliveries(u["id"])} == {DeliveryStatus.FAILED}
    assert {d.attempts for d in await deliveries(u["id"])} == {5}


async def test_a_recovered_gateway_sends_the_queued_notice(client, totp_clock, monkeypatch):
    u = await h.register(client, totp_clock)
    real = messaging.deliver_email

    async def broken(*args, **kwargs):
        raise OSError("down")

    monkeypatch.setattr(messaging, "deliver_email", broken)
    await kyc_notice(client, u["id"])
    await send_due()
    monkeypatch.setattr(messaging, "deliver_email", real)
    await make_due()
    assert (await send_due())["sent"] == 1 and mails(u) == ["kyc_approved"]


async def test_worker_script_runs_one_pass(client, totp_clock):
    from app.scripts.deliver_notifications import once

    u = await h.register(client, totp_clock)
    await kyc_notice(client, u["id"])
    assert (await once())["sent"] == 1


# ---------------------------------------------------------- subscriptions
@pytest.mark.parametrize(
    "url",
    [
        "http://fcm.googleapis.com/fcm/send/x",
        "https://localhost/x",
        "https://127.0.0.1/x",
        "https://169.254.169.254/latest/meta-data",
        "https://api:8000/api/v1/admin/stats",
        "https://evil.example/push",
        "https://fcm.googleapis.com.evil.example/x",
        "https://evilpush.apple.com.example/x",
        "https://user:pw@fcm.googleapis.com/x",
        "https://fcm.googleapis.com:8443/x",
        "https://evil.example\\@fcm.googleapis.com/x",
        "https://[::1/x",
        "file:///etc/passwd",
    ],
)
async def test_push_endpoint_must_be_a_real_push_service(client, totp_clock, url):
    u = await h.register(client, totp_clock)
    r = await client.post("/notifications/push/subscriptions", headers=u["headers"], json={"endpoint": url, "keys": keys()})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "invalid_push_subscription", url


async def test_subscription_keys_config_encryption_and_ownership(client, totp_clock, settings):
    a, b = await h.register(client, totp_clock), await h.register(client, totp_clock)
    assert (await client.get("/notifications/push/config", headers=a["headers"])).json() == {"enabled": True, "public_key": ""}
    for path in ("/notifications/push/subscriptions", "/notifications/push/unsubscribe"):
        assert (await client.post(path, json={"endpoint": endpoint("x"), "keys": keys()})).status_code == 401
    bad = {"endpoint": endpoint("x"), "keys": {"p256dh": "A" * 40, "auth": keys()["auth"]}}
    assert (await client.post("/notifications/push/subscriptions", headers=a["headers"], json=bad)).status_code == 400
    for host in ("https://updates.push.services.mozilla.com/wpush/v2/x", "https://web.push.apple.com/x", "https://db5p.notify.windows.com/w/?token=x"):
        assert (await client.post("/notifications/push/subscriptions", headers=a["headers"], json={"endpoint": host, "keys": keys()})).status_code == 204

    url = await subscribe(client, a, "shared-browser")
    async with SessionLocal() as db:
        rows = (await db.execute(select(PushSubscription))).scalars().all()
        assert all("fcm.googleapis" not in r.endpoint_enc and "fcm" not in r.endpoint_idx for r in rows)
    # someone else cannot remove it
    assert (await client.post("/notifications/push/unsubscribe", headers=b["headers"], json={"endpoint": url})).status_code == 204
    async with SessionLocal() as db:
        assert len((await db.execute(select(PushSubscription))).scalars().all()) == 4
    # the same browser signs in as b: the device now gets b's notices only
    await subscribe(client, b, "shared-browser")
    await kyc_notice(client, a["id"])
    await send_due()
    assert pushes(url) == []
    assert (await client.post("/notifications/push/unsubscribe", headers=b["headers"], json={"endpoint": url})).status_code == 204
    async with SessionLocal() as db:
        assert len((await db.execute(select(PushSubscription))).scalars().all()) == 3

    settings(push_backend="disabled")
    assert (await client.get("/notifications/push/config", headers=a["headers"])).json() == {"enabled": False, "public_key": None}
    r = await client.post("/notifications/push/subscriptions", headers=a["headers"], json={"endpoint": url, "keys": keys()})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "push_disabled"


async def test_logged_out_and_expired_devices_get_nothing_and_are_forgotten(client, totp_clock):
    u = await h.register(client, totp_clock)
    old = await subscribe(client, u, "old-phone")
    await h.login(client, totp_clock, u)
    new = await subscribe(client, u, "new-phone")
    assert (await client.post("/me/sessions/revoke-all", headers=u["headers"], json={"keep_current": True})).status_code < 300
    await kyc_notice(client, u["id"])
    await send_due()
    assert pushes(old) == [] and len(pushes(new)) == 1
    async with SessionLocal() as db:
        assert len((await db.execute(select(PushSubscription))).scalars().all()) == 1


async def test_expired_browser_subscription_is_deleted(client, totp_clock):
    u = await h.register(client, totp_clock)
    url = await subscribe(client, u, "gone")
    webpush.gone_endpoints.add(url)
    await kyc_notice(client, u["id"])
    await send_due()
    async with SessionLocal() as db:
        assert (await db.execute(select(PushSubscription))).first() is None
    assert {d.status for d in await deliveries(u["id"]) if d.channel == DeliveryChannel.PUSH} == {DeliveryStatus.SKIPPED}


async def test_old_deliveries_are_purged(client, totp_clock):
    u = await h.register(client, totp_clock)
    await kyc_notice(client, u["id"])
    await send_due()
    async with SessionLocal() as db:
        await db.execute(update(NotificationDelivery).values(created_at=utcnow() - timedelta(days=31)))
        await db.commit()
        await notifications.purge_old_deliveries(db)
    assert await deliveries() == []


# --------------------------------------------------------- real web push
def test_generated_vapid_keys_work_with_pywebpush_and_410_means_gone(settings, monkeypatch):
    """The real library encrypts and signs with our keys; only the HTTP POST is faked."""
    import requests
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    from app.scripts.gen_secrets import b64, vapid_keys

    public, private = vapid_keys()
    settings(push_backend="webpush", vapid_public_key=public, vapid_private_key=private, vapid_subject="mailto:ops@example.invalid")
    browser = ec.generate_private_key(ec.SECP256R1()).public_key()
    p256dh = b64(browser.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint))
    sent, status = [], [201]

    def post(self, url, data=None, headers=None, timeout=None, **kw):
        sent.append((url, data, headers, self.max_redirects))
        r = requests.Response()
        r.status_code = status[0]
        return r

    monkeypatch.setattr(requests.Session, "post", post)
    sub = {"endpoint": endpoint("real"), "keys": {"p256dh": p256dh, "auth": b64(b"a" * 16)}}
    webpush._send(sub, '{"title": "গোপন"}')
    url, data, headers, redirects = sent[0]
    assert url == sub["endpoint"] and redirects == 0 and "গোপন".encode() not in data  # encrypted
    assert headers["authorization"].startswith("vapid t=") and public in headers["authorization"]
    status[0] = 410
    with pytest.raises(webpush.PushGone):
        webpush._send(sub, "{}")
    status[0] = 500
    with pytest.raises(webpush.PushError, match="500"):
        webpush._send(sub, "{}")


def test_push_settings_are_checked(settings):
    s = settings(push_backend="webpush", vapid_public_key="", vapid_private_key="", vapid_subject="")
    assert "VAPID_PUBLIC_KEY" in s.push_problems()[0]
    s = settings(vapid_public_key="a", vapid_private_key="b", vapid_subject="ops@example.invalid")
    assert "mailto:" in s.push_problems()[0]
    s = settings(vapid_subject="mailto:ops@example.invalid")
    assert s.push_problems() == []
    assert any("PUSH_BACKEND" in p for p in settings(push_backend="memory").production_problems())


def test_every_notification_has_both_languages():
    from app.services.templates import NOTIFY, notification_email

    for kind, langs in NOTIFY.items():
        assert set(langs) == {"bn", "en"}, kind
        for lang in langs:
            subject, body = notification_email(kind, lang, "http://x/l", "http://x/s", order_no="CH-1", count=1, conversations=1)
            assert subject and "{" not in subject + body
    for kind in notifications.EVENT_OF:
        assert kind in NOTIFY
