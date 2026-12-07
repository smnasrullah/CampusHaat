"""Login and forgot-password with any ONE enrolled method (TOTP, Gmail OTP, backup code), one shared lockout counter,
and no account enumeration on the reset path. Users come from the real sign-up API."""
import uuid
from datetime import timedelta

from sqlalchemy import func, select, update

from app.core import messaging
from app.core.db import SessionLocal
from app.models import EmailOtp, RefreshToken, User
from app.models.base import utcnow
from app.services.verification import registry
from tests import helpers as h

NEW_PW = "Brand-New-Pass-9"


def _code(r) -> str:
    return r.json()["detail"]["code"]


async def _user(uid: str) -> User:
    async with SessionLocal() as db:
        return (await db.execute(select(User).where(User.id == uuid.UUID(uid)))).scalar_one()


async def _enrol_email(uid: str) -> None:
    """A TOTP user who also enrolled Gmail OTP (the /me enrol route arrives in Task 7)."""
    async with SessionLocal() as db:
        u = (await db.execute(select(User).where(User.id == uuid.UUID(uid)))).scalar_one()
        await registry.enrol(db, u, "email_otp")
        await db.commit()


async def _password(client, u: dict) -> dict:
    r = await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD})
    assert r.status_code == 200, r.text
    return r.json()


async def _send_login(client, mfa_token: str):
    return await client.post("/auth/email-otp/send", json={"purpose": "login", "mfa_token": mfa_token})


async def _verify(client, mfa_token: str, method: str, code: str):
    return await client.post("/auth/login/verify", json={"mfa_token": mfa_token, "method": method, "code": code})


async def _unlock(uid: str) -> None:
    """lockout_minutes have passed."""
    async with SessionLocal() as db:
        await db.execute(update(User).where(User.id == uuid.UUID(uid)).values(locked_until=utcnow() - timedelta(seconds=1)))
        await db.commit()


# ------------------------------------------------------------------ login
async def test_login_lists_only_enrolled_and_enabled_methods(client, totp_clock, email_otp_on, kv_clock):
    u = await h.register(client, totp_clock)
    body = await _password(client, u)
    assert [m["key"] for m in body["methods"]] == ["totp"] and body["default_method"] == "totp"

    await _enrol_email(u["id"])
    body = await _password(client, u)
    assert sorted(m["key"] for m in body["methods"]) == ["email_otp", "totp"]
    # log in with email once: email becomes the default (most recently used)
    assert (await _send_login(client, body["mfa_token"])).status_code == 200
    assert (await _verify(client, body["mfa_token"], "email_otp", h.email_code(u["email"]))).status_code == 200
    body = await _password(client, u)
    assert body["default_method"] == "email_otp" and body["methods"][0]["key"] == "email_otp"
    assert body["methods"][0]["last_used_at"] is not None
    # and back to TOTP
    assert (await _verify(client, body["mfa_token"], "totp", h.next_code(totp_clock, u["secret"]))).status_code == 200
    assert (await _password(client, u))["default_method"] == "totp"


async def test_login_with_email_otp(client, email_otp_on):
    u = await h.register_email(client)
    body = await _password(client, u)
    assert [m["key"] for m in body["methods"]] == ["email_otp"]
    r = await _send_login(client, body["mfa_token"])
    assert r.status_code == 200 and r.json() == {"resend_after": 60}
    r = await _verify(client, body["mfa_token"], "email_otp", h.email_code(u["email"]))
    assert r.status_code == 200 and r.json()["access_token"]
    me = await client.get("/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"})
    assert me.status_code == 200 and me.json()["id"] == u["id"]
    async with SessionLocal() as db:
        from app.models import AuditLog

        row = (await db.execute(select(AuditLog).where(AuditLog.action == "auth.login").order_by(AuditLog.created_at.desc()))).scalars().first()
        assert row is not None and (row.meta or {}).get("method") == "email_otp"


async def test_login_send_needs_the_method_enrolled(client, totp_clock, email_otp_on):
    u = await h.register(client, totp_clock)
    body = await _password(client, u)
    r = await _send_login(client, body["mfa_token"])
    assert r.status_code == 400 and _code(r) == "method_not_enrolled"
    assert h.no_email_code(u["email"])
    r = await _send_login(client, "not-a-token")
    assert r.status_code == 401 and _code(r) == "invalid_mfa_token"
    r = await _verify(client, body["mfa_token"], "email_otp", "123456")
    assert r.status_code == 400 and _code(r) == "method_not_enrolled"


