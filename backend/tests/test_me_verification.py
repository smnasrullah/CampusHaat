"""Security settings: list, add and remove verification methods while signed in, step-up with ANY enrolled method,
backup codes, and the first-method setup for an account that has none while the authenticator app is switched off.
Users come from the real sign-up API."""
import uuid

import pytest
from sqlalchemy import func, select, update

from app.core import messaging
from app.core.db import SessionLocal
from app.models import AuditLog, BackupCode, EmailOtp, RefreshToken, User, UserVerificationMethod
from app.models.base import utcnow
from app.services.verification import registry
from tests import helpers as h


def _code(r) -> str:
    return r.json()["detail"]["code"]


@pytest.fixture
def mail_room(settings):
    """Gmail OTP on, and enough hourly sends for one test IP to send several codes."""
    return settings(verification_methods="totp,email_otp", email_backend="memory", email_otp_sends_per_hour=50)


async def _user(uid: str) -> User:
    async with SessionLocal() as db:
        return (await db.execute(select(User).where(User.id == uuid.UUID(uid)))).scalar_one()


async def _row(uid: str, method: str) -> UserVerificationMethod | None:
    async with SessionLocal() as db:
        return (
            await db.execute(select(UserVerificationMethod).where(UserVerificationMethod.user_id == uuid.UUID(uid), UserVerificationMethod.method == method))
        ).scalar_one_or_none()


async def _send(client, u: dict, purpose: str, kv_clock=None):
    if kv_clock is not None:
        kv_clock["t"] += 61  # past the resend cooldown
    return await client.post("/me/verification/email-otp/send", headers=u["headers"], json={"purpose": purpose})


async def _enrol_email(client, u: dict, kv_clock=None) -> None:
    r = await _send(client, u, "enrol", kv_clock)
    assert r.status_code == 200 and r.json() == {"resend_after": 60}, r.text
    r = await client.post("/me/verification/email-otp/enrol", headers=u["headers"], json={"code": h.email_code(u["email"])})
    assert r.status_code == 200, r.text


async def _email_proof(client, u: dict, kv_clock=None) -> str:
    r = await _send(client, u, "sensitive_action", kv_clock)
    assert r.status_code == 200, r.text
    return h.email_code(u["email"])


async def _remove(client, u: dict, method: str, proof_method: str, code: str):
    return await client.post(f"/me/verification/{method}/remove", headers=u["headers"], json={"proof_method": proof_method, "code": code})


async def _overview(client, u: dict) -> dict:
    r = await client.get("/me/verification", headers=u["headers"])
    assert r.status_code == 200, r.text
    return r.json()


def _method(ov: dict, key: str) -> dict:
    return next(m for m in ov["methods"] if m["key"] == key)


async def _password(client, u: dict):
    return await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD})


# --------------------------------------------------------------- overview
async def test_verification_overview_never_contains_secrets(client, totp_clock):
    u = await h.register(client, totp_clock)
    r = await client.get("/me/verification", headers=u["headers"])
    assert r.status_code == 200
    ov, raw = r.json(), r.text
    assert set(ov) == {"methods", "email_verified", "verified_via", "backup_codes_left"}
    assert [m["key"] for m in ov["methods"]] == ["totp", "email_otp"]
    totp = _method(ov, "totp")
    assert totp["enabled"] and totp["enrolled"] and totp["enrolled_at"] is not None
    assert set(totp) == {"key", "enabled", "enrolled", "enrolled_at", "last_used_at"}
    email = _method(ov, "email_otp")
    assert email == {"key": "email_otp", "enabled": False, "enrolled": False, "enrolled_at": None, "last_used_at": None}
    assert ov["email_verified"] is False and ov["verified_via"] == "totp" and ov["backup_codes_left"] == len(u["backup_codes"])
    # no secret, no code, no hash anywhere in the answer
    user = await _user(u["id"])
    assert "totp_secret" not in raw and u["secret"] not in raw and user.totp_secret_enc not in raw
    assert not any(c in raw for c in u["backup_codes"])
    async with SessionLocal() as db:
        hashes = (await db.execute(select(BackupCode.code_hash).where(BackupCode.user_id == user.id))).scalars().all()
    assert hashes and not any(x in raw for x in hashes)
    # /me says whether the email is verified
    me = (await client.get("/me", headers=u["headers"])).json()
    assert me["email_verified"] is False


