import pytest
from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import RefreshToken, User
from tests import helpers as h


async def test_register_requires_authenticator_before_any_session(client, totp_clock):
    reg_token = await h.start_registration(client, "a@example.com", "01711111111")
    # before the proof there is no account at all, not even once the method is chosen
    r = await client.post("/auth/login", json={"identifier": "a@example.com", "password": h.PASSWORD})
    assert r.status_code == 401 and r.json()["detail"]["code"] == "invalid_credentials"
    body = await h.choose_totp(client, reg_token)
    assert body["totp_uri"].startswith("otpauth://totp/") and body["totp_secret"]
    r = await client.post("/auth/login", json={"identifier": "a@example.com", "password": h.PASSWORD})
    assert r.status_code == 401 and r.json()["detail"]["code"] == "invalid_credentials"
    # wrong code is rejected, right code creates the account -> ACTIVE (a student account needs no NID)
    bad = await client.post("/auth/register/totp/confirm", json={"registration_token": reg_token, "code": "000000"})
    assert bad.status_code == 400
    ok = await client.post("/auth/register/totp/confirm", json={"registration_token": reg_token, "code": h.next_code(totp_clock, body["totp_secret"])})
    assert ok.status_code == 200 and len(ok.json()["backup_codes"]) == 8
    me = (await client.get("/me", headers={"Authorization": f"Bearer {ok.json()['access_token']}"})).json()
    assert me["status"] == "active" and me["account_type"] == "user"


async def test_pii_is_not_stored_in_plaintext(client, totp_clock):
    u = await h.register(client, totp_clock)
    async with SessionLocal() as db:
        row = (await db.execute(select(User))).scalars().first()
        assert u["email"] not in row.email_enc and u["phone"][-8:] not in row.phone_enc
        assert row.password_hash.startswith("$argon2id$")
        assert u["secret"] not in row.totp_secret_enc  # TOTP secret encrypted at rest


async def test_one_person_one_account(client, totp_clock):
    await h.register(client, totp_clock, email="my.name@gmail.com", phone="01711111111")
    # same gmail via dot / plus / googlemail alias, or the same phone in another format: the sign-up is accepted
    # (no enumeration) but proving it ends in identifier_in_use, never in a second account
    for i, (email, phone) in enumerate((("myname@gmail.com", "01722222220"), ("m.y.n.a.m.e+2@googlemail.com", "01722222221"), ("other@example.com", "+8801711111111"))):
        tok = await h.start_registration(client, email, phone)
        setup = await h.choose_totp(client, tok)
        r = await client.post("/auth/register/totp/confirm", json={"registration_token": tok, "code": h.next_code(totp_clock, setup["totp_secret"])})
        assert r.status_code == 409 and r.json()["detail"]["code"] == "identifier_in_use", (i, email)
    async with SessionLocal() as db:
        assert len((await db.execute(select(User))).scalars().all()) == 1


@pytest.mark.parametrize("field,value,code", [("password", "weakpass", "weak_password"), ("phone", "12345", "invalid_phone")])
async def test_register_validation(client, field, value, code):
    inst = await h.first_institution_id()
    body = {"email": "v@example.com", "phone": "01711111111", "password": h.PASSWORD, "full_name": "A B", "profession": "student", "institution_id": inst, "accept_terms": True}
    body[field] = value
    r = await client.post("/auth/register", json=body)
    assert r.status_code in (400, 422)
    if r.status_code == 400:
        assert r.json()["detail"]["code"] == code


async def test_two_step_login_and_lockout(client, totp_clock):
    u = await h.register(client, totp_clock)
    await h.login(client, totp_clock, u)
    # wrong password 5x => locked, even the right password is refused; the answer is the same as for a wrong
    # password, so "locked" cannot be used to learn that an account exists
    for _ in range(5):
        assert (await client.post("/auth/login", json={"identifier": u["phone"], "password": "Wrong-Pass-1"})).status_code == 401
    r = await client.post("/auth/login", json={"identifier": u["phone"], "password": h.PASSWORD})
    assert r.status_code == 401 and r.json()["detail"]["code"] == "invalid_credentials"