async def test_login_with_totp_still_works(client, totp_clock, email_otp_on):
    u = await h.register(client, totp_clock)
    body = await _password(client, u)
    r = await _verify(client, body["mfa_token"], "totp", h.next_code(totp_clock, u["secret"]))
    assert r.status_code == 200
    # the old route is a thin alias
    await h.login(client, totp_clock, u)
    body = await _password(client, u)
    r = await client.post("/auth/login/totp", json={"mfa_token": body["mfa_token"], "code": u["backup_codes"][2]})
    assert r.status_code == 200


async def test_login_with_backup_code(client, totp_clock, email_otp_on):
    u = await h.register(client, totp_clock)
    body = await _password(client, u)
    assert (await _verify(client, body["mfa_token"], "backup_code", u["backup_codes"][0])).status_code == 200
    body = await _password(client, u)
    r = await _verify(client, body["mfa_token"], "backup_code", u["backup_codes"][0])  # single use
    assert r.status_code == 401 and _code(r) == "invalid_code"


async def test_shared_lockout_across_methods(client, totp_clock, email_otp_on, settings):
    settings(max_failed_logins=5)
    u = await h.register(client, totp_clock)
    await _enrol_email(u["id"])
    body = await _password(client, u)
    mfa = body["mfa_token"]
    assert (await _send_login(client, mfa)).status_code == 200
    right_email = h.email_code(u["email"])
    wrong = "000000" if right_email != "000000" else "111111"
    for method in ("totp", "email_otp", "totp", "email_otp", "email_otp"):
        r = await _verify(client, mfa, method, wrong)
        assert r.status_code == 401 and _code(r) == "invalid_code", method
    assert (await _user(u["id"])).locked_until is not None
    for method, code in (("totp", h.next_code(totp_clock, u["secret"])), ("email_otp", right_email)):
        r = await _verify(client, mfa, method, code)
        assert r.status_code == 401 and _code(r) == "invalid_code", method


async def test_locked_user_right_email_code_not_consumed(client, email_otp_on, settings):
    settings(max_failed_logins=5)
    u = await h.register_email(client)
    body = await _password(client, u)
    mfa = body["mfa_token"]
    assert (await _send_login(client, mfa)).status_code == 200
    right = h.email_code(u["email"])
    wrong = "000000" if right != "000000" else "111111"
    for _ in range(2):
        assert _code(await _verify(client, mfa, "email_otp", wrong)) == "invalid_code"
    async with SessionLocal() as db:  # three more failures (e.g. wrong passwords) lock the account
        await db.execute(update(User).where(User.id == uuid.UUID(u["id"])).values(locked_until=utcnow() + timedelta(minutes=15)))
        await db.commit()
    r = await _verify(client, mfa, "email_otp", right)
    assert r.status_code == 401 and _code(r) == "invalid_code"
    async with SessionLocal() as db:
        row = (await db.execute(select(EmailOtp).where(EmailOtp.user_id == uuid.UUID(u["id"]), EmailOtp.purpose == "login"))).scalar_one()
        assert row.consumed_at is None and row.attempts == 2  # the locked attempt was not even counted
    await _unlock(u["id"])
    assert (await _verify(client, mfa, "email_otp", right)).status_code == 200


async def test_enrolled_only_email_then_flag_off_gives_no_method_available(client, email_otp_on, settings):
    u = await h.register_email(client)
    settings(verification_methods="totp")
    r = await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD})
    assert r.status_code == 403 and _code(r) == "no_method_available"
    assert "totp_secret" not in r.text and "setup_token" not in r.text
    row = await _user(u["id"])
    assert row.totp_secret_enc is None and row.totp_pending_secret_enc is None


async def test_wrong_password_still_generic_for_email_only_user(client, email_otp_on, settings):
    u = await h.register_email(client)
    settings(verification_methods="totp")
    r = await client.post("/auth/login", json={"identifier": u["email"], "password": "Wrong-Pass-1"})
    assert r.status_code == 401 and _code(r) == "invalid_credentials"


async def test_login_verify_email_otp_404_when_disabled(client, totp_clock):
    u = await h.register(client, totp_clock)
    body = await _password(client, u)
    r = await _verify(client, body["mfa_token"], "email_otp", "123456")
    assert r.status_code == 404 and _code(r) == "method_disabled"
    r = await _send_login(client, body["mfa_token"])
    assert r.status_code == 404 and _code(r) == "method_disabled"


async def test_login_verify_has_a_per_ip_rate_limit(client, totp_clock, settings):
    u = await h.register(client, totp_clock)
    body = await _password(client, u)
    settings(rate_limit_enabled=True)
    codes = [(await _verify(client, body["mfa_token"], "totp", "000000")).status_code for _ in range(16)]
    assert codes[-1] == 429, codes


