"""Admin tools for verification methods: a view without secrets, a method reset for NID-verified users, the email
claim queue's access rules, and "an admin keeps their authenticator". Users come from the real sign-up API."""
import uuid

import pytest
from sqlalchemy import func, select

from app.core.db import SessionLocal
from app.models import AuditLog, BackupCode, RefreshToken, User, UserVerificationMethod
from app.models.enums import AccountStatus
from tests import helpers as h


def _code(r) -> str:
    return r.json()["detail"]["code"]


@pytest.fixture
def mail_room(settings):
    return settings(verification_methods="totp,email_otp", email_backend="memory", email_otp_sends_per_hour=50)


async def _user(uid: str) -> User:
    async with SessionLocal() as db:
        return (await db.execute(select(User).where(User.id == uuid.UUID(uid)))).scalar_one()


async def _audit(action: str) -> list[AuditLog]:
    async with SessionLocal() as db:
        return list((await db.execute(select(AuditLog).where(AuditLog.action == action))).scalars())


async def _reset(client, admin: dict, uid: str, code: str, reason: str = "lost phone, NID checked in person"):
    return await client.post(f"/admin/users/{uid}/verification/reset", headers=admin["headers"], json={"reason": reason, "totp_code": code})


def _wrong(totp_clock, secret: str) -> str:
    right = h.next_code(totp_clock, secret)
    return "000000" if right != "000000" else "111111"


# ------------------------------------------------------------- access rules
async def test_non_admin_cannot_reach_claims_or_reset(client, totp_clock):
    u = await h.register(client, totp_clock)
    other = await h.register(client, totp_clock)
    rid = uuid.uuid4()
    calls = (
        ("get", "/admin/email-claims", None),
        ("post", f"/admin/email-claims/{rid}/approve", {"totp_code": "123456"}),
        ("post", f"/admin/email-claims/{rid}/reject", {"reason": "not yours"}),
        ("get", f"/admin/users/{other['id']}/verification", None),
        ("post", f"/admin/users/{other['id']}/verification/reset", {"reason": "please reset", "totp_code": "123456"}),
        ("get", f"/admin/users/{u['id']}/verification", None),  # not even their own, through the admin API
    )
    for method, path, body in calls:
        kw = {"json": body} if body is not None else {}
        r = await getattr(client, method)(path, headers=u["headers"], **kw)
        assert r.status_code == 403, (path, r.status_code)
        r = await getattr(client, method)(path, **kw)
        assert r.status_code == 401, (path, r.status_code)
    assert (await _user(other["id"])).totp_secret_enc is not None


async def test_unknown_ids_404(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    rid = uuid.uuid4()
    for path, body, code in (
        (f"/admin/email-claims/{rid}/approve", {"totp_code": "123456"}, "email_claim_not_found"),
        (f"/admin/email-claims/{rid}/reject", {"reason": "not yours"}, "email_claim_not_found"),
        (f"/admin/users/{rid}/verification/reset", {"reason": "please reset", "totp_code": "123456"}, "user_not_found"),
    ):
        r = await client.post(path, headers=admin["headers"], json=body)
        assert r.status_code == 404 and _code(r) == code, (path, r.text)
    r = await client.get(f"/admin/users/{rid}/verification", headers=admin["headers"])
    assert r.status_code == 404 and _code(r) == "user_not_found"


# --------------------------------------------------------------------- view
async def test_admin_view_has_no_secrets(client, totp_clock, mail_room):
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock)
    user = await _user(u["id"])
    r = await client.get(f"/admin/users/{u['id']}/verification", headers=admin["headers"])
    assert r.status_code == 200, r.text
    body = r.json()
    assert set(body) == {"verified_via", "email_verified_at", "methods"}
    assert body["verified_via"] == "totp" and body["email_verified_at"] is None
    [m] = body["methods"]
    assert set(m) == {"key", "enrolled_at", "last_used_at", "disabled_at"} and m["key"] == "totp" and m["disabled_at"] is None
    for secret in (u["secret"], user.totp_secret_enc, user.password_hash, u["email"], *u["backup_codes"]):
        assert secret not in r.text
    [row] = await _audit("admin.verification_viewed")
    assert row.target_id == u["id"] and str(row.actor_id) == admin["id"]


# -------------------------------------------------------------------- reset
async def test_admin_reset_of_a_student_account_needs_no_nid(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock)  # a user account never has an NID
    r = await _reset(client, admin, u["id"], h.next_code(totp_clock, admin["secret"]))
    assert r.status_code == 200 and r.json() == {"status": "pending_verify"}, r.text


