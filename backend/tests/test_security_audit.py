"""Regression tests for the Phase 10 security audit (docs/SECURITY-AUDIT.md). The id in each section is the finding.
Every test here failed on the code before the audit's fixes. Races are in test_security_concurrency.py (PostgreSQL)."""
import logging
import re
import uuid
from pathlib import Path

import pytest
from sqlalchemy import select

from app.core.config import Settings
from app.core.db import SessionLocal
from app.models import AuditLog, User, UserRole
from app.models.enums import AccountStatus, Role, RoleStatus
from tests import helpers as h
from tests import money_flow as m

NGINX = Path(__file__).resolve().parents[2] / "frontend" / "nginx.conf"
needs_nginx = pytest.mark.skipif(not NGINX.exists(), reason="frontend/ is not in this image")
KYC_DATA = {"nid_number": "1990123456789", "name_on_nid": "Test Person", "date_of_birth": "2001-05-17"}


def _code(r) -> str:
    return r.json()["detail"]["code"]


def _wrong(clock: dict, secret: str) -> str:
    """A six-digit code that is certainly not valid for any step in the accepted window."""
    import pyotp

    valid = {pyotp.TOTP(secret).at(clock["t"] + o) for o in (-30, 0, 30, 60)}
    return next(f"{n:06d}" for n in range(100) if f"{n:06d}" not in valid)


async def _user(user_id: str) -> User:
    async with SessionLocal() as db:
        return (await db.execute(select(User).where(User.id == uuid.UUID(user_id)))).scalar_one()


async def _actions() -> list[str]:
    async with SessionLocal() as db:
        return list((await db.execute(select(AuditLog.action))).scalars())


async def _make_admin_role(user_id: str) -> None:
    async with SessionLocal() as db:
        db.add(UserRole(user_id=uuid.UUID(user_id), role=Role.ADMIN, status=RoleStatus.APPROVED))
        await db.commit()


# ------------------------------------------------------------ SA-01 step-up codes are brute-force protected
async def test_sa01_payout_wallet_code_guessing_locks_the_account(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock)
    await h.verify_user(client, totp_clock, admin, u)
    body = {"method": "bkash", "number": "01911223344"}
    for _ in range(5):
        r = await client.post("/wallet/payout-account", headers=u["headers"], json={**body, "totp_code": _wrong(totp_clock, u["secret"])})
        assert r.status_code == 403
    # a stolen session that now guesses right is still refused
    r = await client.post("/wallet/payout-account", headers=u["headers"], json={**body, "totp_code": h.next_code(totp_clock, u["secret"])})
    assert r.status_code == 403, r.text
    assert (await _user(u["id"])).locked_until is not None


