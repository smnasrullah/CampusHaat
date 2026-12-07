"""Email reclaim (decision 1): the real owner of an address proves it by email code and files a claim; an admin
releases the address from the unverified account that was holding it. Users come from the real sign-up API."""
import uuid
from datetime import timedelta

import pytest
from sqlalchemy import func, select, update

from app.core import messaging
from app.core.db import SessionLocal
from app.core.security import blind_index, encrypt_str, normalize_email
from app.models import AuditLog, EmailClaim, EmailOtp, KycSubmission, Notification, NotificationDelivery, User
from app.models.base import utcnow
from app.models.enums import AccountStatus, EmailClaimStatus, KycStatus
from app.services.verification import email_otp as email_otp_mod
from tests import helpers as h
from tests import money_flow

START, VERIFY = "/auth/email-claim/start", "/auth/email-claim/verify"


def _code(r) -> str:
    return r.json()["detail"]["code"]


@pytest.fixture
def claim_room(settings):
    """Gmail OTP on, and enough hourly sends for one test IP to send several codes."""
    return settings(verification_methods="totp,email_otp", email_backend="memory", email_otp_sends_per_hour=50)


async def _user(uid: str) -> User:
    async with SessionLocal() as db:
        return (await db.execute(select(User).where(User.id == uuid.UUID(uid)))).scalar_one()


async def _claims() -> list[EmailClaim]:
    async with SessionLocal() as db:
        return list((await db.execute(select(EmailClaim).order_by(EmailClaim.created_at))).scalars())


async def _actions() -> list[str]:
    async with SessionLocal() as db:
        return list((await db.execute(select(AuditLog.action))).scalars())


async def _squatter(client, totp_clock, email: str, account_type: str = "user") -> dict:
    """Someone signs up with an address that is not theirs, with the authenticator app (email stays unverified)."""
    return await h.register(client, totp_clock, email=email, account_type=account_type)


async def _file_claim(client, typed: str, stored: str, account_type: str = "user") -> None:
    """A claim is about the account of ONE type holding the address."""
    r = await client.post(START, json={"email": typed, "account_type": account_type})
    assert r.status_code == 202 and r.json() == {"resend_after": 60}, r.text
    r = await client.post(VERIFY, json={"email": typed, "code": h.email_code(stored), "account_type": account_type})
    assert r.status_code == 200 and r.json() == {"status": "pending_admin"}, r.text


async def _approve(client, totp_clock, admin: dict, claim_id, code: str | None = None):
    """Approve with the admin's authenticator step-up (M-g)."""
    body = {"totp_code": code or h.next_code(totp_clock, admin["secret"])}
    return await client.post(f"/admin/email-claims/{claim_id}/approve", headers=admin["headers"], json=body)