async def test_overview_is_the_callers_own(client, totp_clock, mail_room):
    a = await h.register_email(client)
    b = await h.register(client, totp_clock)
    ov_a, ov_b = await _overview(client, a), await _overview(client, b)
    assert ov_a["verified_via"] == "email_otp" and ov_a["email_verified"] is True and ov_a["backup_codes_left"] == 0
    assert _method(ov_a, "email_otp")["enrolled"] and not _method(ov_a, "totp")["enrolled"]
    assert ov_b["verified_via"] == "totp" and ov_b["email_verified"] is False
    assert _method(ov_b, "totp")["enrolled"] and not _method(ov_b, "email_otp")["enrolled"]


async def test_routes_require_auth(client, mail_room):  # email on: otherwise its routes answer 404 first
    for method, path, body in (
        ("get", "/me/verification", None),
        ("post", "/me/verification/email-otp/send", {"purpose": "enrol"}),
        ("post", "/me/verification/email-otp/enrol", {"code": "123456"}),
        ("post", "/me/verification/totp/start", {"proof_method": "email_otp", "code": "123456"}),
        ("post", "/me/verification/totp/confirm", {"setup_token": "x" * 20, "code": "123456"}),
        ("post", "/me/verification/totp/remove", {"proof_method": "email_otp", "code": "123456"}),
        ("post", "/me/verification/email_otp/remove", {"proof_method": "totp", "code": "123456"}),
        ("post", "/me/backup-codes/regenerate", {"proof_method": "totp", "code": "123456"}),
    ):
        r = await (client.get(path) if method == "get" else client.post(path, json=body))
        assert r.status_code == 401, (path, r.status_code)


async def test_me_email_otp_routes_404_when_disabled(client, totp_clock):
    u = await h.register(client, totp_clock)
    r = await _send(client, u, "enrol")
    assert r.status_code == 404 and _code(r) == "method_disabled"
    r = await client.post("/me/verification/email-otp/enrol", headers=u["headers"], json={"code": "123456"})
    assert r.status_code == 404 and _code(r) == "method_disabled"
    r = await client.post("/auth/method-setup/email-otp/send", json={"setup_token": "x" * 20})
    assert r.status_code == 404 and _code(r) == "method_disabled"
    r = await client.post("/auth/method-setup/email-otp/confirm", json={"setup_token": "x" * 20, "code": "123456"})
    assert r.status_code == 404 and _code(r) == "method_disabled"
    # step-up with a switched-off method
    r = await client.post("/me/backup-codes/regenerate", headers=u["headers"], json={"proof_method": "email_otp", "code": "123456"})
    assert r.status_code == 404 and _code(r) == "method_disabled"
    assert h.no_email_code(u["email"])


# ---------------------------------------------------------------- add
async def test_totp_user_adds_gmail_sets_email_verified(client, totp_clock, mail_room, kv_clock):
    u = await h.register(client, totp_clock)
    r = await _send(client, u, "sensitive_action")  # not enrolled yet: nothing to step up with
    assert r.status_code == 400 and _code(r) == "method_not_enrolled"
    await _enrol_email(client, u, kv_clock)
    ov = await _overview(client, u)
    assert _method(ov, "email_otp")["enrolled"] and ov["email_verified"] is True and ov["verified_via"] == "totp"
    assert (await client.get("/me", headers=u["headers"])).json()["email_verified"] is True
    assert h.sent("email", "method_added", u["email"]) is not None
    async with SessionLocal() as db:
        row = (await db.execute(select(AuditLog).where(AuditLog.action == "auth.method_enrolled", AuditLog.actor_id == uuid.UUID(u["id"])))).scalars().first()
        assert row is not None and row.meta.get("method") == "email_otp"
    # already enrolled
    r = await _send(client, u, "enrol", kv_clock)
    assert r.status_code == 400 and _code(r) == "method_already_enrolled"
    r = await client.post("/me/verification/email-otp/enrol", headers=u["headers"], json={"code": "123456"})
    assert r.status_code == 400 and _code(r) == "method_already_enrolled"
    # and login now offers both
    body = (await _password(client, u)).json()
    assert sorted(m["key"] for m in body["methods"]) == ["email_otp", "totp"]


