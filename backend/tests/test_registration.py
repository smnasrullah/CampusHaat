"""Sign-up needs proof of BOTH email and phone; unverified sign-ups reserve nothing (no squatting)."""
from datetime import timedelta

from sqlalchemy import select, update

from app.core.db import SessionLocal
from app.models import PendingRegistration, User
from app.models.base import utcnow
from app.services.registration import sweep_expired_registrations
from tests import helpers as h


async def _users() -> list[User]:
    async with SessionLocal() as db:
        return list((await db.execute(select(User))).scalars().all())


async def test_full_signup_reaches_pending_kyc_with_both_identifiers_verified(client, totp_clock):
    u = await h.register(client, totp_clock)
    me = (await client.get("/me", headers=u["headers"])).json()
    assert me["status"] == "pending_kyc"
    async with SessionLocal() as db:
        row = (await db.execute(select(User))).scalar_one()
        assert row.email_verified_at and row.phone_verified_at


async def test_one_identifier_is_not_enough(client):
    # email only
    tok = await h.start_registration(client, "e@example.com", "01711111111")
    r = await client.post("/auth/register/email/verify", json={"token": h.email_token("e@example.com")})
    assert r.status_code == 200 and r.json() == {"status": "verified", "phone_verified": False}  # no session, no TOTP secret
    st = (await client.post("/auth/register/status", json={"registration_token": tok})).json()
    assert st["email_verified"] and not st["phone_verified"] and not st["completed"] and st["setup"] is None
    # phone only
    tok2 = await h.start_registration(client, "p@example.com", "01722222222")
    r = await client.post("/auth/register/phone/verify", json={"registration_token": tok2, "code": h.sms_code("01722222222")})
    assert r.status_code == 200 and not r.json()["completed"] and r.json()["setup"] is None
    assert await _users() == []  # no account => cannot be PENDING_VERIFY, let alone PENDING_KYC


async def test_squatter_cannot_block_the_real_phone_owner(client, totp_clock):
    victim_phone = "01799999999"
    # attacker signs up with the victim's phone and their own email; the SMS goes to the victim, so they are stuck
    att = await h.start_registration(client, "attacker@example.com", victim_phone)
    await client.post("/auth/register/email/verify", json={"token": h.email_token("attacker@example.com")})
    bad = await client.post("/auth/register/phone/verify", json={"registration_token": att, "code": "000000"})
    assert bad.status_code == 400
    # the victim signs up normally: nothing was reserved, so it just works
    v = await h.start_registration(client, "victim@example.com", victim_phone)
    await h.verify_registration(client, v, "victim@example.com", victim_phone)
    assert len(await _users()) == 1
    # the attacker's pending row can never complete, even with a code (here: the victim's code replayed)
    r = await client.post("/auth/register/phone/verify", json={"registration_token": att, "code": h.sms_code(victim_phone)})
    assert r.status_code in (400, 409)
    assert len(await _users()) == 1


async def test_unverified_registration_expires_after_48h(client):
    tok = await h.start_registration(client, "late@example.com", "01733333333")
    async with SessionLocal() as db:
        await db.execute(update(PendingRegistration).values(expires_at=utcnow() - timedelta(minutes=1)))
        await db.commit()
    r = await client.post("/auth/register/status", json={"registration_token": tok})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "registration_expired"
    r = await client.post("/auth/register/email/verify", json={"token": h.email_token("late@example.com")})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "invalid_link"
    async with SessionLocal() as db:
        assert await sweep_expired_registrations(db) == 1
        assert (await db.execute(select(PendingRegistration))).first() is None


async def test_email_link_is_single_use_expires_and_get_does_nothing(client):
    await h.start_registration(client, "link@example.com", "01744444444")
    token = h.email_token("link@example.com")
    # mail scanners prefetch links with GET: the API has no GET handler, so nothing is consumed
    assert (await client.get("/auth/register/email/verify", params={"token": token})).status_code == 405
    assert (await client.post("/auth/register/email/verify", json={"token": token})).status_code == 200
    again = await client.post("/auth/register/email/verify", json={"token": token})
    assert again.status_code == 400 and again.json()["detail"]["code"] == "invalid_link"
    # expiry (24 h)
    await h.start_registration(client, "old@example.com", "01755555555")
    async with SessionLocal() as db:
        await db.execute(update(PendingRegistration).where(PendingRegistration.email_verified_at.is_(None)).values(email_token_expires_at=utcnow() - timedelta(seconds=1)))
        await db.commit()
    r = await client.post("/auth/register/email/verify", json={"token": h.email_token("old@example.com")})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "invalid_link"
    # a made-up token
    assert (await client.post("/auth/register/email/verify", json={"token": "x" * 43})).status_code == 400


async def test_code_from_one_registration_does_not_work_on_another(client):
    a = await h.start_registration(client, "a1@example.com", "01766666666")
    b = await h.start_registration(client, "b1@example.com", "01777777777")
    r = await client.post("/auth/register/phone/verify", json={"registration_token": b, "code": h.sms_code("01766666666")})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "invalid_code"
    assert (await client.post("/auth/register/phone/verify", json={"registration_token": a, "code": h.sms_code("01766666666")})).status_code == 200


async def test_register_response_is_the_same_for_taken_and_free_identifiers(client, totp_clock):
    u = await h.register(client, totp_clock)
    inst = await h.first_institution_id()
    taken = await client.post("/auth/register", json=h.reg_body(u["email"], u["phone"], inst))
    free = await client.post("/auth/register", json=h.reg_body("fresh@example.com", "01788888888", inst))
    assert taken.status_code == free.status_code == 202
    a, b = taken.json(), free.json()
    assert a.keys() == b.keys() and a["resend_after"] == b["resend_after"]
    assert len(a["registration_token"]) == len(b["registration_token"])
    hdr = lambda r: {k: v for k, v in r.headers.items() if k not in ("date", "content-length", "set-cookie")}
    assert hdr(taken) == hdr(free)
    # only the owner's inbox learns that someone tried
    assert h.sent("email", "reg_already", u["email"]) and h.sent("email", "reg_verify", "fresh@example.com")


async def test_authenticator_setup_allows_five_tries_per_setup_token(client, totp_clock):
    tok = await h.start_registration(client, "t5@example.com", "01799999990")
    setup = await h.verify_registration(client, tok, "t5@example.com", "01799999990")
    for _ in range(5):
        assert (await client.post("/auth/totp/confirm", json={"setup_token": setup["setup_token"], "code": "000000"})).status_code == 400
    r = await client.post("/auth/totp/confirm", json={"setup_token": setup["setup_token"], "code": h.next_code(totp_clock, setup["totp_secret"])})
    assert r.json()["detail"]["code"] == "otp_attempts_exceeded"
    # a fresh setup token (status endpoint) works
    fresh = (await client.post("/auth/register/status", json={"registration_token": tok})).json()["setup"]
    assert (await client.post("/auth/totp/confirm", json={"setup_token": fresh["setup_token"], "code": h.next_code(totp_clock, fresh["totp_secret"])})).status_code == 200


async def test_registration_status_and_verify_need_the_registration_token(client):
    for path, body in (("/auth/register/status", {}), ("/auth/register/phone/verify", {"code": "123456"})):
        r = await client.post(path, json={**body, "registration_token": "not-a-token-at-all"})
        assert r.status_code == 400 and r.json()["detail"]["code"] == "registration_expired"
