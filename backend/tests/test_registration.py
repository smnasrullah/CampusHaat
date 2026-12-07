"""Sign-up = details, then proof with ONE enabled verification method (TOTP by default, Gmail OTP when switched on).
No SMS, no email link. The users row is created only after the proof, so unproven sign-ups reserve nothing."""
from datetime import timedelta

from sqlalchemy import func, select, update

from app.core import messaging
from app.core.db import SessionLocal
from app.models import PendingRegistration, User, UserVerificationMethod
from app.models.base import utcnow
from app.services.registration import sweep_expired_registrations
from tests import helpers as h


def _code(r) -> str:
    return r.json()["detail"]["code"]


async def _user_count() -> int:
    async with SessionLocal() as db:
        return (await db.execute(select(func.count()).select_from(User))).scalar_one()


async def _user(email: str) -> User:
    async with SessionLocal() as db:
        from app.core.security import blind_index, normalize_email

        return (await db.execute(select(User).where(User.email_idx == blind_index(normalize_email(email))))).scalar_one()


async def _method_rows(user_id) -> list[str]:
    async with SessionLocal() as db:
        return list((await db.execute(select(UserVerificationMethod.method).where(UserVerificationMethod.user_id == user_id))).scalars())


async def test_methods_endpoint_lists_both_with_email_disabled(client):
    r = await client.get("/auth/methods")
    assert r.status_code == 200
    assert r.json() == {"methods": [{"key": "totp", "enabled": True}, {"key": "email_otp", "enabled": False}]}


async def test_methods_endpoint_follows_the_setting(client, email_otp_on):
    assert (await client.get("/auth/methods")).json()["methods"] == [{"key": "totp", "enabled": True}, {"key": "email_otp", "enabled": True}]


async def test_auth_config_has_email_otp_minutes_not_otp_minutes(client):
    cfg = (await client.get("/auth/config")).json()
    assert cfg["email_otp_minutes"] == 10 and "otp_minutes" not in cfg


async def test_signup_with_totp_only_makes_an_active_user_account(client, totp_clock):
    inst = await h.first_institution_id()
    r = await client.post("/auth/register", json=h.reg_body("t1@example.com", "01711111111", inst))
    assert r.status_code == 202, r.text
    assert set(r.json()) == {"registration_token", "expires_at", "methods"} and r.json()["methods"] == ["totp"]
    assert messaging.outbox == []  # register sends nothing at all
    tok = r.json()["registration_token"]
    setup = (await client.post("/auth/register/method", json={"registration_token": tok, "method": "totp"})).json()
    assert setup["totp_uri"].startswith("otpauth://totp/") and setup["totp_secret"]
    ok = await client.post("/auth/register/totp/confirm", json={"registration_token": tok, "code": h.next_code(totp_clock, setup["totp_secret"])})
    assert ok.status_code == 200, ok.text
    assert len(ok.json()["backup_codes"]) == 8
    me = (await client.get("/me", headers={"Authorization": f"Bearer {ok.json()['access_token']}"})).json()
    assert me["status"] == "active" and me["account_type"] == "user"  # no NID for a student / teacher account
    row = await _user("t1@example.com")
    assert row.verified_via == "totp" and row.email_verified_at is None and row.phone_verified_at is None
    assert row.totp_confirmed_at is not None and row.totp_last_step is not None  # the code used can never be replayed
    assert row.kyc_deadline is None
    assert await _method_rows(row.id) == ["totp"]
    assert messaging.outbox == []  # still nothing sent (no SMS, no link)
    # the registration is used up
    again = await client.post("/auth/register/totp/confirm", json={"registration_token": tok, "code": h.next_code(totp_clock, setup["totp_secret"])})
    assert again.status_code == 400 and _code(again) == "registration_expired"


async def test_choosing_totp_twice_returns_the_same_secret(client):
    tok = await h.start_registration(client, "same@example.com", "01711111112")
    a = (await client.post("/auth/register/method", json={"registration_token": tok, "method": "totp"})).json()
    b = (await client.post("/auth/register/method", json={"registration_token": tok, "method": "totp"})).json()
    assert a == b
    async with SessionLocal() as db:
        p = (await db.execute(select(PendingRegistration))).scalar_one()
        assert p.verify_method == "totp" and p.totp_secret_enc and a["totp_secret"] not in p.totp_secret_enc


async def test_unknown_method_is_refused(client):
    tok = await h.start_registration(client, "unk@example.com", "01711111113")
    r = await client.post("/auth/register/method", json={"registration_token": tok, "method": "sms"})
    assert r.status_code == 404 and _code(r) == "method_disabled"


async def test_no_user_row_before_proof(client):
    before = await _user_count()
    tok = await h.start_registration(client, "np@example.com", "01722222222")
    assert (await client.post("/auth/register/method", json={"registration_token": tok, "method": "totp"})).status_code == 200
    assert await _user_count() == before
    r = await client.post("/auth/login", json={"identifier": "np@example.com", "password": h.PASSWORD})
    assert r.status_code == 401 and _code(r) == "invalid_credentials"