async def test_enrol_wrong_code_counts_towards_lockout(client, totp_clock, mail_room, settings):
    settings(max_failed_logins=3)
    u = await h.register(client, totp_clock)
    assert (await _send(client, u, "enrol")).status_code == 200
    right = h.email_code(u["email"])
    wrong = "000000" if right != "000000" else "111111"
    for _ in range(3):
        r = await client.post("/me/verification/email-otp/enrol", headers=u["headers"], json={"code": wrong})
        assert r.status_code == 403 and _code(r) == "invalid_code"
    assert (await _user(u["id"])).locked_until is not None
    r = await client.post("/me/verification/email-otp/enrol", headers=u["headers"], json={"code": right})
    assert r.status_code == 403 and _code(r) == "invalid_code"  # locked: not even checked
    async with SessionLocal() as db:
        row = (await db.execute(select(EmailOtp).where(EmailOtp.user_id == uuid.UUID(u["id"]), EmailOtp.purpose == "enrol"))).scalar_one()
        assert row.consumed_at is None and row.attempts == 3
    assert not (await _overview(client, u))["email_verified"]


async def test_email_only_user_adds_totp_then_gets_backup_codes(client, totp_clock, mail_room, kv_clock):
    u = await h.register_email(client)
    other = await h.register(client, totp_clock)
    r = await client.post("/me/verification/totp/start", headers=u["headers"], json={"proof_method": "email_otp", "code": "000000"})
    assert r.status_code in (400, 403)  # no live code / wrong code: no secret
    assert (await _user(u["id"])).totp_pending_secret_enc is None

    code = await _email_proof(client, u, kv_clock)
    r = await client.post("/me/verification/totp/start", headers=u["headers"], json={"proof_method": "email_otp", "code": code})
    assert r.status_code == 200, r.text
    setup = r.json()
    assert setup["setup_token"] and setup["totp_secret"] and setup["totp_uri"].startswith("otpauth://")
    # nothing is enrolled until a code from the new app confirms it
    assert not _method(await _overview(client, u), "totp")["enrolled"]
    # the token is bound to this user
    r = await client.post("/me/verification/totp/confirm", headers=other["headers"], json={"setup_token": setup["setup_token"], "code": h.next_code(totp_clock, setup["totp_secret"])})
    assert r.status_code == 401 and _code(r) == "invalid_setup_token"
    # a re-enrol / sign-up token is not an enrol token
    r = await client.post("/me/verification/totp/confirm", headers=u["headers"], json={"setup_token": "not-a-token-at-all", "code": "123456"})
    assert r.status_code == 401 and _code(r) == "invalid_setup_token"

    r = await client.post("/me/verification/totp/confirm", headers=u["headers"], json={"setup_token": setup["setup_token"], "code": h.next_code(totp_clock, setup["totp_secret"])})
    assert r.status_code == 200, r.text
    codes = r.json()["backup_codes"]
    assert isinstance(codes, list) and len(codes) == 8
    ov = await _overview(client, u)
    assert _method(ov, "totp")["enrolled"] and ov["backup_codes_left"] == 8 and ov["verified_via"] == "email_otp"
    assert h.sent("email", "method_added", u["email"]) is not None
    # login offers both; the new app works
    body = (await _password(client, u)).json()
    assert sorted(m["key"] for m in body["methods"]) == ["email_otp", "totp"]
    r = await client.post("/auth/login/verify", json={"mfa_token": body["mfa_token"], "method": "totp", "code": h.next_code(totp_clock, setup["totp_secret"])})
    assert r.status_code == 200
    # a second start: already enrolled (re-enrolment keeps its own route)
    code = await _email_proof(client, u, kv_clock)
    r = await client.post("/me/verification/totp/start", headers=u["headers"], json={"proof_method": "email_otp", "code": code})
    assert r.status_code == 400 and _code(r) == "method_already_enrolled"


async def test_totp_confirm_has_five_tries_per_token(client, totp_clock, mail_room):
    u = await h.register_email(client)
    code = await _email_proof(client, u)
    setup = (await client.post("/me/verification/totp/start", headers=u["headers"], json={"proof_method": "email_otp", "code": code})).json()
    for _ in range(5):
        r = await client.post("/me/verification/totp/confirm", headers=u["headers"], json={"setup_token": setup["setup_token"], "code": "000000"})
        assert r.status_code == 400 and _code(r) == "invalid_code"
    r = await client.post("/me/verification/totp/confirm", headers=u["headers"], json={"setup_token": setup["setup_token"], "code": h.next_code(totp_clock, setup["totp_secret"])})
    assert r.status_code == 400 and _code(r) == "otp_attempts_exceeded"


