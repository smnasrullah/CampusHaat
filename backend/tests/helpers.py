"""Test helpers: register users through the REAL API, drive TOTP, and fast-forward KYC/role approval."""
import base64
import itertools

import pyotp
from sqlalchemy import select, text

from app.core import messaging, security
from app.core.db import SessionLocal, engine
from app.core.security import blind_index, encrypt_str, hash_password, new_totp_secret, normalize_bd_phone, normalize_email
from app.models import Institution, User
from app.models.enums import AccountStatus, AccountType

_counter = itertools.count(1)
PASSWORD = "Str0ngPassw0rd!"
# a real 1x1 PNG: NID uploads are decoded, magic bytes alone are refused
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC")


def ik(headers: dict) -> dict:
    """Headers + a fresh Idempotency-Key (required on every money endpoint)."""
    import uuid

    return {**headers, "Idempotency-Key": uuid.uuid4().hex}


def next_code(clock: dict, secret: str) -> str:
    """Return a valid TOTP for a *fresh* step (30 s later than the previous call)."""
    clock["t"] += 30
    return pyotp.TOTP(secret).at(clock["t"])


async def first_institution_id() -> str:
    async with SessionLocal() as db:
        return str((await db.execute(select(Institution.id).where(Institution.is_active).order_by(Institution.name_en).limit(1))).scalar_one())


def sent(kind: str, template: str, to: str | None = None):
    """Last message of that kind/template (optionally to that address) from the memory outbox, or None."""
    for m in reversed(messaging.outbox):
        if m.kind == kind and m.template == template and (to is None or m.to == to):
            return m
    return None


def email_token(email: str, template: str, key: str = "token") -> str:
    m = sent("email", template, email.strip().lower())
    assert m is not None, f"no {template} email to {email}"
    return m.meta[key]


def email_code(to: str) -> str:
    """The code in the last `email_otp` mail to that address (memory outbox)."""
    m = sent("email", "email_otp", to.strip().lower())
    assert m is not None, f"no email_otp mail to {to}"
    return m.meta["code"]


def no_email_code(to: str) -> bool:
    """True when no `email_otp` mail went to that address."""
    return sent("email", "email_otp", to.strip().lower()) is None


async def stamp(revision: str) -> None:
    """The tests build tables without Alembic; this records the revision a migrated database would."""
    async with engine.begin() as conn:
        await conn.execute(text("CREATE TABLE IF NOT EXISTS alembic_version (version_num VARCHAR(32) NOT NULL)"))
        await conn.execute(text("DELETE FROM alembic_version"))
        await conn.execute(text("INSERT INTO alembic_version (version_num) VALUES (:r)"), {"r": revision})


def reg_body(email: str, phone: str, institution_id: str, **kw) -> dict:
    return {"email": email, "phone": phone, "password": PASSWORD, "full_name": "Test User", "profession": "student", "institution_id": institution_id, "department": "CSE", "accept_terms": True} | kw


async def type_body(client, email: str, phone: str, account_type: str, districts: tuple[str, ...] = ("Dhaka",), **kw) -> dict:
    """A valid /auth/register body for a delivery or shop account (no student fields)."""
    ids = [await district_id(client, d) for d in districts]
    base = {"account_type": account_type, "email": email, "phone": phone, "password": PASSWORD, "full_name": "Test Person", "accept_terms": True}
    if account_type == "delivery":
        base["delivery"] = {"vehicle": "motorbike", "base_area_id": ids[0], "service_area_ids": ids, "address": "House 1, Road 2, Dhaka"}
    else:
        base["shop"] = {"name": "Nilkhet Book Corner", "address": "Shop 12, Nilkhet Market, Dhaka", "area_id": ids[0]}
    return base | kw


def new_browser(client) -> None:
    """Forget the refresh cookie, as if the next sign-in happened in another browser. One browser holds one signed-in
    account: without this, each helper sign-in would sign the previous test person out."""
    client.cookies.delete("ch_refresh")


async def start_registration(client, email: str, phone: str, institution_id: str | None = None, *, account_type: str = "user", districts: tuple[str, ...] = ("Dhaka",), **kw) -> str:
    if account_type == "user":
        body = reg_body(email, phone, institution_id or await first_institution_id(), **kw)
    else:
        body = await type_body(client, email, phone, account_type, districts, **kw)
    r = await client.post("/auth/register", json=body)
    assert r.status_code == 202, r.text
    return r.json()["registration_token"]