async def test_register_totp_confirm_five_tries(client, totp_clock):
    tok = await h.start_registration(client, "t5@example.com", "01733333333")
    setup = await h.choose_totp(client, tok)
    for _ in range(5):
        r = await client.post("/auth/register/totp/confirm", json={"registration_token": tok, "code": "000000"})
        assert r.status_code == 400 and _code(r) == "invalid_code"
    r = await client.post("/auth/register/totp/confirm", json={"registration_token": tok, "code": h.next_code(totp_clock, setup["totp_secret"])})
    assert r.status_code == 400 and _code(r) == "otp_attempts_exceeded"
    assert await _user_count() == 0


async def test_totp_confirm_before_choosing_the_method_is_a_wrong_code(client):
    tok = await h.start_registration(client, "nochoice@example.com", "01733333334")
    r = await client.post("/auth/register/totp/confirm", json={"registration_token": tok, "code": "123456"})
    assert r.status_code == 400 and _code(r) == "invalid_code"


async def test_email_otp_routes_404_when_disabled(client):
    tok = await h.start_registration(client, "off@example.com", "01744444444")
    for path, body in (
        ("/auth/register/email-otp/verify", {"registration_token": tok, "code": "123456"}),
        ("/auth/email-otp/send", {"purpose": "signup", "registration_token": tok}),
        ("/auth/register/method", {"registration_token": tok, "method": "email_otp"}),
    ):
        r = await client.post(path, json=body)
        assert r.status_code == 404 and _code(r) == "method_disabled", path
    assert messaging.outbox == []


async def test_signup_via_email_otp_only(client, email_otp_on):
    tok = await h.start_registration(client, "mail1@example.com", "01755555555")
    r = await client.post("/auth/register/method", json={"registration_token": tok, "method": "email_otp"})
    assert r.status_code == 200 and r.json() == {"resend_after": 60}
    code = h.email_code("mail1@example.com")
    wrong = "000000" if code != "000000" else "111111"
    bad = await client.post("/auth/register/email-otp/verify", json={"registration_token": tok, "code": wrong})
    assert bad.status_code == 400 and _code(bad) == "invalid_code"
    ok = await client.post("/auth/register/email-otp/verify", json={"registration_token": tok, "code": code})
    assert ok.status_code == 200, ok.text
    assert ok.json()["backup_codes"] is None
    me = (await client.get("/me", headers={"Authorization": f"Bearer {ok.json()['access_token']}"})).json()
    assert me["status"] == "active"
    row = await _user("mail1@example.com")
    assert row.verified_via == "email_otp" and row.email_verified_at is not None and row.phone_verified_at is None
    assert row.totp_secret_enc is None and row.totp_confirmed_at is None
    assert await _method_rows(row.id) == ["email_otp"]
    # single use, and the registration is used up
    r = await client.post("/auth/register/email-otp/verify", json={"registration_token": tok, "code": code})
    assert r.status_code == 400 and _code(r) == "registration_expired"


async def test_email_send_route_for_signup(client, email_otp_on, kv_clock):
    tok = await h.start_registration(client, "send@example.com", "01755555556")
    r = await client.post("/auth/email-otp/send", json={"purpose": "signup", "registration_token": tok})
    assert r.status_code == 200 and r.json() == {"resend_after": 60}
    first = h.email_code("send@example.com")
    r = await client.post("/auth/email-otp/send", json={"purpose": "signup", "registration_token": tok})
    assert r.status_code == 429 and _code(r) == "otp_cooldown"
    kv_clock["t"] += 61
    assert (await client.post("/auth/email-otp/send", json={"purpose": "signup", "registration_token": tok})).status_code == 200
    second = h.email_code("send@example.com")
    if first != second:  # the older code died with the resend
        r = await client.post("/auth/register/email-otp/verify", json={"registration_token": tok, "code": first})
        assert _code(r) == "invalid_code"
    assert (await client.post("/auth/register/email-otp/verify", json={"registration_token": tok, "code": second})).status_code == 200
    # signup without a registration token
    r = await client.post("/auth/email-otp/send", json={"purpose": "signup"})
    assert r.status_code == 400 and _code(r) == "registration_expired"