# ------------------------------------------------------------- remove
async def test_cannot_remove_last_method(client, totp_clock, mail_room):
    u = await h.register(client, totp_clock)
    r = await _remove(client, u, "totp", "email_otp", "123456")
    assert r.status_code == 400 and _code(r) == "last_method"
    e = await h.register_email(client)
    r = await _remove(client, e, "email_otp", "totp", h.next_code(totp_clock, u["secret"]))
    assert r.status_code == 400 and _code(r) == "last_method"
    assert (await _row(e["id"], "email_otp")).disabled_at is None
    # not enrolled / unknown
    r = await _remove(client, e, "totp", "email_otp", "123456")
    assert r.status_code == 400 and _code(r) == "method_not_enrolled"
    r = await _remove(client, e, "sms", "email_otp", "123456")
    assert r.status_code == 404


async def test_remove_needs_proof_from_other_method(client, totp_clock, mail_room, kv_clock):
    """Review Focus 5: a code of the method being removed, or a backup code, is never proof enough."""
    u = await h.register(client, totp_clock)
    await _enrol_email(client, u, kv_clock)

    code = await _email_proof(client, u, kv_clock)
    r = await _remove(client, u, "email_otp", "email_otp", code)
    assert r.status_code == 400 and _code(r) == "proof_must_be_other_method"
    async with SessionLocal() as db:  # refused before any check: the code is still live
        row = (await db.execute(select(EmailOtp).where(EmailOtp.user_id == uuid.UUID(u["id"]), EmailOtp.purpose == "sensitive_action"))).scalar_one()
        assert row.consumed_at is None and row.attempts == 0
    for proof, c in (("totp", h.next_code(totp_clock, u["secret"])), ("backup_code", u["backup_codes"][0])):
        r = await _remove(client, u, "totp", proof, c)
        assert r.status_code == 400 and _code(r) == "proof_must_be_other_method", proof
    r = await _remove(client, u, "email_otp", "backup_code", u["backup_codes"][0])
    assert r.status_code == 400 and _code(r) == "proof_must_be_other_method"
    assert _method(await _overview(client, u), "totp")["enrolled"]

    # the right way: the OTHER method proves it
    r = await _remove(client, u, "totp", "email_otp", code)
    assert r.status_code == 200, r.text
    assert not _method(r.json(), "totp")["enrolled"] and r.json()["backup_codes_left"] == 0


async def test_removing_totp_leaves_no_secret_behind(client, totp_clock, mail_room, kv_clock):
    """Task 6 review: with no method left, signin.py hands out a TOTP setup on the password alone. That must never be
    the OLD secret, and old backup codes must be dead."""
    u = await h.register(client, totp_clock)
    await _enrol_email(client, u, kv_clock)
    other = await h.login(client, totp_clock, dict(u))  # a second session
    old = await _user(u["id"])
    old_secret_enc = old.totp_secret_enc

    r = await _remove(client, u, "totp", "email_otp", await _email_proof(client, u, kv_clock))
    assert r.status_code == 200, r.text
    user = await _user(u["id"])
    assert user.totp_secret_enc is None and user.totp_confirmed_at is None and user.totp_last_step is None and user.totp_pending_secret_enc is None
    assert (await _row(u["id"], "totp")).disabled_at is not None
    async with SessionLocal() as db:
        assert (await db.execute(select(func.count()).select_from(BackupCode).where(BackupCode.user_id == user.id))).scalar() == 0
    assert h.sent("email", "method_removed", u["email"]) is not None
    # the other session is logged out, this one is kept
    assert (await client.get("/me", headers=other["headers"])).status_code == 401
    assert (await client.get("/me", headers=u["headers"])).status_code == 200
    async with SessionLocal() as db:
        live = (await db.execute(select(func.count()).select_from(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None)))).scalar()
    assert live == 1

    # login now: email only; old TOTP and old backup codes are dead
    body = (await _password(client, u)).json()
    assert [m["key"] for m in body["methods"]] == ["email_otp"]
    r = await client.post("/auth/login/verify", json={"mfa_token": body["mfa_token"], "method": "totp", "code": h.next_code(totp_clock, u["secret"])})
    assert r.status_code == 400 and _code(r) == "method_not_enrolled"
    r = await client.post("/auth/login/verify", json={"mfa_token": body["mfa_token"], "method": "backup_code", "code": u["backup_codes"][1]})
    assert r.status_code == 401 and _code(r) == "invalid_code"
    assert (await client.post("/auth/email-otp/send", json={"purpose": "login", "mfa_token": body["mfa_token"]})).status_code == 200
    r = await client.post("/auth/login/verify", json={"mfa_token": body["mfa_token"], "method": "email_otp", "code": h.email_code(u["email"])})
    assert r.status_code == 200

    # forced zero-method state (e.g. support disabled the email row): the setup payload is a NEW secret
    async with SessionLocal() as db:
        await db.execute(update(UserVerificationMethod).where(UserVerificationMethod.user_id == user.id).values(disabled_at=utcnow()))
        await db.commit()
    r = await _password(client, u)
    assert r.status_code == 200 and r.json()["next"] == "totp_setup"
    assert r.json()["totp_secret"] != u["secret"]
    assert (await _user(u["id"])).totp_secret_enc != old_secret_enc