async def test_unknown_account_and_wrong_password_look_identical(client, totp_clock):
    u = await h.register(client, totp_clock)
    a = await client.post("/auth/login", json={"identifier": "nobody@example.com", "password": h.PASSWORD})
    b = await client.post("/auth/login", json={"identifier": u["email"], "password": "Wrong-Pass-1"})
    assert a.status_code == b.status_code == 401 and a.json() == b.json()


async def test_totp_code_cannot_be_replayed_and_backup_code_is_single_use(client, totp_clock):
    u = await h.register(client, totp_clock)
    r = await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD})
    code = h.next_code(totp_clock, u["secret"])
    assert (await client.post("/auth/login/totp", json={"mfa_token": r.json()["mfa_token"], "code": code})).status_code == 200
    r = await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD})
    assert (await client.post("/auth/login/totp", json={"mfa_token": r.json()["mfa_token"], "code": code})).status_code == 401  # replay
    backup = u["backup_codes"][0]
    for expected in (200, 401):
        r = await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD})
        assert (await client.post("/auth/login/totp", json={"mfa_token": r.json()["mfa_token"], "code": backup})).status_code == expected


async def test_refresh_rotation_and_reuse_detection(client, totp_clock):
    await h.register(client, totp_clock)
    first = client.cookies.get("ch_refresh")
    assert first
    r = await client.post("/auth/refresh")
    assert r.status_code == 200
    second = client.cookies.get("ch_refresh")
    assert second != first
    # attacker replays the rotated-out token -> whole family revoked
    client.cookies.set("ch_refresh", first, path="/api/v1/auth")
    assert (await client.post("/auth/refresh")).status_code == 401
    client.cookies.set("ch_refresh", second, path="/api/v1/auth")
    assert (await client.post("/auth/refresh")).status_code == 401  # legit token is dead too
    async with SessionLocal() as db:
        rows = (await db.execute(select(RefreshToken))).scalars().all()
        assert rows and all(t.revoked_at for t in rows)
        assert all(len(t.token_hash) == 64 for t in rows)  # only hashes stored


async def test_forgot_password_uses_authenticator_and_logs_out_everywhere(client, totp_clock):
    u = await h.register(client, totp_clock)
    new_pw = "Brand-New-Pass-9"
    bad = await client.post("/auth/password/reset", json={"identifier": u["email"], "code": "123456", "new_password": new_pw})
    assert bad.status_code == 400
    # unknown account gives the same answer
    unk = await client.post("/auth/password/reset", json={"identifier": "ghost@example.com", "code": "123456", "new_password": new_pw})
    assert unk.status_code == 400 and unk.json() == bad.json()
    ok = await client.post("/auth/password/reset", json={"identifier": u["phone"], "code": h.next_code(totp_clock, u["secret"]), "new_password": new_pw})
    assert ok.status_code == 204
    assert (await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD})).status_code == 401
    assert (await client.post("/auth/login", json={"identifier": u["email"], "password": new_pw})).status_code == 200
    async with SessionLocal() as db:
        assert all(t.revoked_at for t in (await db.execute(select(RefreshToken))).scalars())


async def test_student_trades_at_once_but_a_shop_waits_for_its_nid_and_approval(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    inst = await h.first_institution_id()
    listing = {"kind": "book", "title": "Some Book", "condition": "new", "price": "100", "institution_id": inst}
    student = await h.register(client, totp_clock)
    assert (await client.post("/listings", headers=student["headers"], json=listing)).status_code == 201
    shop = await h.register(client, totp_clock, account_type="shop")
    r = await client.post("/listings", headers=shop["headers"], json=listing)
    assert r.status_code == 403 and r.json()["detail"]["code"] == "kyc_required"
    await h.verify_user(client, totp_clock, admin, shop)
    await h.approve_application(client, admin, shop["id"])
    assert (await client.post("/listings", headers=shop["headers"], json=listing)).status_code == 201


async def test_one_nid_cannot_back_two_accounts(client, totp_clock):
    a, b = await h.register(client, totp_clock, account_type="delivery"), await h.register(client, totp_clock, account_type="delivery")
    assert (await h.submit_kyc(client, a, "1990123456789")).status_code == 201
    r = await h.submit_kyc(client, b, "1990 1234 56789")
    assert r.status_code == 409 and r.json()["detail"]["code"] == "nid_already_used"


@pytest.mark.parametrize(
    "first,second",
    [("1990123456789", "১৯৯০১২৩৪৫৬৭৮৯"), ("১৯৯০১২৩৪৫৬৭৮৯", "1990123456789"), ("1990123456789", "1990-১২৩৪-56789")],
)
async def test_one_nid_in_any_digits_cannot_back_two_accounts(client, totp_clock, first, second):
    a, b = await h.register(client, totp_clock, account_type="delivery"), await h.register(client, totp_clock, account_type="delivery")
    assert (await h.submit_kyc(client, a, first)).status_code == 201
    r = await h.submit_kyc(client, b, second)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "nid_already_used", r.text


async def test_kyc_rejection_closes_the_account(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock, account_type="delivery")
    kid = (await h.submit_kyc(client, u, "1990123456789")).json()["id"]
    r = await client.post(f"/admin/kyc/{kid}/reject", headers=admin["headers"], json={"reason": "photo is blurry"})
    assert r.json()["account"] == "closed"
    # the rejected user's sessions end at once (not when the access token expires)
    assert (await client.get("/me", headers=u["headers"])).json()["detail"]["code"] == "session_revoked"
    r = await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD, "account_type": "delivery"})
    assert r.status_code == 403
    # admin can re-open on appeal
    assert (await client.post(f"/admin/users/{u['id']}/reopen", headers=admin["headers"])).status_code == 200