# ------------------------------------------------------------------ the flow
async def test_claim_releases_address_from_unverified_squatter(client, totp_clock, claim_room):
    victim = "victim.name@gmail.com"
    squatter = await _squatter(client, totp_clock, victim)
    admin = await h.make_admin(client, totp_clock)

    await _file_claim(client, victim, victim)
    [claim] = await _claims()
    assert claim.status == EmailClaimStatus.PENDING_ADMIN and str(claim.target_user_id) == squatter["id"]
    assert claim.email_idx == blind_index(normalize_email(victim))
    assert "auth.email_claim_submitted" in await _actions()
    async with SessionLocal() as db:
        notes = (await db.execute(select(Notification).where(Notification.user_id == uuid.UUID(admin["id"]), Notification.type == "email_claim_pending"))).scalars().all()
    assert len(notes) == 1 and notes[0].payload == {"claim_id": str(claim.id)}

    # the admin queue shows a masked address only
    r = await client.get("/admin/email-claims", headers=admin["headers"])
    assert r.status_code == 200, r.text
    [row] = r.json()
    assert row["id"] == str(claim.id) and row["target_user_id"] == squatter["id"] and row["email"] == "v***@gmail.com"
    assert row["has_open_business"] is False
    assert victim not in r.text and "victimname" not in r.text
    assert "admin.email_claims_viewed" in await _actions()

    r = await _approve(client, totp_clock, admin, claim.id)
    assert r.status_code == 200 and r.json() == {"status": "approved"}, r.text
    sq = await _user(squatter["id"])
    assert sq.status == AccountStatus.CLOSED and sq.blocked_reason == "email_claimed"
    assert sq.email_idx == blind_index(f"released:{claim.id}") and sq.email_idx != claim.email_idx
    assert (await client.get("/me", headers=squatter["headers"])).status_code == 401  # every session revoked
    async with SessionLocal() as db:
        assert (await db.execute(select(func.count()).select_from(Notification).where(Notification.user_id == sq.id, Notification.type == "email_claimed"))).scalar() == 1
    mail = h.sent("email", "email_claim_approved", victim)
    assert mail is not None and mail.meta["login"].startswith("http://web.test/")
    assert h.sent("email", "email_claim_approved", f"released-{claim.id}@invalid") is None
    r = await client.post(f"/admin/email-claims/{claim.id}/reject", headers=admin["headers"], json={"reason": "changed my mind"})
    assert r.status_code == 400 and _code(r) == "email_claim_not_pending"  # approve and reject never both happen
    [claim] = await _claims()
    assert claim.status == EmailClaimStatus.APPROVED and str(claim.reviewed_by) == admin["id"] and claim.reviewed_at is not None
    async with SessionLocal() as db:
        audit_meta = (await db.execute(select(AuditLog.meta).where(AuditLog.action == "admin.email_claim_approve"))).scalar_one()
    assert victim not in str(audit_meta)

    # the squatter cannot log in any more (the address is gone, the phone answers "closed")
    r = await client.post("/auth/login", json={"identifier": victim, "password": h.PASSWORD})
    assert r.status_code == 401
    r = await client.post("/auth/login", json={"identifier": squatter["phone"], "password": h.PASSWORD})
    assert r.status_code == 403 and _code(r) == "account_closed"

    # the real owner signs up with the address, proven by email OTP
    reg_token = await h.start_registration(client, victim, "01799999999", full_name="Real Owner")
    r = await client.post("/auth/register/method", json={"registration_token": reg_token, "method": "email_otp"})
    assert r.status_code == 200, r.text
    r = await client.post("/auth/register/email-otp/verify", json={"registration_token": reg_token, "code": h.email_code(victim)})
    assert r.status_code == 200, r.text
    me = (await client.get("/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"})).json()
    assert me["email_verified"] is True and me["email"] == victim


async def test_claim_against_verified_owner_sends_nothing_same_response(client, totp_clock, claim_room, kv_clock):
    owner = await h.register_email(client)  # proved the address at sign-up
    squatter = await _squatter(client, totp_clock, "taken.box@gmail.com")
    before = len(messaging.outbox)
    answers = []
    for email in (owner["email"], "nobody.here@gmail.com", "taken.box@gmail.com", "nobody@example.org"):
        kv_clock["t"] += 61
        r = await client.post(START, json={"email": email})
        answers.append((r.status_code, r.json(), r.headers.get("retry-after")))
    assert all(a == (202, {"resend_after": 60}, None) for a in answers), answers
    # only the unverified holder's address got a code; the verified owner got nothing
    assert [(m.template, m.to) for m in messaging.outbox[before:]] == [("email_otp", "taken.box@gmail.com")]
    async with SessionLocal() as db:
        rows = (await db.execute(select(EmailOtp).where(EmailOtp.purpose == "email_claim"))).scalars().all()
    assert [str(r.user_id) for r in rows] == [squatter["id"]]

    # verify: every failure is the same generic invalid_code
    for email in (owner["email"], "nobody.here@gmail.com", "taken.box@gmail.com"):
        r = await client.post(VERIFY, json={"email": email, "code": "000000"})
        assert r.status_code == 400 and _code(r) == "invalid_code", (email, r.text)
    assert await _claims() == []