async def test_remove_email_with_totp_proof(client, totp_clock, mail_room, kv_clock):
    u = await h.register(client, totp_clock)
    await _enrol_email(client, u, kv_clock)
    r = await _remove(client, u, "email_otp", "totp", h.next_code(totp_clock, u["secret"]))
    assert r.status_code == 200, r.text
    assert (await _row(u["id"], "email_otp")).disabled_at is not None
    ov = r.json()
    assert not _method(ov, "email_otp")["enrolled"] and _method(ov, "totp")["enrolled"]
    assert ov["email_verified"] is True  # the address WAS proven; removing the method does not undo that
    # and it can be added again
    await _enrol_email(client, u, kv_clock)
    assert _method(await _overview(client, u), "email_otp")["enrolled"]


async def test_remove_wrong_proof_counts_towards_lockout(client, totp_clock, mail_room, kv_clock, settings):
    settings(max_failed_logins=2)
    u = await h.register(client, totp_clock)
    await _enrol_email(client, u, kv_clock)
    for _ in range(2):
        r = await _remove(client, u, "email_otp", "totp", "000000")
        assert r.status_code == 403 and _code(r) == "invalid_code"
    assert (await _user(u["id"])).locked_until is not None
    r = await _remove(client, u, "email_otp", "totp", h.next_code(totp_clock, u["secret"]))
    assert r.status_code == 403 and _code(r) == "invalid_code"
    assert (await _row(u["id"], "email_otp")).disabled_at is None
    async with SessionLocal() as db:
        n = (await db.execute(select(func.count()).select_from(AuditLog).where(AuditLog.action == "auth.step_up_failed", AuditLog.actor_id == uuid.UUID(u["id"])))).scalar()
    assert n == 3


# ------------------------------------------------------- purpose binding
async def test_enrol_code_cannot_be_used_as_step_up(client, totp_clock, mail_room, kv_clock):
    u = await h.register(client, totp_clock)
    assert (await _send(client, u, "enrol")).status_code == 200
    enrol_code = h.email_code(u["email"])
    async with SessionLocal() as db:  # enrolled meanwhile (e.g. from another tab), the enrol code is still live
        await registry.enrol(db, await db.get(User, uuid.UUID(u["id"])), "email_otp")
        await db.commit()
    r = await client.post("/me/backup-codes/regenerate", headers=u["headers"], json={"proof_method": "email_otp", "code": enrol_code})
    assert r.status_code == 400 and _code(r) == "otp_expired"  # no live step-up code: an enrol code is not one
    async with SessionLocal() as db:
        row = (await db.execute(select(EmailOtp).where(EmailOtp.user_id == uuid.UUID(u["id"]), EmailOtp.purpose == "enrol"))).scalar_one()
        assert row.consumed_at is None

    # and the other way round: a step-up code does not enrol
    step_up = await _email_proof(client, u, kv_clock)
    assert (await _remove(client, u, "email_otp", "totp", h.next_code(totp_clock, u["secret"]))).status_code == 200
    r = await client.post("/me/verification/email-otp/enrol", headers=u["headers"], json={"code": step_up})
    assert r.status_code == 403 and _code(r) == "invalid_code"  # checked against the live ENROL code only
    assert not _method(await _overview(client, u), "email_otp")["enrolled"]
    r = await client.post("/me/verification/email-otp/enrol", headers=u["headers"], json={"code": enrol_code})
    assert r.status_code == 200, r.text