async def test_sa01_create_admin_code_guessing_locks_and_is_audited(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    body = {"email": "second@example.com", "phone": "01911111111", "full_name": "Second Admin"}
    for _ in range(5):
        assert (await client.post("/admin/admins", headers=admin["headers"], json={**body, "totp_code": _wrong(totp_clock, admin["secret"])})).status_code == 403
    r = await client.post("/admin/admins", headers=admin["headers"], json={**body, "totp_code": h.next_code(totp_clock, admin["secret"])})
    assert r.status_code == 403, r.text
    assert "admin.step_up_failed" in await _actions()


# ------------------------------------------------------------ SA-04 production refuses weak settings
def _production(**kw) -> list[str]:
    good = dict(
        env="production", secret_key="s" * 48, hmac_key="h" * 48, encryption_key="k", redis_url="redis://r", email_backend="smtp",
        sms_backend="bulksmsbd", captcha_backend="turnstile", turnstile_secret="t", cookie_secure=True, cors_origins=["https://campushaat.example"],
        push_backend="disabled", payment_mode_bkash="manual", payment_mode_nagad="manual",
    )
    return Settings(_env_file=None, **(good | kw)).production_problems()


def test_sa04_a_complete_production_config_is_accepted():
    assert _production() == []


@pytest.mark.parametrize(
    "bad,name",
    [
        ({"secret_key": ""}, "SECRET_KEY"),
        ({"hmac_key": ""}, "HMAC_KEY"),
        ({"secret_key": "short"}, "SECRET_KEY"),
        ({"hmac_key": "dev-only-hmac-key-change-me"}, "HMAC_KEY"),
        ({"cookie_secure": False}, "COOKIE_SECURE"),
        ({"cookie_samesite": "none"}, "COOKIE_SAMESITE"),
        ({"cors_origins": ["*"]}, "CORS_ORIGINS"),
        ({"turnstile_secret": ""}, "TURNSTILE_SECRET"),
    ],
)
def test_sa04_production_refuses(bad, name):
    assert any(name in p for p in _production(**bad)), (bad, _production(**bad))


def test_sa04_a_misspelt_env_does_not_silently_skip_the_checks():
    with pytest.raises(ValueError):
        Settings(_env_file=None, env="prod")


# ------------------------------------------------------------ SA-05 an admin never decides their own order
async def test_sa05_admin_seller_cannot_complete_a_disputed_order(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid, _ = await m.delivered(client, w, method="escrow")
    assert (await client.post(f"/orders/{oid}/dispute", headers=w["buyer"]["headers"], json={"reason": "wrong book"})).status_code == 200
    await _make_admin_role(w["seller"]["id"])
    for path in ("handover", "confirm-received"):
        r = await client.post(f"/orders/{oid}/{path}", headers=w["seller"]["headers"])
        assert r.status_code in (400, 403), (path, r.text)
    assert (await client.get(f"/orders/{oid}", headers=w["buyer"]["headers"])).json()["status"] == "disputed"
    assert (await m.wallet(client, w["seller"]))["seller_balance"] == "0.00"


async def test_sa05_admin_who_sells_still_acts_as_the_seller(client, totp_clock):
    w = await m.world(client, totp_clock)
    await _make_admin_role(w["seller"]["id"])
    await m.open_for_offers(client, w)  # asserts that the seller's accept works


async def test_sa05_admin_payee_cannot_reject_the_payment_or_the_refund(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w)
    pay = await m.submit_payment(client, w, oid)
    await _make_admin_role(w["seller"]["id"])
    r = await client.post(f"/admin/payments/{pay['id']}/reject", headers=h.ik(w["seller"]["headers"]), json={"reason": "not received"})
    assert r.status_code == 403, r.text
    assert (await client.post(f"/admin/payments/{pay['id']}/verify", headers=h.ik(w["admin"]["headers"]))).status_code == 200
    assert (await client.post(f"/orders/{oid}/cancel", headers=w["admin"]["headers"], json={})).status_code == 200  # opens a refund
    rid = (await client.get("/admin/refunds", headers=w["admin"]["headers"])).json()[0]["id"]
    r = await client.post(f"/admin/refunds/{rid}/reject", headers=h.ik(w["seller"]["headers"]), json={"reason": "no refund"})
    assert r.status_code == 403, r.text


# ------------------------------------------------------------ SA-06 role applications only
async def _role_id(user_id: str, role: Role) -> str:
    async with SessionLocal() as db:
        return str((await db.execute(select(UserRole.id).where(UserRole.user_id == uuid.UUID(user_id), UserRole.role == role))).scalar_one())


async def test_sa06_role_endpoints_cannot_demote_or_restore_an_admin(client, totp_clock):
    admin, other = await h.make_admin(client, totp_clock), await h.make_admin(client, totp_clock, 9001)
    rid = await _role_id(other["id"], Role.ADMIN)
    r = await client.post(f"/admin/roles/{rid}/reject", headers=admin["headers"], json={"reason": "demote"})
    assert r.status_code == 400, r.text
    assert (await client.get("/admin/stats", headers=other["headers"])).status_code == 200
    async with SessionLocal() as db:  # however it got revoked, approving must not bring it back without a step-up
        row = (await db.execute(select(UserRole).where(UserRole.id == uuid.UUID(rid)))).scalar_one()
        row.status = RoleStatus.REJECTED
        await db.commit()
    assert (await client.post(f"/admin/roles/{rid}/approve", headers=admin["headers"])).status_code == 400
    assert (await client.get("/admin/stats", headers=other["headers"])).status_code == 403


async def test_sa06_admin_cannot_approve_their_own_application(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    dhaka = await h.district_id(client, "Dhaka")
    body = {"vehicle": "motorbike", "base_area_id": dhaka, "address": "House 1, Road 2, Dhaka", "service_area_ids": [dhaka]}
    assert (await client.post("/delivery/apply", headers=admin["headers"], json=body)).status_code == 201
    r = await client.post(f"/admin/roles/{await _role_id(admin['id'], Role.DELIVERY)}/approve", headers=admin["headers"])
    assert r.status_code == 403, r.text


# ------------------------------------------------------------ SA-07 password change / re-enrolment
async def test_sa07_password_change_guessing_locks(client, totp_clock):
    u = await h.register(client, totp_clock)
    new = "An0ther-Passw0rd!"
    for _ in range(5):
        r = await client.post("/auth/password/change", headers=u["headers"], json={"current_password": "Wrong-Guess-1", "new_password": new})
        assert r.status_code == 400
    r = await client.post("/auth/password/change", headers=u["headers"], json={"current_password": h.PASSWORD, "new_password": new})
    assert r.status_code == 400, r.text


async def test_sa07_the_temporary_password_must_really_change(client, totp_clock):
    u = await h.register(client, totp_clock)
    r = await client.post("/auth/password/change", headers=u["headers"], json={"current_password": h.PASSWORD, "new_password": h.PASSWORD})
    assert r.status_code == 400 and _code(r) == "password_unchanged", r.text


async def test_sa07_signed_in_reenrolment_respects_the_lock(client, totp_clock):
    u = await h.register(client, totp_clock)
    for _ in range(5):
        r = await client.post("/me/totp/reenrol", headers=u["headers"], json={"password": h.PASSWORD, "code": _wrong(totp_clock, u["secret"])})
        assert r.status_code == 400
    r = await client.post("/me/totp/reenrol", headers=u["headers"], json={"password": h.PASSWORD, "code": h.next_code(totp_clock, u["secret"])})
    assert r.status_code == 400, r.text


# ------------------------------------------------------------ SA-10 CAPTCHA counter per account, not per spelling
async def test_sa10_spelling_variants_share_one_captcha_counter(client, settings, monkeypatch):
    from app.core import captcha

    settings(captcha_backend="turnstile", captcha_after_failures=3)

    async def ok(token, ip):
        return True

    monkeypatch.setattr(captcha, "_turnstile_verify", ok)
    monkeypatch.setattr(captcha, "rate_key_ip", lambda request: request.headers["x-test-ip"])  # a new address every time
    for variants in (["ab.cd@gmail.com", "abcd@gmail.com", "a.b.c.d+x@gmail.com", "abcd@googlemail.com"],
                     ["01712345678", "+8801712345678", "8801712345678", "017 1234-5678"]):
        codes = []
        for i, ident in enumerate(variants):
            r = await client.post("/auth/login", json={"identifier": ident, "password": "x"}, headers={"x-test-ip": f"{ident[:2]}{i}"})
            codes.append(_code(r))
        assert codes == ["invalid_credentials"] * 3 + ["captcha_required"], variants


# ------------------------------------------------------------ SA-11 couriers see areas and items, not people
async def test_sa11_open_requests_do_not_identify_buyer_or_seller(client, totp_clock):
    w = await m.world(client, totp_clock)
    body = {"items": [{"listing_id": w["listing"]["id"], "quantity": 1}], "fulfillment": "delivery", "item_payment_method": "cod",
            "drop_area_id": w["dhaka"], "drop_address": "Flat 4B, Road 7, Dhanmondi", "note": "call me on 01700000000"}
    oid = (await client.post("/orders", headers=w["buyer"]["headers"], json=body)).json()["id"]
    assert (await client.post(f"/orders/{oid}/accept", headers=w["seller"]["headers"])).status_code == 200
    r = await client.get("/delivery/requests", headers=w["courier"]["headers"])
    (row,) = r.json()
    assert row["id"] == oid and row["pickup_area_id"] and row["drop_area_id"] and row["items"][0]["title_snapshot"] and row["items_total"]
    assert not {"buyer_id", "seller_id", "shop_id", "buyer_note", "events", "courier_id"} & set(row), sorted(row)
    for secret in (w["buyer"]["id"], w["seller"]["id"], "01700000000", "Dhanmondi"):
        assert secret not in r.text


# ------------------------------------------------------------ SA-12 transaction ids stay between buyer and admin
async def test_sa12_order_history_never_shows_the_trx_id(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid, pay = await m.paid(client, w)
    for who in ("seller", "courier"):
        r = await client.get(f"/orders/{oid}", headers=w[who]["headers"])
        assert r.status_code == 200 and pay["trx_id"] not in r.text, (who, r.text)


async def test_sa12_gateway_confirmation_keeps_the_trx_id_out_of_history(client, totp_clock, bkash):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w)
    r = await client.post(f"/orders/{oid}/gateway-payment", headers=h.ik(w["buyer"]["headers"]), json={"method": "bkash"})
    assert r.status_code == 201, r.text
    ref = r.json()["payment"]["id"], r.json()["redirect_url"]
    async with SessionLocal() as db:
        from app.models import Payment

        gateway_ref = (await db.execute(select(Payment.gateway_ref).where(Payment.id == uuid.UUID(ref[0])))).scalar_one()
    bkash.authorize(gateway_ref)
    r = await client.post("/payments/bkash/return", headers=w["buyer"]["headers"], json={"payment_ref": gateway_ref, "status": "success"})
    assert r.json()["status"] == "verified", r.text
    seen = (await client.get(f"/orders/{oid}", headers=w["seller"]["headers"])).text
    assert r.json()["trx_id"] not in seen


# ------------------------------------------------------------ SA-13 / SA-14 NID intake
def _files(front: bytes | None = None, back: bytes | None = None) -> dict:
    return {"front": ("f.png", front or h.png(), "image/png"), "back": ("b.png", back or h.png(), "image/png")}


def _stored_nid_files(user_id: str) -> list[Path]:
    from app.core.config import get_settings

    folder = Path(get_settings().storage_dir) / "kyc" / user_id
    return list(folder.glob("*")) if folder.exists() else []


async def test_sa13_the_database_allows_one_live_submission_per_nid(client, totp_clock):
    from sqlalchemy.exc import IntegrityError

    from app.models import KycSubmission

    a, b = await h.register(client, totp_clock), await h.register(client, totp_clock)
    row = dict(nid_enc="x", nid_idx="same", name_on_nid="N", dob_enc="x", front_key="f", back_key="b")
    async with SessionLocal() as db:
        db.add(KycSubmission(user_id=uuid.UUID(a["id"]), **row))
        await db.commit()
        db.add(KycSubmission(user_id=uuid.UUID(b["id"]), **row))
        with pytest.raises(IntegrityError):
            await db.commit()


async def test_sa14_a_file_that_only_has_magic_bytes_is_refused(client, totp_clock):
    u = await h.register(client, totp_clock)
    r = await client.post("/kyc", headers=u["headers"], data=KYC_DATA, files=_files(front=b"\x89PNG\r\n\x1a\n<script>alert(1)</script>"))
    assert r.status_code == 400 and _code(r) == "invalid_image", r.text


async def test_sa14_a_refused_submission_leaves_no_nid_image_behind(client, totp_clock):
    u = await h.register(client, totp_clock)
    r = await client.post("/kyc", headers=u["headers"], data=KYC_DATA, files=_files(back=b"not an image"))
    assert r.status_code == 400
    assert _stored_nid_files(u["id"]) == []


async def test_sa14_nid_submissions_are_rate_limited_per_account(client, totp_clock, settings):
    u = await h.register(client, totp_clock)
    settings(rate_limit_enabled=True)
    codes = [(await client.post("/kyc", headers=u["headers"], data=KYC_DATA | {"nid_number": "1"}, files=_files())).status_code for _ in range(11)]
    assert codes[-1] == 429, codes


# ------------------------------------------------------------ SA-16 admin views of personal data are audited
async def test_sa16_listing_users_and_applications_is_audited(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    await client.get("/admin/users", params={"q": "01812345678"}, headers=admin["headers"])
    await client.get("/admin/roles/pending", headers=admin["headers"])
    await client.get("/admin/kyc", headers=admin["headers"])
    actions = await _actions()
    for a in ("admin.users_viewed", "admin.applications_viewed", "admin.kyc_queue_viewed"):
        assert a in actions, actions
    async with SessionLocal() as db:
        metas = str(list((await db.execute(select(AuditLog.meta).where(AuditLog.action == "admin.users_viewed"))).scalars()))
    assert "1812345678" not in metas  # the search term is personal data


# ------------------------------------------------------------ SA-17 / SA-18 the reverse proxy
@needs_nginx
def test_sa17_the_proxy_overwrites_x_forwarded_for():
    conf = NGINX.read_text(encoding="utf-8")
    sent = re.findall(r"proxy_set_header\s+X-Forwarded-For\s+([^;]+);", conf)
    assert sent and set(sent) == {"$remote_addr"}, sent  # appending would keep whatever the client typed


@needs_nginx
def test_sa18_the_app_is_served_with_a_content_security_policy():
    conf = NGINX.read_text(encoding="utf-8")
    csp = re.findall(r'add_header\s+Content-Security-Policy\s+"([^"]+)"\s+always;', conf)
    assert csp, "no CSP"
    policy = dict((p.split()[0], p.split()[1:]) for p in csp[0].split(";") if p.strip())
    assert "'unsafe-inline'" not in policy["script-src"] and "'unsafe-eval'" not in policy["script-src"]
    assert policy["object-src"] == ["'none'"] and policy["frame-ancestors"] == ["'none'"]
    # a location with its own add_header loses the server's headers: it must repeat the policy
    for block in re.findall(r"location[^{]*\{[^}]*add_header[^}]*\}", conf):
        assert "Content-Security-Policy" in block, block
    index = (NGINX.parent / "index.html").read_text(encoding="utf-8")
    assert not re.findall(r"<script(?![^>]*\bsrc=)[^>]*>", index), "inline scripts are blocked by the policy"


@needs_nginx
def test_sa18_access_logs_leave_out_query_strings():
    conf = NGINX.read_text(encoding="utf-8")
    fmt = re.search(r"log_format\s+(\w+)([^;]+);", conf)
    assert fmt, "no custom log format"
    for leaky in ("$request ", '"$request"', "$request_uri", "$args", "$query_string", "$http_referer"):
        assert leaky not in fmt.group(2), leaky
    assert re.search(rf"access_log\s+\S+\s+{fmt.group(1)}\s*;", conf)


# ------------------------------------------------------------ SA-19 / SA-20 nothing personal in errors and logs
async def test_sa19_validation_errors_do_not_echo_the_input(client):
    r = await client.post("/auth/login", json={"identifier": "someone@example.com", "password": "S3cret-Password" * 20})
    assert r.status_code == 422 and "S3cret-Password" not in r.text and r.json()["detail"][0]["msg"]


def test_sa20_database_errors_do_not_carry_parameters():
    from app.core.db import engine

    assert engine.sync_engine.hide_parameters


def test_sa20_access_log_drops_query_strings():
    from app.main import app  # noqa: F401 - installs the filter

    record = logging.LogRecord("uvicorn.access", logging.INFO, "", 0, '%s - "%s %s HTTP/%s" %d',
                               ("1.2.3.4:5", "GET", "/api/v1/admin/users?q=01712345678", "1.1", 200), None)
    for f in logging.getLogger("uvicorn.access").filters:
        f.filter(record)
    assert "01712345678" not in record.getMessage() and "/api/v1/admin/users" in record.getMessage()


def test_sa20_the_api_schema_is_not_published_in_production(monkeypatch):
    import subprocess
    import sys

    env = dict(__import__("os").environ, ENV="production")
    out = subprocess.run([sys.executable, "-c", "from app.main import app; print(app.openapi_url, app.docs_url)"], env=env, capture_output=True, text=True, check=True,  # noqa: S603
                         cwd=Path(__file__).resolve().parents[1])
    assert out.stdout.split() == ["None", "None"], out.stdout


# ------------------------------------------------------------ SA-21 / SA-22 account state
async def test_sa21_password_reset_drops_a_half_finished_reenrolment(client, totp_clock):
    u = await h.register(client, totp_clock)
    setup = (await client.post("/me/totp/reenrol", headers=u["headers"], json={"password": h.PASSWORD, "code": u["backup_codes"][0]})).json()
    r = await client.post("/auth/password/reset", json={"identifier": u["email"], "code": h.next_code(totp_clock, u["secret"]), "new_password": "An0ther-Passw0rd!"})
    assert r.status_code == 204, r.text
    r = await client.post("/auth/totp/reenrol/confirm", json={"setup_token": setup["setup_token"], "code": h.next_code(totp_clock, setup["totp_secret"])})
    assert r.status_code == 401, r.text


async def test_sa22_rejecting_an_nid_does_not_lift_a_block(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock)
    kid = (await h.submit_kyc(client, u, "1990123456789")).json()["id"]
    assert (await client.post(f"/admin/users/{u['id']}/block", headers=admin["headers"], json={"reason": "fraud report"})).status_code == 200
    assert (await client.post(f"/admin/kyc/{kid}/reject", headers=admin["headers"], json={"reason": "blurry"})).status_code == 200
    assert (await _user(u["id"])).status == AccountStatus.BLOCKED
    assert (await client.post(f"/admin/users/{u['id']}/reopen", headers=admin["headers"])).status_code == 400


# ------------------------------------------------------------ SA-23 malformed input is a clean refusal
async def test_sa23_non_ascii_digits_are_just_a_wrong_code(client, totp_clock):
    u = await h.register(client, totp_clock)
    mfa = (await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD})).json()["mfa_token"]
    r = await client.post("/auth/login/totp", json={"mfa_token": mfa, "code": "১২৩৪৫৬"})
    assert r.status_code == 401, r.text


@pytest.mark.parametrize("patch", [{"Type": ["x"]}, {"SigningCertURL": "https://sns.ap-southeast-1.amazonaws.com:abc/c.pem"}])
async def test_sa23_malformed_webhook_is_refused(client, settings, patch):
    settings(bkash_ipn_topic_arn="arn:aws:sns:ap-southeast-1:1:t")
    msg = {"Type": "Notification", "SigningCertURL": "https://sns.ap-southeast-1.amazonaws.com/c.pem", "SignatureVersion": "1", "Signature": "AAAA"}
    r = await client.post("/payments/webhooks/bkash", json=msg | patch)
    assert r.status_code == 403, r.text


async def test_sa23_null_profile_fields_do_not_crash(client, totp_clock):
    u = await h.register(client, totp_clock)
    r = await client.patch("/me", headers=u["headers"], json={"skills": None, "language": None, "theme": None})
    assert r.status_code == 200, r.text
