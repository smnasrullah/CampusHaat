"""Phase 19-1: one account per TYPE. The same Gmail + phone may hold one user, one delivery and one shop account;
each has its own password, authenticator, lockout and sessions, and no answer ever reveals another type's account."""
import pyotp
import pytest
from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import KycSubmission, User
from app.models.enums import AccountStatus, AccountType
from tests import helpers as h

GMAIL, PHONE = "same.person@gmail.com", "01755555555"


def code(r) -> str:
    return r.json()["detail"]["code"]


async def _login(client, identifier: str, password: str, account_type: str):
    return await client.post("/auth/login", json={"identifier": identifier, "password": password, "account_type": account_type})


async def test_same_gmail_and_phone_open_one_account_of_each_type(client, totp_clock):
    accounts = [await h.register(client, totp_clock, email=GMAIL, phone=PHONE, account_type=t, same_browser=True) for t in ("user", "delivery", "shop")]
    assert len({a["id"] for a in accounts}) == 3
    me = (await client.get("/me", headers=accounts[-1]["headers"])).json()
    assert me["account_type"] == "shop" and "roles" not in me
    # one signed-in account per browser: each sign-up signed the previous account out
    for a in accounts[:-1]:
        assert code(await client.get("/me", headers=a["headers"])) == "session_revoked"
    async with SessionLocal() as db:
        rows = (await db.execute(select(User))).scalars().all()
        assert sorted(r.account_type.value for r in rows) == ["delivery", "shop", "user"]
        assert len({r.email_idx for r in rows}) == 1 and len({r.phone_idx for r in rows}) == 1


@pytest.mark.parametrize("account_type", ["user", "delivery"])
async def test_second_account_of_the_same_type_is_refused(client, totp_clock, account_type):
    await h.register(client, totp_clock, email=GMAIL, phone=PHONE, account_type=account_type)
    # canonicalised Gmail (dots, +tag, googlemail) with a fresh phone, and the same phone with a fresh address
    for email, phone in (("samepers.on+x@googlemail.com", "01766666666"), ("fresh@example.com", "+8801755555555")):
        tok = await h.start_registration(client, email, phone, account_type=account_type)
        setup = await h.choose_totp(client, tok)
        r = await client.post("/auth/register/totp/confirm", json={"registration_token": tok, "code": h.next_code(totp_clock, setup["totp_secret"])})
        assert r.status_code == 409 and code(r) == "identifier_in_use", (email, phone)
    async with SessionLocal() as db:
        assert len((await db.execute(select(User))).scalars().all()) == 1


async def test_admin_cannot_be_registered(client):
    body = h.reg_body("x@example.com", "01799999999", await h.first_institution_id(), account_type="admin")
    assert (await client.post("/auth/register", json=body)).status_code == 422


@pytest.mark.parametrize(
    "account_type,drop",
    [("user", "institution_id"), ("user", "profession"), ("delivery", "delivery"), ("shop", "shop")],
)
async def test_each_type_needs_its_own_fields(client, account_type, drop):
    if account_type == "user":
        body = h.reg_body("x@example.com", "01799999999", await h.first_institution_id())
    else:
        body = await h.type_body(client, "x@example.com", "01799999999", account_type)
    body.pop(drop)
    assert (await client.post("/auth/register", json=body)).status_code == 422


async def test_delivery_fields_are_not_mixed_into_a_user_sign_up(client):
    body = h.reg_body("x@example.com", "01799999999", await h.first_institution_id())
    body["delivery"] = (await h.type_body(client, "y@example.com", "01799999998", "delivery"))["delivery"]
    assert (await client.post("/auth/register", json=body)).status_code == 422


async def test_password_of_one_type_does_not_open_another(client, totp_clock):
    user = await h.register(client, totp_clock, email=GMAIL, phone=PHONE)
    courier = await h.register(client, totp_clock, email=GMAIL, phone=PHONE, account_type="delivery")
    new_pw = "Courier-Only-Pass-7"
    r = await client.post("/auth/password/change", headers=courier["headers"], json={"current_password": h.PASSWORD, "new_password": new_pw})
    assert r.status_code in (200, 204), r.text
    assert (await _login(client, GMAIL, new_pw, "user")).status_code == 401
    assert (await _login(client, GMAIL, new_pw, "delivery")).status_code == 200
    assert (await _login(client, GMAIL, h.PASSWORD, "user")).status_code == 200
    assert (await _login(client, GMAIL, h.PASSWORD, "delivery")).status_code == 401
    # the user account's authenticator does not answer for the courier account
    r = await _login(client, GMAIL, new_pw, "delivery")
    r = await client.post("/auth/login/totp", json={"mfa_token": r.json()["mfa_token"], "code": h.next_code(totp_clock, user["secret"])})
    assert r.status_code == 401