async def test_admin_reset_requires_approved_nid_and_is_audited(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock, account_type="delivery")
    other = await h.login(client, totp_clock, dict(u))  # a second session

    r = await _reset(client, admin, u["id"], h.next_code(totp_clock, admin["secret"]))
    assert r.status_code == 400 and _code(r) == "nid_not_approved"
    assert (await _user(u["id"])).totp_secret_enc is not None

    await h.verify_user(client, totp_clock, admin, u)
    r = await _reset(client, admin, u["id"], _wrong(totp_clock, admin["secret"]))  # admin step-up is the authenticator
    assert r.status_code == 403 and _code(r) == "invalid_code"
    assert len(await _audit("admin.step_up_failed")) == 1
    assert (await _user(u["id"])).totp_secret_enc is not None

    r = await _reset(client, admin, u["id"], h.next_code(totp_clock, admin["secret"]))
    assert r.status_code == 200 and r.json() == {"status": "pending_verify"}, r.text
    user = await _user(u["id"])
    assert user.status == AccountStatus.PENDING_VERIFY
    assert user.totp_secret_enc is None and user.totp_confirmed_at is None and user.totp_last_step is None and user.totp_pending_secret_enc is None
    async with SessionLocal() as db:
        rows = (await db.execute(select(UserVerificationMethod).where(UserVerificationMethod.user_id == user.id))).scalars().all()
        assert rows and all(row.disabled_at is not None for row in rows)
        assert (await db.execute(select(func.count()).select_from(BackupCode).where(BackupCode.user_id == user.id))).scalar() == 0
        live = (await db.execute(select(func.count()).select_from(RefreshToken).where(RefreshToken.user_id == user.id, RefreshToken.revoked_at.is_(None)))).scalar()
    assert live == 0
    for s in (u, other):
        assert (await client.get("/me", headers=s["headers"])).status_code == 401
    assert h.sent("email", "methods_reset", u["email"]) is not None
    [row] = await _audit("admin.verification_reset")
    assert row.target_id == u["id"] and row.meta == {"reason": "lost phone, NID checked in person"}


async def test_admin_cannot_reset_self(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    r = await _reset(client, admin, admin["id"], h.next_code(totp_clock, admin["secret"]))
    assert r.status_code == 403 and _code(r) == "cannot_reset_self"
    assert (await _user(admin["id"])).totp_secret_enc is not None


async def test_admin_cannot_reset_another_admin(client, totp_clock):
    admin = await h.make_admin(client, totp_clock, 9001)
    other = await h.make_admin(client, totp_clock, 9002)
    r = await _reset(client, admin, other["id"], h.next_code(totp_clock, admin["secret"]))
    assert r.status_code == 403 and _code(r) == "cannot_reset_admin"
    assert (await _user(other["id"])).totp_secret_enc is not None


async def test_after_reset_user_reenrols_and_returns_to_active(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock)
    await h.verify_user(client, totp_clock, admin, u)
    old_secret = u["secret"]
    assert (await _reset(client, admin, u["id"], h.next_code(totp_clock, admin["secret"]))).status_code == 200

    r = await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD})
    assert r.status_code == 200 and r.json()["next"] == "totp_setup", r.text
    setup = r.json()
    assert setup["totp_secret"] != old_secret
    r = await client.post("/auth/totp/confirm", json={"setup_token": setup["setup_token"], "code": h.next_code(totp_clock, setup["totp_secret"])})
    assert r.status_code == 200, r.text
    assert len(r.json()["backup_codes"]) > 0
    me = (await client.get("/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"})).json()
    assert me["status"] == "active"
    assert (await _user(u["id"])).status == AccountStatus.ACTIVE


# ----------------------------------------------- an admin keeps the authenticator
async def test_admin_cannot_remove_their_totp(client, totp_clock, mail_room, kv_clock):
    admin = await h.make_admin(client, totp_clock)
    r = await client.post("/me/verification/email-otp/send", headers=admin["headers"], json={"purpose": "enrol"})
    assert r.status_code == 200, r.text
    r = await client.post("/me/verification/email-otp/enrol", headers=admin["headers"], json={"code": h.email_code(admin["email"])})
    assert r.status_code == 200, r.text
    kv_clock["t"] += 61
    assert (await client.post("/me/verification/email-otp/send", headers=admin["headers"], json={"purpose": "sensitive_action"})).status_code == 200
    r = await client.post("/me/verification/totp/remove", headers=admin["headers"], json={"proof_method": "email_otp", "code": h.email_code(admin["email"])})
    assert r.status_code == 400 and _code(r) == "admin_requires_totp"
    assert (await _user(admin["id"])).totp_secret_enc is not None