async def test_claim_spelling_variants_share_subject(client, totp_clock, claim_room, kv_clock):
    """Review Focus 3: A.B+x@googlemail.com and ab@gmail.com are one subject, one cooldown, one claim."""
    stored = "ab.cd@gmail.com"
    await _squatter(client, totp_clock, stored)
    r = await client.post(START, json={"email": "A.B.C.D+x@googlemail.com"})
    assert r.status_code == 202
    first = h.email_code(stored)  # the code goes to the stored address (the same mailbox)
    r = await client.post(START, json={"email": "abcd@gmail.com"})
    assert r.status_code == 429 and _code(r) == "otp_cooldown"  # one cooldown for every spelling
    r = await client.post(VERIFY, json={"email": "abcd@gmail.com", "code": first})
    assert r.status_code == 200 and r.json() == {"status": "pending_admin"}, r.text

    kv_clock["t"] += 61
    await _file_claim(client, "a.b.cd+other@googlemail.com", stored)  # a second proof with another spelling
    claims = await _claims()
    assert len(claims) == 1  # still one open claim for the address
    async with SessionLocal() as db:
        subjects = set((await db.execute(select(EmailOtp.subject_idx).where(EmailOtp.purpose == "email_claim"))).scalars())
    assert subjects == {blind_index("abcd@gmail.com")}

    # unknown addresses: the variants share the cooldown too (no account involved)
    kv_clock["t"] += 61
    assert (await client.post(START, json={"email": "x.y@gmail.com"})).status_code == 202
    r = await client.post(START, json={"email": "X.Y+z@googlemail.com"})
    assert r.status_code == 429 and _code(r) == "otp_cooldown"


async def test_claim_routes_404_when_disabled(client, totp_clock):
    await _squatter(client, totp_clock, "off.box@gmail.com")
    for path, body in ((START, {"email": "off.box@gmail.com"}), (VERIFY, {"email": "off.box@gmail.com", "code": "123456"})):
        r = await client.post(path, json=body)
        assert r.status_code == 404 and _code(r) == "method_disabled", (path, r.text)
    assert h.no_email_code("off.box@gmail.com")


async def test_wrong_claim_codes_never_strike_the_target(client, totp_clock, claim_room, kv_clock, monkeypatch):
    """The claimant is not the account holder: their wrong codes must not lock the target out."""
    sq = await _squatter(client, totp_clock, "strike.me@gmail.com")
    assert (await client.post(START, json={"email": "strike.me@gmail.com"})).status_code == 202
    right = h.email_code("strike.me@gmail.com")
    wrong = "000000" if right != "000000" else "111111"
    for _ in range(5):
        r = await client.post(VERIFY, json={"email": "strike.me@gmail.com", "code": wrong})
        assert r.status_code == 400 and _code(r) == "invalid_code"
    # the code's 5 tries are used up: even the right code is the same generic answer now
    r = await client.post(VERIFY, json={"email": "strike.me@gmail.com", "code": right})
    assert r.status_code == 400 and _code(r) == "invalid_code"
    user = await _user(sq["id"])
    assert user.failed_logins == 0 and user.locked_until is None
    await h.login(client, totp_clock, sq)  # the holder still signs in

    # an expired code is the same generic answer
    kv_clock["t"] += 61
    assert (await client.post(START, json={"email": "strike.me@gmail.com"})).status_code == 202
    code = h.email_code("strike.me@gmail.com")
    monkeypatch.setattr(email_otp_mod, "_now", lambda: utcnow() + timedelta(minutes=11))
    r = await client.post(VERIFY, json={"email": "strike.me@gmail.com", "code": code})
    assert r.status_code == 400 and _code(r) == "invalid_code"
    assert await _claims() == []


async def test_claim_start_needs_captcha_and_verify_is_rate_limited(client, totp_clock, claim_room, settings):
    settings(captcha_backend="turnstile")
    r = await client.post(START, json={"email": "who@gmail.com"})
    assert r.status_code == 400 and _code(r) == "captcha_required"
    settings(captcha_backend="disabled", rate_limit_enabled=True)
    codes = [(await client.post(VERIFY, json={"email": "who@gmail.com", "code": "000000"})).status_code for _ in range(11)]
    assert codes[-1] == 429, codes
    codes = [(await client.post(START, json={"email": f"who{i}@gmail.com"})).status_code for i in range(6)]
    assert codes[-1] == 429, codes