# ------------------------------------------------------------- backup codes
async def test_regenerate_backup_codes(client, totp_clock, mail_room, kv_clock):
    u = await h.register(client, totp_clock)
    r = await client.post("/me/backup-codes/regenerate", headers=u["headers"], json={"proof_method": "totp", "code": h.next_code(totp_clock, u["secret"])})
    assert r.status_code == 200, r.text
    new = r.json()["backup_codes"]
    assert len(new) == 8 and not set(new) & set(u["backup_codes"])
    body = (await _password(client, u)).json()
    r = await client.post("/auth/login/verify", json={"mfa_token": body["mfa_token"], "method": "backup_code", "code": u["backup_codes"][0]})
    assert r.status_code == 401
    r = await client.post("/auth/login/verify", json={"mfa_token": body["mfa_token"], "method": "backup_code", "code": new[0]})
    assert r.status_code == 200
    # a backup code is not proof for a new set
    r = await client.post("/me/backup-codes/regenerate", headers=u["headers"], json={"proof_method": "backup_code", "code": new[1]})
    assert r.status_code == 422
    # email-only users have no backup codes
    e = await h.register_email(client)
    code = await _email_proof(client, e, kv_clock)
    r = await client.post("/me/backup-codes/regenerate", headers=e["headers"], json={"proof_method": "email_otp", "code": code})
    assert r.status_code == 400 and _code(r) == "method_not_enrolled"


async def test_code_routes_have_a_per_ip_rate_limit(client, totp_clock, settings):
    u = await h.register(client, totp_clock)
    settings(rate_limit_enabled=True)
    for path, body in (
        ("/me/backup-codes/regenerate", {"proof_method": "totp", "code": "000000"}),
        ("/me/verification/totp/remove", {"proof_method": "email_otp", "code": "000000"}),
        ("/me/verification/totp/start", {"proof_method": "totp", "code": "000000"}),
        ("/me/verification/totp/confirm", {"setup_token": "x" * 20, "code": "000000"}),
        ("/wallet/payout-account", {"method": "bkash", "number": "01911223344", "totp_code": "000000"}),
    ):
        codes = [(await client.post(path, headers=u["headers"], json=body)).status_code for _ in range(11)]
        assert codes[-1] == 429, (path, codes)


# ---------------------------------------------------------------- wallet
async def _active(client, totp_clock, n: int):
    admin = await h.make_admin(client, totp_clock, n)
    u = await h.register(client, totp_clock)
    await h.verify_user(client, totp_clock, admin, u)
    return u


async def test_wallet_step_up_with_email_otp(client, totp_clock, mail_room, kv_clock):
    u = await _active(client, totp_clock, 9101)
    await _enrol_email(client, u, kv_clock)
    code = await _email_proof(client, u, kv_clock)
    r = await client.post("/wallet/payout-account", headers=u["headers"], json={"method": "bkash", "number": "01911223344", "verify_method": "email_otp", "totp_code": code})
    assert r.status_code == 200, r.text
    # the default is still the authenticator
    r = await client.post("/wallet/payout-account", headers=u["headers"], json={"method": "nagad", "number": "01911223355", "totp_code": h.next_code(totp_clock, u["secret"])})
    assert r.status_code == 200 and r.json()["method"] == "nagad"
    # a method that is not enrolled
    e_user = await _user(u["id"])
    assert e_user.failed_logins == 0
    r = await client.post("/wallet/payout-account", headers=u["headers"], json={"method": "bkash", "number": "01911223344", "verify_method": "sms", "totp_code": "123456"})
    assert r.status_code == 422