async def test_email_signup_for_taken_address_sends_reg_already_and_same_body(client, totp_clock, email_otp_on):
    owner = await h.register(client, totp_clock)
    messaging.outbox.clear()
    taken = await h.start_registration(client, owner["email"], "01766666666")
    free = await h.start_registration(client, "free@example.com", "01766666667")
    a = await client.post("/auth/register/method", json={"registration_token": taken, "method": "email_otp"})
    b = await client.post("/auth/register/method", json={"registration_token": free, "method": "email_otp"})
    assert a.status_code == b.status_code == 200 and a.json() == b.json()
    hdr = lambda r: {k: v for k, v in r.headers.items() if k not in ("date", "content-length", "set-cookie", "x-request-id")}  # noqa: E731
    assert hdr(a) == hdr(b)
    assert h.sent("email", "reg_already", owner["email"]) and h.no_email_code(owner["email"])
    assert h.email_code("free@example.com") and not h.sent("email", "reg_already", "free@example.com")
    # a guess on the taken one answers exactly like a wrong guess on the free one
    for tok in (taken, free):
        r = await client.post("/auth/register/email-otp/verify", json={"registration_token": tok, "code": "000000" if h.email_code("free@example.com") != "000000" else "111111"})
        assert r.status_code == 400 and _code(r) == "invalid_code"
    # the cooldown applies to the taken address too
    r = await client.post("/auth/email-otp/send", json={"purpose": "signup", "registration_token": taken})
    assert r.status_code == 429 and _code(r) == "otp_cooldown"


async def test_one_gmail_one_account_canonicalised(client, totp_clock):
    await h.register(client, totp_clock, email="ab@gmail.com", phone="01777777770")
    tok = await h.start_registration(client, "a.b+x@googlemail.com", "01777777771")
    setup = await h.choose_totp(client, tok)
    r = await client.post("/auth/register/totp/confirm", json={"registration_token": tok, "code": h.next_code(totp_clock, setup["totp_secret"])})
    assert r.status_code == 409 and _code(r) == "identifier_in_use"
    assert await _user_count() == 1
    async with SessionLocal() as db:  # the losing pending row is gone
        assert (await db.execute(select(func.count()).select_from(PendingRegistration).where(PendingRegistration.completed_user_id.is_(None)))).scalar_one() == 0


async def test_same_phone_in_another_format_is_in_use(client, totp_clock):
    await h.register(client, totp_clock, email="p1@example.com", phone="01777777772")
    tok = await h.start_registration(client, "p2@example.com", "+8801777777772")
    setup = await h.choose_totp(client, tok)
    r = await client.post("/auth/register/totp/confirm", json={"registration_token": tok, "code": h.next_code(totp_clock, setup["totp_secret"])})
    assert r.status_code == 409 and _code(r) == "identifier_in_use"


async def test_registration_token_required_and_bound(client, totp_clock):
    a = await h.start_registration(client, "a1@example.com", "01788888881")
    b = await h.start_registration(client, "b1@example.com", "01788888882")
    sa = await h.choose_totp(client, a)
    await h.choose_totp(client, b)
    r = await client.post("/auth/register/totp/confirm", json={"registration_token": b, "code": h.next_code(totp_clock, sa["totp_secret"])})
    assert r.status_code == 400 and _code(r) == "invalid_code"
    for path, body in (
        ("/auth/register/method", {"method": "totp"}),
        ("/auth/register/totp/confirm", {"code": "123456"}),
    ):
        r = await client.post(path, json={**body, "registration_token": "not-a-token-at-all"})
        assert r.status_code == 400 and _code(r) == "registration_expired", path
    assert (await client.post("/auth/register/totp/confirm", json={"registration_token": a, "code": h.next_code(totp_clock, sa["totp_secret"])})).status_code == 200


async def test_verify_routes_have_a_per_ip_rate_limit(client, settings, email_otp_on):
    settings(rate_limit_enabled=True)
    tok = await h.start_registration(client, "rl@example.com", "01788888883")
    for path in ("/auth/register/totp/confirm", "/auth/register/email-otp/verify"):
        codes = [(await client.post(path, json={"registration_token": tok, "code": "000000"})).status_code for _ in range(11)]
        assert codes[-1] == 429, (path, codes)


async def test_unverified_registration_expires_after_48h(client):
    tok = await h.start_registration(client, "late@example.com", "01799999999")
    async with SessionLocal() as db:
        await db.execute(update(PendingRegistration).values(expires_at=utcnow() - timedelta(minutes=1)))
        await db.commit()
    r = await client.post("/auth/register/method", json={"registration_token": tok, "method": "totp"})
    assert r.status_code == 400 and _code(r) == "registration_expired"
    r = await client.post("/auth/register/totp/confirm", json={"registration_token": tok, "code": "123456"})
    assert r.status_code == 400 and _code(r) == "registration_expired"
    async with SessionLocal() as db:
        assert await sweep_expired_registrations(db) == 1
        assert (await db.execute(select(PendingRegistration))).first() is None


async def test_old_link_and_sms_routes_are_gone(client):
    for path in ("/auth/register/email/verify", "/auth/register/email/resend", "/auth/register/phone/verify", "/auth/register/phone/resend", "/auth/register/status"):
        assert (await client.post(path, json={})).status_code == 404, path