async def choose_totp(client, reg_token: str) -> dict:
    """Pick the authenticator app for a pending sign-up. Returns {totp_uri, totp_secret}."""
    r = await client.post("/auth/register/method", json={"registration_token": reg_token, "method": "totp"})
    assert r.status_code == 200, r.text
    return r.json()


async def register(
    client, clock, n: int | None = None, institution_id: str | None = None, *, email: str | None = None, phone: str | None = None,
    full_name: str | None = None, account_type: str = "user", districts: tuple[str, ...] = ("Dhaka",), same_browser: bool = False,
) -> dict:
    """Full sign-up through the real API with the authenticator app, in a fresh browser unless same_browser.
    Returns dict(email, phone, secret, token, headers, id, backup_codes, account_type)."""
    n = n or next(_counter)
    if not same_browser:
        new_browser(client)
    email, phone = email or f"user{n}@example.com", phone or f"0171{n:07d}"
    reg_token = await start_registration(
        client, email, phone, institution_id, account_type=account_type, districts=districts, full_name=full_name or f"Test User {n}"
    )
    setup = await choose_totp(client, reg_token)
    r = await client.post("/auth/register/totp/confirm", json={"registration_token": reg_token, "code": next_code(clock, setup["totp_secret"])})
    assert r.status_code == 200, r.text
    token = r.json()["access_token"]
    me = (await client.get("/me", headers={"Authorization": f"Bearer {token}"})).json()
    return {
        "email": email, "phone": phone, "secret": setup["totp_secret"], "token": token, "headers": {"Authorization": f"Bearer {token}"},
        "id": me["id"], "backup_codes": r.json()["backup_codes"], "account_type": account_type,
    }


async def register_email(client, n: int | None = None) -> dict:
    """Full sign-up proven by a Gmail OTP (needs the `email_otp_on` fixture). Returns dict(email, phone, token, headers, id)."""
    n = n or next(_counter)
    email, phone = f"user{n}@example.com", f"0171{n:07d}"
    reg_token = await start_registration(client, email, phone, full_name=f"Test User {n}")
    r = await client.post("/auth/register/method", json={"registration_token": reg_token, "method": "email_otp"})
    assert r.status_code == 200, r.text
    r = await client.post("/auth/register/email-otp/verify", json={"registration_token": reg_token, "code": email_code(email)})
    assert r.status_code == 200, r.text
    token = r.json()["access_token"]
    me = (await client.get("/me", headers={"Authorization": f"Bearer {token}"})).json()
    return {"email": email, "phone": phone, "token": token, "headers": {"Authorization": f"Bearer {token}"}, "id": me["id"]}


async def login(client, clock, u: dict, password: str = PASSWORD, same_browser: bool = False) -> dict:
    if not same_browser:
        new_browser(client)
    r = await client.post("/auth/login", json={"identifier": u["email"], "password": password, "account_type": u.get("account_type", "user")})
    assert r.status_code == 200, r.text
    r = await client.post("/auth/login/totp", json={"mfa_token": r.json()["mfa_token"], "code": next_code(clock, u["secret"])})
    assert r.status_code == 200, r.text
    u["token"] = r.json()["access_token"]
    u["headers"] = {"Authorization": f"Bearer {u['token']}"}
    return u


async def make_admin(client, clock, n: int = 9000) -> dict:
    """Insert an admin directly (that is how the bootstrap script does it), then log in via API."""
    email, phone, secret = f"admin{n}@example.com", f"0181{n:07d}", new_totp_secret()
    async with SessionLocal() as db:
        u = User(
            email_enc=encrypt_str(email), email_idx=blind_index(normalize_email(email)),
            phone_enc=encrypt_str(normalize_bd_phone(phone)), phone_idx=blind_index(normalize_bd_phone(phone)),
            password_hash=hash_password(PASSWORD), full_name="Admin", status=AccountStatus.ACTIVE, account_type=AccountType.ADMIN,
            totp_secret_enc=encrypt_str(secret), totp_confirmed_at=security._now(),
            email_verified_at=security._now(), phone_verified_at=security._now(),
        )
        db.add(u)
        await db.commit()
        uid = str(u.id)
    admin = {"email": email, "phone": phone, "secret": secret, "id": uid, "account_type": "admin"}
    return await login(client, clock, admin)