async def test_wallet_step_up_wrong_code_counts_towards_lockout(client, totp_clock, mail_room, kv_clock, settings):
    u = await _active(client, totp_clock, 9102)
    await _enrol_email(client, u, kv_clock)
    settings(max_failed_logins=3)
    right = await _email_proof(client, u, kv_clock)
    wrong = "000000" if right != "000000" else "111111"
    body = {"method": "bkash", "number": "01911223344", "verify_method": "email_otp"}
    for _ in range(3):
        r = await client.post("/wallet/payout-account", headers=u["headers"], json=body | {"totp_code": wrong})
        assert r.status_code == 403 and _code(r) == "invalid_code"
    assert (await _user(u["id"])).locked_until is not None
    r = await client.post("/wallet/payout-account", headers=u["headers"], json=body | {"totp_code": right})
    assert r.status_code == 403 and _code(r) == "invalid_code"
    async with SessionLocal() as db:
        row = (await db.execute(select(EmailOtp).where(EmailOtp.user_id == uuid.UUID(u["id"]), EmailOtp.purpose == "sensitive_action"))).scalar_one()
        assert row.consumed_at is None and row.attempts == 3
        n = (await db.execute(select(func.count()).select_from(AuditLog).where(AuditLog.action == "wallet.step_up_failed", AuditLog.actor_id == uuid.UUID(u["id"])))).scalar()
    assert n == 4
    assert (await client.get("/wallet", headers=u["headers"])).status_code == 200


# --------------------------------------------- first method, TOTP switched off
async def _zero_method_user(client) -> dict:
    """An account with no usable method (like an admin-created one) in an email-only configuration."""
    u = await h.register_email(client)
    async with SessionLocal() as db:
        await db.execute(update(UserVerificationMethod).where(UserVerificationMethod.user_id == uuid.UUID(u["id"])).values(disabled_at=utcnow()))
        await db.execute(update(User).where(User.id == uuid.UUID(u["id"])).values(email_verified_at=None))
        await db.commit()
    return u


async def test_method_setup_enrols_email_and_signs_in(client, mail_room, settings, kv_clock):
    u = await _zero_method_user(client)
    settings(verification_methods="email_otp")
    r = await _password(client, u)
    assert r.status_code == 200 and r.json()["next"] == "method_setup" and r.json()["methods"] == ["email_otp"]
    token = r.json()["setup_token"]
    assert "totp_secret" not in r.text
    r = await client.post("/auth/method-setup/email-otp/send", json={"setup_token": "garbage-token-xx"})
    assert r.status_code == 401 and _code(r) == "invalid_setup_token"
    messaging.outbox.clear()
    r = await client.post("/auth/method-setup/email-otp/send", json={"setup_token": token})
    assert r.status_code == 200 and r.json() == {"resend_after": 60}
    r = await client.post("/auth/method-setup/email-otp/confirm", json={"setup_token": token, "code": h.email_code(u["email"])})
    assert r.status_code == 200, r.text
    access = r.json()["access_token"]
    assert (await client.get("/me", headers={"Authorization": f"Bearer {access}"})).json()["email_verified"] is True
    assert (await _row(u["id"], "email_otp")).disabled_at is None
    # the token cannot set up a second method
    r = await client.post("/auth/method-setup/email-otp/send", json={"setup_token": token})
    assert r.status_code == 400 and _code(r) == "method_already_enrolled"
    # an mfa token is not a setup token
    body = (await _password(client, u)).json()
    assert body["next"] == "verify"
    r = await client.post("/auth/method-setup/email-otp/confirm", json={"setup_token": body["mfa_token"], "code": "123456"})
    assert r.status_code == 401 and _code(r) == "invalid_setup_token"


async def test_method_setup_tries_are_capped_and_counted(client, mail_room, settings):
    u = await _zero_method_user(client)
    settings(verification_methods="email_otp", max_failed_logins=50)
    token = (await _password(client, u)).json()["setup_token"]
    assert (await client.post("/auth/method-setup/email-otp/send", json={"setup_token": token})).status_code == 200
    right = h.email_code(u["email"])
    wrong = "000000" if right != "000000" else "111111"
    for _ in range(5):
        r = await client.post("/auth/method-setup/email-otp/confirm", json={"setup_token": token, "code": wrong})
        assert r.status_code == 400 and _code(r) == "invalid_code"
    assert (await _user(u["id"])).failed_logins == 5
    r = await client.post("/auth/method-setup/email-otp/confirm", json={"setup_token": token, "code": right})
    assert r.status_code == 400 and _code(r) == "otp_attempts_exceeded"