async def test_login_defaults_to_the_user_account(client, totp_clock):
    await h.register(client, totp_clock, email=GMAIL, phone=PHONE, account_type="delivery")
    r = await client.post("/auth/login", json={"identifier": GMAIL, "password": h.PASSWORD})
    assert r.status_code == 401 and code(r) == "invalid_credentials"


async def test_lockout_is_per_type(client, totp_clock):
    await h.register(client, totp_clock, email=GMAIL, phone=PHONE)
    await h.register(client, totp_clock, email=GMAIL, phone=PHONE, account_type="delivery")
    for _ in range(5):
        assert (await _login(client, GMAIL, "Wrong-Pass-1", "user")).status_code == 401
    assert (await _login(client, GMAIL, h.PASSWORD, "user")).status_code == 401  # locked
    assert (await _login(client, GMAIL, h.PASSWORD, "delivery")).status_code == 200  # the courier account is not


async def test_totp_replay_protection_is_per_account(client, totp_clock):
    user = await h.register(client, totp_clock, email=GMAIL, phone=PHONE)
    courier = await h.register(client, totp_clock, email=GMAIL, phone=PHONE, account_type="delivery")
    totp_clock["t"] += 30
    t = totp_clock["t"]  # both codes from the same 30 s step
    for acct in (user, courier):
        r = await _login(client, GMAIL, h.PASSWORD, acct["account_type"])
        r = await client.post("/auth/login/totp", json={"mfa_token": r.json()["mfa_token"], "code": pyotp.TOTP(acct["secret"]).at(t)})
        assert r.status_code == 200, (acct["account_type"], r.text)
    # and the replay of the user's code is still refused for the user account
    r = await _login(client, GMAIL, h.PASSWORD, "user")
    r = await client.post("/auth/login/totp", json={"mfa_token": r.json()["mfa_token"], "code": pyotp.TOTP(user["secret"]).at(t)})
    assert r.status_code == 401


async def test_answers_never_reveal_an_account_of_another_type(client, totp_clock):
    await h.register(client, totp_clock, email=GMAIL, phone=PHONE, account_type="delivery")
    pairs = []
    # login: exists only as delivery vs exists nowhere
    pairs.append((await _login(client, GMAIL, h.PASSWORD, "user"), await _login(client, "nobody@gmail.com", h.PASSWORD, "user")))
    pairs.append((await _login(client, PHONE, h.PASSWORD, "shop"), await _login(client, "01700000001", h.PASSWORD, "shop")))
    # password reset
    body = {"code": "123456", "new_password": "Brand-New-Pass-9", "account_type": "user"}
    pairs.append((
        await client.post("/auth/password/reset", json={"identifier": GMAIL, **body}),
        await client.post("/auth/password/reset", json={"identifier": "nobody@gmail.com", **body}),
    ))
    for a, b in pairs:
        assert a.status_code == b.status_code and a.json() == b.json(), (a.text, b.text)
    # recovery start: same status and the same shape
    a = await client.post("/auth/recovery/start", json={"identifier": GMAIL, "account_type": "user"})
    b = await client.post("/auth/recovery/start", json={"identifier": "nobody@gmail.com", "account_type": "user"})
    assert a.status_code == b.status_code == 202 and set(a.json()) == set(b.json())


async def test_user_account_is_active_at_once_and_needs_no_nid(client, totp_clock):
    u = await h.register(client, totp_clock)
    me = (await client.get("/me", headers=u["headers"])).json()
    assert me["status"] == "active" and me["kyc_deadline"] is None
    inst = await h.first_institution_id()
    await h.make_listing(client, u, inst)  # can sell straight away
    r = await h.submit_kyc(client, u, "1990123456789")
    assert r.status_code == 403 and code(r) == "kyc_not_required"
    r = await client.get("/kyc/status", headers=u["headers"])
    assert r.status_code == 403 and code(r) == "kyc_not_required"