async def test_claim_approve_refused_once_the_target_verified_the_address(client, totp_clock, claim_room):
    sq = await _squatter(client, totp_clock, "late.verify@gmail.com")
    admin = await h.make_admin(client, totp_clock)
    await _file_claim(client, "late.verify@gmail.com", "late.verify@gmail.com")
    [claim] = await _claims()
    async with SessionLocal() as db:  # the holder proved the address in the meantime (it was theirs after all)
        await db.execute(update(User).where(User.id == uuid.UUID(sq["id"])).values(email_verified_at=utcnow()))
        await db.commit()
    r = await _approve(client, totp_clock, admin, claim.id)
    assert r.status_code == 400 and _code(r) == "email_already_verified"
    user = await _user(sq["id"])
    assert user.status != AccountStatus.CLOSED and user.email_idx == claim.email_idx


async def test_claim_reject_mails_the_claimant_and_changes_nothing(client, totp_clock, claim_room, kv_clock):
    sq = await _squatter(client, totp_clock, "keep.mine@gmail.com")
    admin = await h.make_admin(client, totp_clock)
    await _file_claim(client, "keep.mine@gmail.com", "keep.mine@gmail.com")
    [claim] = await _claims()
    r = await client.post(f"/admin/email-claims/{claim.id}/reject", headers=admin["headers"], json={"reason": "holder showed proof"})
    assert r.status_code == 200 and r.json() == {"status": "rejected"}, r.text
    assert h.sent("email", "email_claim_rejected", "keep.mine@gmail.com") is not None
    [claim] = await _claims()
    assert claim.status == EmailClaimStatus.REJECTED and claim.reject_reason == "holder showed proof"
    user = await _user(sq["id"])
    assert user.status == AccountStatus.ACTIVE and user.email_idx == claim.email_idx
    assert "admin.email_claim_reject" in await _actions()
    for action in ("approve", "reject"):  # decided once
        r = await client.post(f"/admin/email-claims/{claim.id}/{action}", headers=admin["headers"], json={"reason": "again please", "totp_code": "123456"})
        assert r.status_code == 400 and _code(r) == "email_claim_not_pending"
    # a fresh claim may be filed once the old one is decided
    kv_clock["t"] += 61
    await _file_claim(client, "keep.mine@gmail.com", "keep.mine@gmail.com")
    assert [c.status for c in await _claims()] == [EmailClaimStatus.REJECTED, EmailClaimStatus.PENDING_ADMIN]


async def test_stats_count_pending_email_claims(client, totp_clock, claim_room):
    """The admin dashboard shows how many claims wait for a decision; a decided claim no longer counts."""
    await _squatter(client, totp_clock, "count.me@gmail.com")
    admin = await h.make_admin(client, totp_clock)
    stats = (await client.get("/admin/stats", headers=admin["headers"])).json()
    assert stats["email_claims_pending"] == 0
    await _file_claim(client, "count.me@gmail.com", "count.me@gmail.com")
    assert (await client.get("/admin/stats", headers=admin["headers"])).json()["email_claims_pending"] == 1
    [claim] = await _claims()
    r = await client.post(f"/admin/email-claims/{claim.id}/reject", headers=admin["headers"], json={"reason": "holder showed proof"})
    assert r.status_code == 200, r.text
    assert (await client.get("/admin/stats", headers=admin["headers"])).json()["email_claims_pending"] == 0