async def test_kyc_upload_rejects_non_images(client, totp_clock):
    u = await h.register(client, totp_clock, account_type="delivery")
    files = {"front": ("f.png", b"<?php evil ?>", "image/png"), "back": ("b.png", h.PNG, "image/png")}
    r = await client.post("/kyc", headers=u["headers"], data={"nid_number": "1990123456789", "name_on_nid": "X Y", "date_of_birth": "2001-05-17"}, files=files)
    assert r.status_code == 400 and r.json()["detail"]["code"] == "invalid_image"


async def test_only_admin_reaches_admin_api_and_admin_can_create_admin(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock)
    await h.verify_user(client, totp_clock, admin, u)
    assert (await client.get("/admin/stats", headers=u["headers"])).status_code == 403
    assert (await client.get("/admin/stats")).status_code == 401
    assert (await client.get("/admin/stats", headers=admin["headers"])).status_code == 200
    body = {"email": "second.admin@example.com", "phone": "01911111111", "full_name": "Second Admin"}
    assert (await client.post("/admin/admins", headers=admin["headers"], json={**body, "totp_code": "000000"})).status_code == 403  # re-auth required
    r = await client.post("/admin/admins", headers=admin["headers"], json={**body, "totp_code": h.next_code(totp_clock, admin["secret"])})
    assert r.status_code == 201 and r.json()["temporary_password"]
    # new admin must change password before anything else works
    {"email": body["email"], "phone": body["phone"], "secret": None}
    r2 = await client.post("/auth/login", json={"identifier": body["email"], "password": r.json()["temporary_password"], "account_type": "admin"})
    assert r2.json()["next"] == "totp_setup"


async def test_kyc_deadline_expiry_closes_account_but_not_if_nid_already_submitted(client, totp_clock):
    from datetime import timedelta

    from app.models.base import utcnow

    late, waiting = await h.register(client, totp_clock, account_type="delivery"), await h.register(client, totp_clock, account_type="delivery")
    # `waiting` submits an NID, `late` does not; both pass the 7-day deadline
    files = {"front": ("f.png", h.PNG, "image/png"), "back": ("b.png", h.PNG, "image/png")}
    data = {"nid_number": "1234567890123", "name_on_nid": "Test User", "date_of_birth": "2000-01-01"}
    assert (await client.post("/kyc", data=data, files=files, headers=waiting["headers"])).status_code in (200, 201)
    async with SessionLocal() as db:
        for u in (late, waiting):
            row = (await db.execute(select(User).where(User.id == __import__("uuid").UUID(u["id"])))).scalar_one()
            row.kyc_deadline = utcnow() - timedelta(minutes=1)
        await db.commit()
    r = await client.get("/me", headers=late["headers"])
    assert r.status_code == 403 and r.json()["detail"]["code"] == "account_closed"
    assert (await client.get("/me", headers=waiting["headers"])).status_code == 200  # admin slowness != user's fault
    async with SessionLocal() as db:
        assert (await db.execute(select(User.status).where(User.id == __import__("uuid").UUID(late["id"])))).scalar_one().value == "closed"