# ------------------------------------------------------------------ reset
async def _send_reset(client, identifier: str):
    return await client.post("/auth/email-otp/send", json={"purpose": "password_reset", "identifier": identifier})


async def _reset(client, identifier: str, method: str, code: str):
    return await client.post("/auth/password/reset", json={"identifier": identifier, "method": method, "code": code, "new_password": NEW_PW})


async def test_reset_with_email_otp_revokes_all_refresh_tokens(client, email_otp_on):
    u = await h.register_email(client)
    assert (await _send_reset(client, u["email"])).status_code == 200
    r = await _reset(client, u["email"], "email_otp", h.email_code(u["email"]))
    assert r.status_code == 204, r.text
    async with SessionLocal() as db:
        tokens = (await db.execute(select(RefreshToken).where(RefreshToken.user_id == uuid.UUID(u["id"])))).scalars().all()
        assert tokens and all(t.revoked_at for t in tokens)
    assert h.sent("email", "password_changed", u["email"]) is not None
    assert (await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD})).status_code == 401
    assert (await client.post("/auth/login", json={"identifier": u["email"], "password": NEW_PW})).status_code == 200


async def test_reset_by_phone_identifier_mails_the_stored_address(client, email_otp_on):
    u = await h.register_email(client)
    assert (await _send_reset(client, u["phone"])).status_code == 200
    code = h.email_code(u["email"])  # the account's own address, never anything from the request
    assert (await _reset(client, u["phone"], "email_otp", code)).status_code == 204


async def test_reset_send_same_response_for_unknown_known_and_unenrolled(client, totp_clock, email_otp_on, settings):
    settings(email_otp_sends_per_hour=50)  # every request here comes from one test IP
    enrolled = await h.register_email(client)
    unenrolled = await h.register(client, totp_clock)
    messaging.outbox.clear()
    answers = []
    for ident in (enrolled["email"], unenrolled["email"], "ghost@example.com", "01799999990", "not-an-identifier"):
        r = await _send_reset(client, ident)
        answers.append((r.status_code, r.json(), r.headers.get("retry-after")))
    assert len(set(map(str, answers))) == 1 and answers[0][0] == 200, answers
    mails = [m for m in messaging.outbox if m.template == "email_otp"]
    assert [m.to for m in mails] == [enrolled["email"]]


async def test_reset_wrong_expired_reused_email_code(client, email_otp_on, monkeypatch):
    from app.services.verification import email_otp as eotp_mod

    u = await h.register_email(client)
    assert (await _send_reset(client, u["email"])).status_code == 200
    right = h.email_code(u["email"])
    wrong = "000000" if right != "000000" else "111111"
    r = await _reset(client, u["email"], "email_otp", wrong)
    assert r.status_code == 400 and _code(r) == "invalid_code"
    # expired: masked as the generic answer
    real_now = eotp_mod._now
    monkeypatch.setattr(eotp_mod, "_now", lambda: utcnow() + timedelta(seconds=601))
    r = await _reset(client, u["email"], "email_otp", right)
    assert r.status_code == 400 and _code(r) == "invalid_code"
    monkeypatch.setattr(eotp_mod, "_now", real_now)  # (undo() would also switch the email_otp_on fixture back off)
    # reused
    assert (await _reset(client, u["email"], "email_otp", right)).status_code == 204
    r = await _reset(client, u["email"], "email_otp", right)
    assert r.status_code == 400 and _code(r) == "invalid_code"


async def test_reset_exhausted_and_unknown_and_unenrolled_are_generic(client, totp_clock, email_otp_on):
    u = await h.register_email(client)
    other = await h.register(client, totp_clock)
    assert (await _send_reset(client, u["email"])).status_code == 200
    right = h.email_code(u["email"])
    wrong = "000000" if right != "000000" else "111111"
    answers = [await _reset(client, u["email"], "email_otp", wrong) for _ in range(5)]
    answers.append(await _reset(client, u["email"], "email_otp", right))  # attempts used up
    answers.append(await _reset(client, "ghost@example.com", "email_otp", right))
    answers.append(await _reset(client, other["email"], "email_otp", right))  # has no email method
    answers.append(await _reset(client, u["email"], "totp", "123456"))  # has no authenticator
    for r in answers:
        assert (r.status_code, r.json()) == (400, answers[0].json()) and _code(r) == "invalid_code"


async def test_email_code_for_login_not_valid_for_reset(client, email_otp_on):
    u = await h.register_email(client)
    body = await _password(client, u)
    assert (await _send_login(client, body["mfa_token"])).status_code == 200
    r = await _reset(client, u["email"], "email_otp", h.email_code(u["email"]))
    assert r.status_code == 400 and _code(r) == "invalid_code"