async def test_admin_cannot_review_a_claim_on_their_own_account(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    async with SessionLocal() as db:  # admins always have a verified address, so this only happens if data is odd
        await db.execute(update(User).where(User.id == uuid.UUID(admin["id"])).values(email_verified_at=None))
        c = EmailClaim(email_idx=blind_index(normalize_email(admin["email"])), email_enc=encrypt_str(admin["email"]), target_user_id=uuid.UUID(admin["id"]))
        db.add(c)
        await db.commit()
        cid = c.id
    for action, body in (("approve", {"totp_code": "123456"}), ("reject", {"reason": "not mine"})):
        r = await client.post(f"/admin/email-claims/{cid}/{action}", headers=admin["headers"], json=body)
        assert r.status_code == 403 and _code(r) == "cannot_review_own_claim", r.text


# ------------------------------------------------------- fix round 1 (review)
async def test_released_address_cannot_be_retaken_with_totp(client, totp_clock, claim_room, kv_clock):
    """I1: once released, the address can only be signed up with by proving the mailbox (email OTP)."""
    victim = "re.take@gmail.com"
    await _squatter(client, totp_clock, victim)
    admin = await h.make_admin(client, totp_clock)
    # a TOTP sign-up started BEFORE the release (secret already shown) ...
    early = await h.start_registration(client, "Re.Take+early@googlemail.com", "01788888801")
    setup = await h.choose_totp(client, early)
    await _file_claim(client, victim, victim)
    [claim] = await _claims()
    assert (await _approve(client, totp_clock, admin, claim.id)).status_code == 200

    # ... cannot finish it, and a new one cannot choose the authenticator, whatever the spelling
    r = await client.post("/auth/register/totp/confirm", json={"registration_token": early, "code": h.next_code(totp_clock, setup["totp_secret"])})
    assert r.status_code == 400 and _code(r) == "email_verification_required", r.text
    for n, spelling in enumerate((victim, "retake@gmail.com", "R.e.Take+x@googlemail.com")):
        tok = await h.start_registration(client, spelling, f"0178888881{n}")
        r = await client.post("/auth/register/method", json={"registration_token": tok, "method": "totp"})
        assert r.status_code == 400 and _code(r) == "email_verification_required", (spelling, r.text)
    async with SessionLocal() as db:
        assert (await db.execute(select(func.count()).select_from(User).where(User.email_idx == claim.email_idx))).scalar() == 0

    # the claimant proves the mailbox and gets the address
    kv_clock["t"] += 61
    tok = await h.start_registration(client, victim, "01788888820")
    assert (await client.post("/auth/register/method", json={"registration_token": tok, "method": "email_otp"})).status_code == 200
    r = await client.post("/auth/register/email-otp/verify", json={"registration_token": tok, "code": h.email_code(victim)})
    assert r.status_code == 200, r.text


async def test_approve_refused_while_target_has_an_open_order(client, totp_clock, claim_room):
    """I2: closing an account with open business would strand orders and money."""
    admin = await h.make_admin(client, totp_clock)
    sq = await _squatter(client, totp_clock, "busy.buyer@gmail.com")
    await h.verify_user(client, totp_clock, admin, sq)  # ACTIVE: may buy
    seller = await h.register(client, totp_clock)
    await h.verify_user(client, totp_clock, admin, seller)
    dhaka = await h.district_id(client, "Dhaka")
    listing = await h.make_listing(client, seller, await h.first_institution_id(), area_id=dhaka)
    await money_flow.open_for_offers(client, {"buyer": sq, "seller": seller, "listing": listing, "dhaka": dhaka})

    await _file_claim(client, "busy.buyer@gmail.com", "busy.buyer@gmail.com")
    [claim] = await _claims()
    [row] = (await client.get("/admin/email-claims", headers=admin["headers"])).json()
    assert row["has_open_business"] is True
    r = await _approve(client, totp_clock, admin, claim.id)
    assert r.status_code == 400 and _code(r) == "claim_target_has_open_business"
    user = await _user(sq["id"])
    assert user.status == AccountStatus.ACTIVE and user.email_idx == claim.email_idx
    assert (await client.get("/me", headers=sq["headers"])).status_code == 200
    [claim] = await _claims()
    assert claim.status == EmailClaimStatus.PENDING_ADMIN


async def test_nid_approval_does_not_reopen_a_reclaimed_account(client, totp_clock, claim_room):
    """I3: an NID approval after the release records the NID but leaves the account closed."""
    admin = await h.make_admin(client, totp_clock)
    sq = await _squatter(client, totp_clock, "nid.later@gmail.com", "delivery")
    r = await h.submit_kyc(client, sq, "1990000000123")
    assert r.status_code == 201, r.text
    kyc_id = r.json()["id"]
    await _file_claim(client, "nid.later@gmail.com", "nid.later@gmail.com", "delivery")
    [claim] = await _claims()
    assert (await _approve(client, totp_clock, admin, claim.id)).status_code == 200
    r = await client.post(f"/admin/kyc/{kyc_id}/approve", headers=admin["headers"])
    assert r.status_code == 200, r.text
    user = await _user(sq["id"])
    assert user.status == AccountStatus.CLOSED and user.blocked_reason == "email_claimed"
    async with SessionLocal() as db:
        assert (await db.execute(select(KycSubmission.status).where(KycSubmission.id == uuid.UUID(kyc_id)))).scalar_one() == KycStatus.APPROVED


async def test_filing_a_claim_tells_the_holder_in_the_app_only(client, totp_clock, claim_room, kv_clock):
    """I2: the account holding the address gets an in-app notice (prove the address in Security settings to keep it).
    Never by email: the mailbox is the contested channel."""
    victim = "holder.notice@gmail.com"
    squatter = await _squatter(client, totp_clock, victim)
    sent_before = len(messaging.outbox)
    await _file_claim(client, victim, victim)
    async with SessionLocal() as db:
        notes = (await db.execute(select(Notification).where(Notification.user_id == uuid.UUID(squatter["id"])))).scalars().all()
        deliveries = (await db.execute(select(NotificationDelivery))).scalars().all()
    assert [n.type for n in notes] == ["email_claim_filed"] and notes[0].payload == {}
    assert deliveries == []  # no email / push outbox row
    assert [m.template for m in messaging.outbox[sent_before:]] == ["email_otp"]  # only the claimant's code
    # a second proof of the same open claim does not notify again
    kv_clock["t"] += 61
    await _file_claim(client, victim, victim)
    async with SessionLocal() as db:
        n = (await db.execute(select(Notification).where(Notification.user_id == uuid.UUID(squatter["id"])))).scalars().all()
    assert len(n) == 1


async def test_nid_rejection_keeps_the_reclaimed_marker(client, totp_clock, claim_room):
    """M-a: rejecting the NID of a reclaimed account must not overwrite `email_claimed`, or a later approval would
    reopen an account whose address was released."""
    admin = await h.make_admin(client, totp_clock)
    sq = await _squatter(client, totp_clock, "nid.reject@gmail.com", "delivery")
    r = await h.submit_kyc(client, sq, "1990000000456")
    assert r.status_code == 201, r.text
    kyc_id = uuid.UUID(r.json()["id"])
    await _file_claim(client, "nid.reject@gmail.com", "nid.reject@gmail.com", "delivery")
    [claim] = await _claims()
    assert (await _approve(client, totp_clock, admin, claim.id)).status_code == 200
    r = await client.post(f"/admin/kyc/{kyc_id}/reject", headers=admin["headers"], json={"reason": "photo unreadable"})
    assert r.status_code == 200, r.text
    user = await _user(sq["id"])
    assert user.status == AccountStatus.CLOSED and user.blocked_reason == "email_claimed"
    # a later NID approval (here: the same submission back in the queue) still leaves it closed
    async with SessionLocal() as db:
        await db.execute(update(KycSubmission).where(KycSubmission.id == kyc_id).values(status=KycStatus.SUBMITTED))
        await db.commit()
    assert (await client.post(f"/admin/kyc/{kyc_id}/approve", headers=admin["headers"])).status_code == 200
    user = await _user(sq["id"])
    assert user.status == AccountStatus.CLOSED and user.blocked_reason == "email_claimed"


async def test_claim_approve_needs_the_admins_authenticator(client, totp_clock, claim_room):
    """M-g: approving closes an account and moves its address, so it needs the same step-up as a method reset."""
    admin = await h.make_admin(client, totp_clock)
    sq = await _squatter(client, totp_clock, "stepup.claim@gmail.com")
    await _file_claim(client, "stepup.claim@gmail.com", "stepup.claim@gmail.com")
    [claim] = await _claims()
    r = await client.post(f"/admin/email-claims/{claim.id}/approve", headers=admin["headers"])
    assert r.status_code == 422  # no code at all
    right = h.next_code(totp_clock, admin["secret"])
    r = await _approve(client, totp_clock, admin, claim.id, "000000" if right != "000000" else "111111")
    assert r.status_code == 403 and _code(r) == "invalid_code"
    assert "admin.step_up_failed" in await _actions()
    assert (await _user(sq["id"])).status != AccountStatus.CLOSED
    [claim] = await _claims()
    assert claim.status == EmailClaimStatus.PENDING_ADMIN
    assert (await _approve(client, totp_clock, admin, claim.id)).status_code == 200