@pytest.mark.parametrize("account_type", ["delivery", "shop"])
async def test_delivery_and_shop_wait_for_nid(client, totp_clock, account_type):
    u = await h.register(client, totp_clock, account_type=account_type)
    me = (await client.get("/me", headers=u["headers"])).json()
    assert me["status"] == "pending_kyc" and me["kyc_deadline"] is not None and me["approval_status"] == "pending"


async def test_delivery_without_nid_or_approval_cannot_bid(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    c = await h.register(client, totp_clock, account_type="delivery")
    r = await client.get("/delivery/requests", headers=c["headers"])
    assert r.status_code == 403 and code(r) == "kyc_required"
    await h.verify_user(client, totp_clock, admin, c)
    r = await client.get("/delivery/requests", headers=c["headers"])
    assert r.status_code == 403 and code(r) == "application_pending"
    await h.approve_application(client, admin, c["id"])
    assert (await client.get("/delivery/requests", headers=c["headers"])).status_code == 200
    me = (await client.get("/me", headers=c["headers"])).json()
    assert me["status"] == "active" and me["approval_status"] == "approved"


async def test_nid_is_unique_per_type(client, totp_clock):
    nid = "1990123456789"
    a = await h.register(client, totp_clock, account_type="delivery")
    b = await h.register(client, totp_clock, account_type="delivery")
    s = await h.register(client, totp_clock, account_type="shop")
    assert (await h.submit_kyc(client, a, nid)).status_code == 201
    r = await h.submit_kyc(client, b, "1990 1234 56789")
    assert r.status_code == 409 and code(r) == "nid_already_used"
    assert (await h.submit_kyc(client, s, nid)).status_code == 201  # the same person may also run a shop
    async with SessionLocal() as db:
        types = sorted(k.account_type.value for k in (await db.execute(select(KycSubmission))).scalars())
        assert types == ["delivery", "shop"]


async def test_guards_by_account_type(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    inst = await h.first_institution_id()
    user = await h.register(client, totp_clock)
    courier = await h.make_courier(client, totp_clock, admin, 1, ["Dhaka"])
    shop = await h.make_shop(client, totp_clock, admin)
    listing = {"kind": "book", "title": "Some Book", "condition": "new", "price": "100", "institution_id": inst}
    posting = {"post_type": "task", "title": "Need a lab report typed", "description": "Twenty pages, typed neatly in Bangla and English.", "visibility": "public"}

    r = await client.get("/delivery/requests", headers=user["headers"])
    assert r.status_code == 403 and code(r) == "account_type_forbidden"
    r = await client.post("/listings", headers=courier["headers"], json=listing)
    assert r.status_code == 403 and code(r) == "account_type_forbidden"
    r = await client.post("/postings", headers=courier["headers"], json=posting)
    assert r.status_code == 403 and code(r) == "account_type_forbidden"
    r = await client.post("/postings", headers=shop["headers"], json=posting)
    assert r.status_code == 403 and code(r) == "account_type_forbidden"
    r = await client.get("/admin/stats", headers=shop["headers"])
    assert r.status_code == 403
    # a shop sells under its shop, a user sells as a person
    r = await client.post("/listings", headers=shop["headers"], json=listing)
    assert r.status_code == 201 and r.json()["shop_id"]
    r = await client.post("/listings", headers=user["headers"], json=listing)
    assert r.status_code == 201 and r.json()["shop_id"] is None


async def test_shop_cannot_sell_before_approval(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    shop = await h.register(client, totp_clock, account_type="shop")
    await h.verify_user(client, totp_clock, admin, shop)
    listing = {"kind": "book", "title": "Some Book", "condition": "new", "price": "100", "institution_id": await h.first_institution_id()}
    r = await client.post("/listings", headers=shop["headers"], json=listing)
    assert r.status_code == 403 and code(r) == "application_pending"


async def test_role_apply_endpoints_are_gone(client, totp_clock):
    u = await h.register(client, totp_clock)
    assert (await client.post("/delivery/apply", headers=u["headers"], json={})).status_code in (404, 405)
    assert (await client.post("/shops/apply", headers=u["headers"], json={})).status_code in (404, 405)


async def test_one_signed_in_account_per_browser(client, totp_clock):
    user = await h.register(client, totp_clock, email=GMAIL, phone=PHONE)
    courier = await h.register(client, totp_clock, email=GMAIL, phone=PHONE, account_type="delivery", same_browser=True)
    # registering the courier in the same browser signed the user account out
    assert code(await client.get("/me", headers=user["headers"])) == "session_revoked"
    r = await _login(client, GMAIL, h.PASSWORD, "user")
    r = await client.post("/auth/login/totp", json={"mfa_token": r.json()["mfa_token"], "code": h.next_code(totp_clock, user["secret"])})
    assert r.status_code == 200 and r.json()["replaced_account_type"] == "delivery"
    assert code(await client.get("/me", headers=courier["headers"])) == "session_revoked"
    # the refresh cookie now belongs to the user account
    r = await client.post("/auth/refresh")
    me = (await client.get("/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"})).json()
    assert me["account_type"] == "user"


async def test_same_type_login_replaces_nothing(client, totp_clock):
    u = await h.register(client, totp_clock)
    r = await _login(client, u["email"], h.PASSWORD, "user")
    r = await client.post("/auth/login/totp", json={"mfa_token": r.json()["mfa_token"], "code": h.next_code(totp_clock, u["secret"])})
    assert r.status_code == 200 and r.json()["replaced_account_type"] is None


async def test_admin_queues_list_only_delivery_and_shop(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    await h.register(client, totp_clock)  # a user account: never in a queue
    c = await h.register(client, totp_clock, account_type="delivery")
    s = await h.register(client, totp_clock, account_type="shop")
    for u in (c, s):
        assert (await h.submit_kyc(client, u, f"19{abs(hash(u['email'])) % 10**11:011d}")).status_code == 201
    kyc = (await client.get("/admin/kyc", headers=admin["headers"])).json()
    assert sorted(k["account_type"] for k in kyc) == ["delivery", "shop"]
    apps = (await client.get("/admin/applications", headers=admin["headers"])).json()
    assert sorted(a["account_type"] for a in apps) == ["delivery", "shop"]
    # an application cannot be approved before its NID
    r = await client.post(f"/admin/applications/{c['id']}/approve", headers=admin["headers"])
    assert r.status_code == 400 and code(r) == "kyc_required"


async def test_admin_can_reject_and_suspend_an_application(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    c = await h.make_courier(client, totp_clock, admin, 1, ["Dhaka"])
    r = await client.post(f"/admin/applications/{c['id']}/reject", headers=admin["headers"], json={"reason": "vehicle papers missing"})
    assert r.status_code == 200
    r = await client.get("/delivery/requests", headers=c["headers"])
    assert r.status_code == 403 and code(r) == "application_rejected"


async def test_nid_expiry_never_closes_a_user_account(client, totp_clock):
    from datetime import timedelta

    from app.core.deps import sweep_expired_kyc
    from app.models.base import utcnow

    u = await h.register(client, totp_clock)
    c = await h.register(client, totp_clock, account_type="delivery")
    async with SessionLocal() as db:
        for row in (await db.execute(select(User))).scalars():
            row.kyc_deadline = utcnow() - timedelta(minutes=1)
        await db.commit()
        await sweep_expired_kyc(db)
        await db.commit()
    async with SessionLocal() as db:
        by_type = {r.account_type: r.status for r in (await db.execute(select(User))).scalars()}
    assert by_type[AccountType.USER] == AccountStatus.ACTIVE and by_type[AccountType.DELIVERY] == AccountStatus.CLOSED
    assert (await client.get("/me", headers=u["headers"])).status_code == 200
    assert code(await client.get("/me", headers=c["headers"])) in ("account_closed", "session_revoked")


async def test_public_profile_of_a_courier_or_shop_has_no_profession(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    viewer = await h.register(client, totp_clock)
    for account in (await h.make_courier(client, totp_clock, admin, 1, ["Dhaka"]), await h.make_shop(client, totp_clock, admin)):
        r = await client.get(f"/users/{account['id']}", headers=viewer["headers"])
        assert r.status_code == 200 and r.json()["profession"] is None, r.text