async def test_reset_with_totp_default_method_still_works(client, totp_clock):
    u = await h.register(client, totp_clock)
    r = await client.post("/auth/password/reset", json={"identifier": u["email"], "code": h.next_code(totp_clock, u["secret"]), "new_password": NEW_PW})
    assert r.status_code == 204


async def _fill_day_cap(client, u: dict, kv_clock) -> list:
    """Sign-up (mail 1 of the day) + 20 reset sends (mails 2..21): the last one is over the cap of 20."""
    answers = []
    for _ in range(20):
        answers.append(await _send_reset(client, u["email"]))
        kv_clock["t"] += 61  # past the resend cooldown
    return answers


def _mails_to(email: str) -> list:
    return [m for m in messaging.outbox if m.template == "email_otp" and m.to == email]


async def test_reset_daily_cap_is_silent(client, email_otp_on, settings, kv_clock):
    settings(email_otp_per_address_per_day=20, email_otp_sends_per_hour=1000)
    u = await h.register_email(client)
    answers = await _fill_day_cap(client, u, kv_clock)
    # the 21st answers exactly like the 20th (no 429 from this cap) ...
    assert {(r.status_code, str(r.json()), r.headers.get("retry-after")) for r in answers} == {(200, str({"resend_after": 60}), None)}
    # ... but no mail is queued for it, and it changed nothing in the database (no row)
    assert len(_mails_to(u["email"])) == 20
    async with SessionLocal() as db:
        n = (await db.execute(select(func.count()).select_from(EmailOtp).where(EmailOtp.user_id == uuid.UUID(u["id"])))).scalar_one()
        assert n == 19


async def test_over_cap_reset_send_keeps_the_mailed_reset_code_usable(client, email_otp_on, settings, kv_clock):
    settings(email_otp_per_address_per_day=20, email_otp_sends_per_hour=1000)
    u = await h.register_email(client)
    await _fill_day_cap(client, u, kv_clock)
    code = h.email_code(u["email"])  # the 20th mail: the last reset code really mailed
    kv_clock["t"] += 61
    assert (await _send_reset(client, u["email"])).status_code == 200  # over the cap again: must not kill that code
    assert len(_mails_to(u["email"])) == 20
    assert (await _reset(client, u["email"], "email_otp", code)).status_code == 204


async def test_reset_sends_cannot_use_up_the_login_mail(client, email_otp_on, settings, kv_clock):
    settings(email_otp_per_address_per_day=20, email_otp_sends_per_hour=1000)
    u = await h.register_email(client)
    await _fill_day_cap(client, u, kv_clock)  # a stranger used up the day's budget for this address
    body = await _password(client, u)
    assert (await _send_login(client, body["mfa_token"])).status_code == 200
    assert len(_mails_to(u["email"])) == 21  # LOGIN is exempt: the owner still gets the code
    assert (await _verify(client, body["mfa_token"], "email_otp", h.email_code(u["email"]))).status_code == 200


# ------------------------------------------------------------- status_after_verify
async def test_status_after_verify(client, totp_clock):
    from app.models import KycSubmission
    from app.models.enums import AccountStatus, KycStatus
    from app.services.accounts import status_after_verify

    student = await h.register(client, totp_clock)
    u = await h.register(client, totp_clock, account_type="delivery")
    async with SessionLocal() as db:
        srow = (await db.execute(select(User).where(User.id == uuid.UUID(student["id"])))).scalar_one()
        srow.status = AccountStatus.PENDING_VERIFY
        await status_after_verify(db, srow)
        assert srow.status == AccountStatus.ACTIVE and srow.kyc_deadline is None  # a user account needs no NID
        row = (await db.execute(select(User).where(User.id == uuid.UUID(u["id"])))).scalar_one()
        row.status, row.kyc_deadline = AccountStatus.PENDING_VERIFY, None
        await status_after_verify(db, row)
        assert row.status == AccountStatus.PENDING_KYC and row.kyc_deadline > utcnow()
        row.status = AccountStatus.PENDING_VERIFY
        db.add(KycSubmission(user_id=row.id, account_type=row.account_type, nid_enc="x", nid_idx="y", name_on_nid="n", dob_enc="d", front_key="f", back_key="b", status=KycStatus.APPROVED))
        await db.flush()
        await status_after_verify(db, row)
        assert row.status == AccountStatus.ACTIVE
        row.status = AccountStatus.PENDING_KYC  # only PENDING_VERIFY moves
        await status_after_verify(db, row)
        assert row.status == AccountStatus.PENDING_KYC
        await db.rollback()