def png(width: int = 32, height: int = 24, exif: bool = False) -> bytes:
    """A real image (PNG, or a JPEG carrying EXIF)."""
    import io

    from PIL import Image

    out = io.BytesIO()
    img = Image.new("RGB", (width, height), (20, 140, 120))
    if exif:
        data = Image.Exif()
        data[0x010F] = "SecretCameraMaker"
        img.save(out, "JPEG", exif=data)
    else:
        img.save(out, "PNG")
    return out.getvalue()


async def quick_user(name: str, n: int) -> str:
    """A user row only (someone to talk to, who never signs in). Returns the id."""
    async with SessionLocal() as db:
        email, phone = f"quick{n}@example.com", f"+880191{n:07d}"
        u = User(
            email_enc=encrypt_str(email), email_idx=blind_index(email), phone_enc=encrypt_str(phone), phone_idx=blind_index(phone),
            password_hash="!", full_name=name, status=AccountStatus.ACTIVE,
        )
        db.add(u)
        await db.commit()
        return str(u.id)


async def submit_kyc(client, u: dict, nid: str) -> dict:
    files = {"front": ("f.png", PNG, "image/png"), "back": ("b.png", PNG, "image/png")}
    return await client.post("/kyc", headers=u["headers"], data={"nid_number": nid, "name_on_nid": u["email"], "date_of_birth": "2001-05-17"}, files=files)


async def verify_user(client, clock, admin: dict, u: dict, nid: str | None = None) -> None:
    """Make the account ACTIVE. A `user` account already is (no NID since 0012); a delivery or shop account submits its
    NID and the admin approves it."""
    if u.get("account_type", "user") == "user":
        return
    nid = nid or f"19{abs(hash(u['email'])) % 10**11:011d}"
    r = await submit_kyc(client, u, nid)
    assert r.status_code == 201, r.text
    r = await client.post(f"/admin/kyc/{r.json()['id']}/approve", headers=admin["headers"])
    assert r.status_code == 200, r.text


async def approve_application(client, admin: dict, account_id: str) -> None:
    """Admin approves a delivery or shop account's application (after its NID was approved)."""
    pend = (await client.get("/admin/applications", headers=admin["headers"])).json()
    assert any(p["account_id"] == account_id for p in pend), pend
    r = await client.post(f"/admin/applications/{account_id}/approve", headers=admin["headers"])
    assert r.status_code == 200, r.text


async def district_id(client, name: str) -> str:
    rows = (await client.get("/areas", params={"q": name, "level": 2})).json()
    return next(r["id"] for r in rows if r["name_en"] == name)


async def make_courier(client, clock, admin, name_idx: int, districts: list[str], **kw) -> dict:
    """A delivery account: sign-up, NID approved, application approved (rules not yet acknowledged)."""
    u = await register(client, clock, account_type="delivery", districts=tuple(districts), **kw)
    await verify_user(client, clock, admin, u)
    await approve_application(client, admin, u["id"])
    await switch_on(client, u)
    return u


async def switch_on(client, courier: dict) -> None:
    r = await client.post("/delivery/availability", headers=courier["headers"], params={"available": True})
    assert r.status_code == 200, r.text


async def make_shop(client, clock, admin, districts: tuple[str, ...] = ("Dhaka",), **kw) -> dict:
    """A shop account: sign-up, NID approved, application approved."""
    u = await register(client, clock, account_type="shop", districts=districts, **kw)
    await verify_user(client, clock, admin, u)
    await approve_application(client, admin, u["id"])
    return u


async def make_listing(client, u: dict, institution_id: str, price: str = "450.00", area_id: str | None = None) -> dict:
    r = await client.post(
        "/listings", headers=u["headers"],
        json={"kind": "book", "title": "Engineering Mathematics Vol 1", "condition": "good", "price": price, "quantity": 2, "institution_id": institution_id, "author": "H.K. Das", "area_id": area_id},
    )
    assert r.status_code == 201, r.text
    return r.json()


def proof(step: str) -> dict | None:
    """The body of a courier step: marking delivered needs the buyer's handoff code or a reason for going without."""
    return {"no_code_reason": "buyer had no phone at hand"} if step == "delivered" else None
