"""Lost authenticator + no backup code: NID (delivery / shop accounts) + password (+ email link only when Gmail OTP is
on), admin approval, cool-off, re-enrolment. A student / teacher account has no NID: password (+ email) and the admin
decide (tests at the end). No SMS anywhere."""
import uuid
from datetime import timedelta

import pytest
from sqlalchemy import select, update

from app.core.db import SessionLocal
from app.models import AuditLog, BackupCode, RecoveryRequest, User, UserVerificationMethod
from app.models.base import utcnow
from app.models.enums import RecoveryStatus
from tests import helpers as h

NID = "1990123456789"
FAILED = {"detail": {"code": "recovery_failed", "message": "Recovery could not be verified."}}


async def _verified_user(client, clock, admin, nid=NID) -> dict:
    u = await h.register(client, clock, account_type="delivery")
    await h.verify_user(client, clock, admin, u, nid=nid)
    return u


async def _start(client, ident: str, account_type: str = "delivery") -> str:
    """Email OTP off: the token comes back in the response, for every identifier."""
    r = await client.post("/auth/recovery/start", json={"identifier": ident, "account_type": account_type})
    assert r.status_code == 202, r.text
    assert set(r.json()) == {"status", "recovery_token"} and r.json()["status"] == "sent"
    return r.json()["recovery_token"]


async def _start_email(client, u) -> str:
    """Email OTP on: the token only goes to the stored address."""
    r = await client.post("/auth/recovery/start", json={"identifier": u["email"], "account_type": u["account_type"]})
    assert r.status_code == 202 and r.json() == {"status": "sent"}
    return h.email_token(u["email"], "recovery_verify")


async def _submit(client, token: str, nid=NID, password=h.PASSWORD):
    return await client.post("/auth/recovery/verify", json={"token": token, "nid_number": nid, "password": password})


async def _pending_id(client, admin) -> str:
    q = (await client.get("/admin/recovery", headers=admin["headers"])).json()
    assert len(q) == 1
    return q[0]["id"]


async def _approved(client, clock, admin) -> tuple[dict, str, str]:
    """A recoverable user whose (email-off) recovery an admin approved. Returns (user, recovery token, recovery id)."""
    u = await _verified_user(client, clock, admin)
    token = await _start(client, u["email"])
    assert (await _submit(client, token)).status_code == 202
    rid = await _pending_id(client, admin)
    assert (await client.post(f"/admin/recovery/{rid}/approve", headers=admin["headers"])).status_code == 200
    return u, token, rid


async def _end_cooloff() -> None:
    async with SessionLocal() as db:
        await db.execute(update(RecoveryRequest).values(usable_after=utcnow() - timedelta(minutes=1)))
        await db.commit()


async def _reenrol(client, clock, setup) -> dict:
    r = await client.post("/auth/totp/reenrol/confirm", json={"setup_token": setup["setup_token"], "code": h.next_code(clock, setup["totp_secret"])})
    assert r.status_code == 200, r.text
    return r.json()


async def test_full_recovery_replaces_the_authenticator(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await _verified_user(client, totp_clock, admin)
    token = await _start(client, u["email"])
    assert not h.sent("email", "recovery_verify", u["email"])  # email OTP is off: no link by mail
    r = await _submit(client, token)
    assert r.status_code == 202 and r.json() == {"status": "pending_admin"}
    rid = await _pending_id(client, admin)
    detail = (await client.get(f"/admin/recovery/{rid}", headers=admin["headers"])).json()
    assert detail["request"]["factors"] == {"nid": True, "password": True, "account_open": True}
    assert NID not in str(detail)  # the admin sees factor results, never the NID
    r = await client.post(f"/admin/recovery/{rid}/approve", headers=admin["headers"])
    assert r.status_code == 200 and r.json()["status"] == "approved"
    # the owner is told in the app (cancel button); no completion link is mailed while email OTP is off
    notes = (await client.get("/notifications", headers=u["headers"])).json()
    assert [n["payload"]["recovery_id"] for n in notes if n["type"] == "recovery_approved"] == [rid]
    assert not h.sent("email", "recovery_approved", u["email"])

    # cool-off: nothing can be completed for 24 h
    r = await client.post("/auth/recovery/complete", json={"token": token, "password": h.PASSWORD})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "recovery_not_yet"
    await _end_cooloff()
    r = await client.post("/auth/recovery/complete", json={"token": token, "password": "Wrong-Pass-123"})
    assert r.json() == FAILED
    setup = (await client.post("/auth/recovery/complete", json={"token": token, "password": h.PASSWORD})).json()
    assert len((await _reenrol(client, totp_clock, setup))["backup_codes"]) == 8

    # old sessions, old authenticator and old backup codes are dead; the new authenticator works
    assert (await client.get("/me", headers=u["headers"])).json()["detail"]["code"] == "session_revoked"
    old_secret, u["secret"] = u["secret"], setup["totp_secret"]
    await h.login(client, totp_clock, u)
    m = (await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD, "account_type": u["account_type"]})).json()
    assert (await client.post("/auth/login/totp", json={"mfa_token": m["mfa_token"], "code": h.next_code(totp_clock, old_secret)})).status_code == 401
    m = (await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD, "account_type": u["account_type"]})).json()
    assert (await client.post("/auth/login/totp", json={"mfa_token": m["mfa_token"], "code": u["backup_codes"][1]})).status_code == 401
    # the recovery token is spent
    assert (await client.post("/auth/recovery/complete", json={"token": token, "password": h.PASSWORD})).status_code == 400

    async with SessionLocal() as db:
        actions = [a for (a,) in (await db.execute(select(AuditLog.action))).all()]
        metas = [str(m) for (m,) in (await db.execute(select(AuditLog.meta))).all()]
        rr = (await db.execute(select(RecoveryRequest))).scalar_one()
    for a in ("recovery.start", "recovery.submitted", "admin.recovery_view", "admin.recovery_approve", "recovery.reenrol_started", "recovery.completed", "auth.totp_reenrolled"):
        assert a in actions, a
    assert not any(NID in m or u["phone"][1:] in m or token in m for m in metas)  # audited without PII or tokens
    assert rr.status == RecoveryStatus.COMPLETED and rr.requester_token_hash is None


@pytest.mark.parametrize("stored,typed", [(NID, "১৯৯০১২৩৪৫৬৭৮৯"), ("১৯৯০১২৩৪৫৬৭৮৯", NID)])
async def test_recovery_matches_the_nid_in_either_digits(client, totp_clock, stored, typed):
    admin = await h.make_admin(client, totp_clock)
    u = await _verified_user(client, totp_clock, admin, nid=stored)
    assert (await _submit(client, await _start(client, u["email"]), nid=typed)).status_code == 202
    detail = (await client.get(f"/admin/recovery/{await _pending_id(client, admin)}", headers=admin["headers"])).json()
    assert detail["request"]["factors"]["nid"] is True


async def test_full_recovery_with_email_link(client, totp_clock, email_otp_on):
    admin = await h.make_admin(client, totp_clock)
    u = await _verified_user(client, totp_clock, admin)
    token = await _start_email(client, u)
    assert (await _submit(client, token)).status_code == 202
    rid = await _pending_id(client, admin)
    detail = (await client.get(f"/admin/recovery/{rid}", headers=admin["headers"])).json()
    assert detail["request"]["factors"] == {"email": True, "nid": True, "password": True, "account_open": True}
    await client.post(f"/admin/recovery/{rid}/approve", headers=admin["headers"])
    complete = h.email_token(u["email"], "recovery_approved", "complete_token")
    # the link token from the start mail is not a completion token
    await _end_cooloff()
    assert (await client.post("/auth/recovery/complete", json={"token": token, "password": h.PASSWORD})).status_code == 400
    setup = (await client.post("/auth/recovery/complete", json={"token": complete, "password": h.PASSWORD})).json()
    await _reenrol(client, totp_clock, setup)
    assert (await client.post("/auth/recovery/complete", json={"token": complete, "password": h.PASSWORD})).status_code == 400
    async with SessionLocal() as db:
        assert (await db.execute(select(RecoveryRequest.status))).scalar_one() == RecoveryStatus.COMPLETED


async def test_start_same_body_shape_for_every_account_email_off(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    good = await _verified_user(client, totp_clock, admin)
    open_req = await _verified_user(client, totp_clock, admin, nid="1990987654321")
    assert (await _submit(client, await _start(client, open_req["email"]), nid="1990987654321")).status_code == 202  # waits for admin
    no_nid = await h.register(client, totp_clock, account_type="delivery")
    blocked = await _verified_user(client, totp_clock, admin, nid="1990555555555")
    await client.post(f"/admin/users/{blocked['id']}/block", headers=admin["headers"], json={"reason": "test block"})
    too_many = await _verified_user(client, totp_clock, admin, nid="1990444444444")
    for _ in range(3):
        await _submit(client, await _start(client, too_many["email"]), nid="1990000000000")
    bodies = []
    for ident in (good["email"], open_req["email"], no_nid["email"], blocked["email"], too_many["email"], "ghost@example.com", "01999999999"):
        r = await client.post("/auth/recovery/start", json={"identifier": ident, "account_type": "delivery"})
        assert r.status_code == 202
        bodies.append(r.json())
    assert all(set(b) == {"status", "recovery_token"} and b["status"] == "sent" for b in bodies)
    assert len({len(b["recovery_token"]) for b in bodies}) == 1
    assert len({b["recovery_token"] for b in bodies}) == len(bodies)
    # only the recoverable account got a stored request (decoys are never stored)
    async with SessionLocal() as db:
        started = (await db.execute(select(RecoveryRequest).where(RecoveryRequest.status == RecoveryStatus.STARTED))).scalars().all()
    assert [str(rr.user_id) for rr in started] == [good["id"]]


async def test_start_answers_the_same_for_every_account_email_on(client, totp_clock, email_otp_on):
    admin = await h.make_admin(client, totp_clock)
    good = await _verified_user(client, totp_clock, admin)
    no_nid = await h.register(client, totp_clock, account_type="delivery")
    answers = []
    for ident in (good["email"], no_nid["email"], "ghost@example.com", "01999999999"):
        r = await client.post("/auth/recovery/start", json={"identifier": ident, "account_type": "delivery"})
        answers.append((r.status_code, r.json()))
    assert set(map(str, answers)) == {str((202, {"status": "sent"}))}
    # behind the scenes: the recoverable account got the link, the one without an approved NID an explanation
    assert h.sent("email", "recovery_verify", good["email"])
    assert h.sent("email", "recovery_unavailable", no_nid["email"]) and not h.sent("email", "recovery_verify", no_nid["email"])
    async with SessionLocal() as db:
        rr = (await db.execute(select(RecoveryRequest))).scalar_one()
    assert rr.requester_token_hash is None  # nothing usable was handed to the requester


async def test_decoy_token_fails_like_a_wrong_factor(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await _verified_user(client, totp_clock, admin)
    decoy = await _start(client, "ghost@example.com")
    r = await _submit(client, decoy)
    assert r.status_code == 400 and r.json() == FAILED
    real = await _start(client, u["email"])
    r = await _submit(client, real, password="Wrong-Pass-123")
    assert r.status_code == 400 and r.json() == FAILED
    assert (await client.post("/auth/recovery/complete", json={"token": decoy, "password": h.PASSWORD})).json()["detail"]["code"] == "invalid_link"


@pytest.mark.parametrize("wrong", ["nid", "password"])
async def test_wrong_factor_kills_request(client, totp_clock, wrong):
    admin = await h.make_admin(client, totp_clock)
    u = await _verified_user(client, totp_clock, admin)
    token = await _start(client, u["email"])
    body = {"token": token, "nid_number": NID, "password": h.PASSWORD} | {"nid": {"nid_number": "1990123456780"}, "password": {"password": "Wrong-Pass-123"}}[wrong]
    r = await client.post("/auth/recovery/verify", json=body)
    assert r.status_code == 400 and r.json() == FAILED
    # one try only: the correct values no longer work on this request
    r = await _submit(client, token)
    assert r.status_code == 400 and r.json() == FAILED
    assert (await client.get("/admin/recovery", headers=admin["headers"])).json() == []


async def test_made_up_token_touches_no_request(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await _verified_user(client, totp_clock, admin)
    token = await _start(client, u["email"])
    assert (await _submit(client, "z" * 43)).json() == FAILED
    assert (await _submit(client, token)).status_code == 202


async def test_another_users_nid_does_not_match(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    a = await _verified_user(client, totp_clock, admin, nid="1990123456789")
    await _verified_user(client, totp_clock, admin, nid="1990987654321")
    r = await _submit(client, await _start(client, a["email"]), nid="1990987654321")
    assert r.json()["detail"]["code"] == "recovery_failed"


async def test_three_failed_requests_block_further_recovery_for_a_week(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await _verified_user(client, totp_clock, admin)
    for _ in range(3):
        await _submit(client, await _start(client, u["email"]), nid="1990000000000")
    token = await _start(client, u["email"])  # same answer as ever ...
    assert (await _submit(client, token)).json() == FAILED  # ... but it is a decoy
    async with SessionLocal() as db:
        assert (await db.execute(select(AuditLog).where(AuditLog.action == "recovery.refused_too_many_failures"))).first()
        assert len((await db.execute(select(RecoveryRequest))).scalars().all()) == 3


async def test_owner_cancels_in_app(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u, token, rid = await _approved(client, totp_clock, admin)
    r = await client.post(f"/me/recovery/{rid}/cancel", headers=u["headers"])
    assert r.status_code == 200 and r.json() == {"status": "cancelled"}
    assert (await client.get("/me", headers=u["headers"])).status_code == 200  # the owner's own session stays
    await _end_cooloff()
    assert (await client.post("/auth/recovery/complete", json={"token": token, "password": h.PASSWORD})).status_code == 400
    r = await client.post(f"/me/recovery/{rid}/cancel", headers=u["headers"])  # once only
    assert r.status_code == 404 and r.json()["detail"]["code"] == "recovery_not_found"
    async with SessionLocal() as db:
        rr = (await db.execute(select(RecoveryRequest))).scalar_one()
        assert rr.status == RecoveryStatus.CANCELLED and rr.requester_token_hash is None
        assert (await db.execute(select(AuditLog).where(AuditLog.action == "recovery.cancel", AuditLog.target_id == rid))).first()


async def test_cannot_cancel_someone_elses_recovery(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u, token, rid = await _approved(client, totp_clock, admin)
    other = await h.register(client, totp_clock, account_type="delivery")
    r = await client.post(f"/me/recovery/{rid}/cancel", headers=other["headers"])
    missing = await client.post(f"/me/recovery/{uuid.uuid4()}/cancel", headers=other["headers"])
    assert r.status_code == missing.status_code == 404 and r.json() == missing.json()
    assert r.json()["detail"]["code"] == "recovery_not_found"
    assert (await client.post(f"/me/recovery/{rid}/cancel")).status_code == 401
    async with SessionLocal() as db:
        assert (await db.execute(select(RecoveryRequest.status))).scalar_one() == RecoveryStatus.APPROVED


async def test_only_an_approved_recovery_can_be_cancelled_in_app(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await _verified_user(client, totp_clock, admin)
    assert (await _submit(client, await _start(client, u["email"]))).status_code == 202
    rid = await _pending_id(client, admin)
    r = await client.post(f"/me/recovery/{rid}/cancel", headers=u["headers"])
    assert r.status_code == 404 and r.json()["detail"]["code"] == "recovery_not_found"


async def test_no_sms_sent_anywhere(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u, token, rid = await _approved(client, totp_clock, admin)
    await _end_cooloff()
    setup = (await client.post("/auth/recovery/complete", json={"token": token, "password": h.PASSWORD})).json()
    await _reenrol(client, totp_clock, setup)
    assert h.messaging.outbox and all(m.kind == "email" for m in h.messaging.outbox)


async def test_owner_can_cancel_an_approved_recovery_by_email_link(client, totp_clock, email_otp_on):
    admin = await h.make_admin(client, totp_clock)
    u = await _verified_user(client, totp_clock, admin)
    assert (await _submit(client, await _start_email(client, u))).status_code == 202
    await client.post(f"/admin/recovery/{await _pending_id(client, admin)}/approve", headers=admin["headers"])
    cancel = h.email_token(u["email"], "recovery_approved", "cancel_token")
    complete = h.email_token(u["email"], "recovery_approved", "complete_token")
    assert (await client.post("/auth/recovery/cancel", json={"token": cancel})).json() == {"status": "cancelled"}
    assert (await client.get("/me", headers=u["headers"])).json()["detail"]["code"] == "session_revoked"
    await _end_cooloff()
    assert (await client.post("/auth/recovery/complete", json={"token": complete, "password": h.PASSWORD})).status_code == 400
    assert (await client.post("/auth/recovery/cancel", json={"token": cancel})).status_code == 400  # single use


async def test_cancel_after_complete_started_blocks_the_reenrolment(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u, token, rid = await _approved(client, totp_clock, admin)
    await _end_cooloff()
    setup = (await client.post("/auth/recovery/complete", json={"token": token, "password": h.PASSWORD})).json()
    assert (await client.post(f"/me/recovery/{rid}/cancel", headers=u["headers"])).status_code == 200
    r = await client.post("/auth/totp/reenrol/confirm", json={"setup_token": setup["setup_token"], "code": h.next_code(totp_clock, setup["totp_secret"])})
    assert r.status_code == 401


async def test_admin_cannot_approve_own_recovery_and_users_cannot_reach_the_queue(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    async with SessionLocal() as db:
        rr = RecoveryRequest(user_id=uuid.UUID(admin["id"]), status=RecoveryStatus.PENDING_ADMIN, factors={}, expires_at=utcnow() + timedelta(days=1))
        db.add(rr)
        await db.commit()
        rid = rr.id
    r = await client.post(f"/admin/recovery/{rid}/approve", headers=admin["headers"])
    assert r.status_code == 403 and r.json()["detail"]["code"] == "cannot_review_own_recovery"
    u = await h.register(client, totp_clock, account_type="delivery")
    await h.verify_user(client, totp_clock, admin, u)
    assert (await client.get("/admin/recovery", headers=u["headers"])).status_code == 403
    assert (await client.post(f"/admin/recovery/{rid}/approve", headers=u["headers"])).status_code == 403
    assert (await client.get("/admin/recovery")).status_code == 401


async def test_admin_reject_tells_the_owner(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await _verified_user(client, totp_clock, admin)
    assert (await _submit(client, await _start(client, u["email"]))).status_code == 202
    r = await client.post(f"/admin/recovery/{await _pending_id(client, admin)}/reject", headers=admin["headers"], json={"reason": "selfie does not match"})
    assert r.json()["status"] == "rejected" and h.sent("email", "recovery_rejected", u["email"])


async def test_signed_in_reenrolment_with_a_backup_code(client, totp_clock):
    u = await h.register(client, totp_clock, account_type="delivery")
    # lost the phone: log in with a backup code, then re-enrol with password + another backup code
    m = (await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD, "account_type": u["account_type"]})).json()
    tok = (await client.post("/auth/login/totp", json={"mfa_token": m["mfa_token"], "code": u["backup_codes"][0]})).json()["access_token"]
    hdr = {"Authorization": f"Bearer {tok}"}
    bad = await client.post("/me/totp/reenrol", headers=hdr, json={"password": "Wrong-Pass-123", "code": u["backup_codes"][1]})
    assert bad.status_code == 400
    setup = (await client.post("/me/totp/reenrol", headers=hdr, json={"password": h.PASSWORD, "code": u["backup_codes"][2]})).json()
    # until confirmed, the OLD authenticator still works (an abandoned attempt changes nothing)
    await h.login(client, totp_clock, u)
    for _ in range(5):
        await client.post("/auth/totp/reenrol/confirm", json={"setup_token": setup["setup_token"], "code": "000000"})
    r = await client.post("/auth/totp/reenrol/confirm", json={"setup_token": setup["setup_token"], "code": h.next_code(totp_clock, setup["totp_secret"])})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "otp_attempts_exceeded"  # brute force capped per token
    setup = (await client.post("/me/totp/reenrol", headers=u["headers"], json={"password": h.PASSWORD, "code": u["backup_codes"][3]})).json()
    r = await client.post("/auth/totp/reenrol/confirm", json={"setup_token": setup["setup_token"], "code": h.next_code(totp_clock, setup["totp_secret"])})
    assert r.status_code == 200
    async with SessionLocal() as db:
        assert len((await db.execute(select(BackupCode).where(BackupCode.used_at.is_(None)))).scalars().all()) == 8


async def test_owner_is_warned_by_mail_without_any_token_email_off(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u, token, rid = await _approved(client, totp_clock, admin)
    submitted = h.sent("email", "recovery_submitted_notice", u["email"])
    approved = h.sent("email", "recovery_approved_notice", u["email"])
    assert submitted and approved
    async with SessionLocal() as db:
        rr = (await db.execute(select(RecoveryRequest))).scalar_one()
    assert rr.complete_token_hash is None and rr.cancel_token_hash is None  # no completion / cancel token exists to leak
    for m in (submitted, approved):
        assert token not in m.body and token not in str(m.meta) and "/recover/" not in m.body
        assert "http://web.test/login" in m.body
    assert approved.meta["usable_after"] in approved.body
    assert not h.sent("email", "recovery_approved", u["email"])


async def test_email_link_path_sends_no_notice_mails(client, totp_clock, email_otp_on):
    admin = await h.make_admin(client, totp_clock)
    u = await _verified_user(client, totp_clock, admin)
    assert (await _submit(client, await _start_email(client, u))).status_code == 202
    await client.post(f"/admin/recovery/{await _pending_id(client, admin)}/approve", headers=admin["headers"])
    assert h.sent("email", "recovery_approved", u["email"])  # the link mail, as before
    assert not h.sent("email", "recovery_submitted_notice") and not h.sent("email", "recovery_approved_notice")


# ------------------------------------------- C1: recovery meets an admin method reset
async def _admin_reset(client, totp_clock, admin, u):
    r = await client.post(
        f"/admin/users/{u['id']}/verification/reset", headers=admin["headers"],
        json={"reason": "lost phone, NID checked in person", "totp_code": h.next_code(totp_clock, admin["secret"])},
    )
    assert r.status_code == 200, r.text


async def _password_login(client, u):
    r = await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD, "account_type": u["account_type"]})
    assert r.status_code == 200, r.text
    return r.json()


async def test_admin_reset_cancels_an_approved_recovery(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u, token, rid = await _approved(client, totp_clock, admin)
    await _admin_reset(client, totp_clock, admin, u)
    async with SessionLocal() as db:
        rr = (await db.execute(select(RecoveryRequest))).scalar_one()
        actions = [a for (a,) in (await db.execute(select(AuditLog.action))).all()]
    assert rr.status == RecoveryStatus.CANCELLED
    assert rr.complete_token_hash is None and rr.cancel_token_hash is None and rr.requester_token_hash is None and rr.email_token_hash is None
    assert "recovery.cancelled_by_reset" in actions
    await _end_cooloff()
    r = await client.post("/auth/recovery/complete", json={"token": token, "password": h.PASSWORD})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "invalid_link"
    # the reset's own path still works: a NEW secret at the next login, then the account is active again
    setup = await _password_login(client, u)
    assert setup["next"] == "totp_setup" and setup["totp_secret"] != u["secret"]
    r = await client.post("/auth/totp/confirm", json={"setup_token": setup["setup_token"], "code": h.next_code(totp_clock, setup["totp_secret"])})
    assert r.status_code == 200, r.text


async def test_recovery_after_admin_reset_registers_the_new_authenticator(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await _verified_user(client, totp_clock, admin)
    await _admin_reset(client, totp_clock, admin, u)
    token = await _start(client, u["email"])
    assert (await _submit(client, token)).status_code == 202
    assert (await client.post(f"/admin/recovery/{await _pending_id(client, admin)}/approve", headers=admin["headers"])).status_code == 200
    await _end_cooloff()
    setup = (await client.post("/auth/recovery/complete", json={"token": token, "password": h.PASSWORD})).json()
    out = await _reenrol(client, totp_clock, setup)
    # the session from re-enrolment is usable: the account proved a method again
    me = await client.get("/me", headers={"Authorization": f"Bearer {out['access_token']}"})
    assert me.status_code == 200 and me.json()["status"] == "active", me.text
    # the password alone never re-discloses the confirmed secret: it asks for a code
    body = await _password_login(client, u)
    assert body["next"] != "totp_setup" and setup["totp_secret"] not in str(body)
    assert [m["key"] for m in body["methods"]] == ["totp"]
    u["secret"] = setup["totp_secret"]
    await h.login(client, totp_clock, u)


async def test_login_never_hands_out_a_confirmed_secret(client, totp_clock):
    """Zero usable methods but a confirmed authenticator left behind (a disabled row): the setup is a NEW secret."""
    u = await h.register(client, totp_clock, account_type="delivery")
    async with SessionLocal() as db:
        await db.execute(update(UserVerificationMethod).where(UserVerificationMethod.user_id == uuid.UUID(u["id"])).values(disabled_at=utcnow()))
        await db.commit()
    body = await _password_login(client, u)
    assert body["next"] == "totp_setup" and body["totp_secret"] != u["secret"]
    async with SessionLocal() as db:
        user = (await db.execute(select(User).where(User.id == uuid.UUID(u["id"])))).scalar_one()
    assert user.totp_confirmed_at is None and user.totp_last_step is None
    # the old app's codes are dead; the new secret confirms normally
    m = await client.post("/auth/totp/confirm", json={"setup_token": body["setup_token"], "code": h.next_code(totp_clock, u["secret"])})
    assert m.status_code == 400
    r = await client.post("/auth/totp/confirm", json={"setup_token": body["setup_token"], "code": h.next_code(totp_clock, body["totp_secret"])})
    assert r.status_code == 200, r.text


async def test_recovery_restores_an_email_only_user_after_the_flag_is_switched_off(client, totp_clock, settings, kv_clock):
    settings(verification_methods="totp,email_otp", email_backend="memory", email_otp_sends_per_hour=50)
    admin = await h.make_admin(client, totp_clock)
    u = await _verified_user(client, totp_clock, admin)
    # add Gmail OTP, then drop the authenticator (proof: an email code)
    assert (await client.post("/me/verification/email-otp/send", headers=u["headers"], json={"purpose": "enrol"})).status_code == 200
    r = await client.post("/me/verification/email-otp/enrol", headers=u["headers"], json={"code": h.email_code(u["email"])})
    assert r.status_code == 200, r.text
    kv_clock["t"] += 61
    assert (await client.post("/me/verification/email-otp/send", headers=u["headers"], json={"purpose": "sensitive_action"})).status_code == 200
    r = await client.post("/me/verification/totp/remove", headers=u["headers"], json={"proof_method": "email_otp", "code": h.email_code(u["email"])})
    assert r.status_code == 200, r.text
    settings(verification_methods="totp")  # Gmail OTP switched off: this account has nothing usable left
    r = await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD, "account_type": u["account_type"]})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "no_method_available"

    token = await _start(client, u["email"])
    assert (await _submit(client, token)).status_code == 202
    assert (await client.post(f"/admin/recovery/{await _pending_id(client, admin)}/approve", headers=admin["headers"])).status_code == 200
    await _end_cooloff()
    setup = (await client.post("/auth/recovery/complete", json={"token": token, "password": h.PASSWORD})).json()
    await _reenrol(client, totp_clock, setup)
    body = await _password_login(client, u)
    assert [m["key"] for m in body["methods"]] == ["totp"], body
    u["secret"] = setup["totp_secret"]
    await h.login(client, totp_clock, u)


async def test_disabled_totp_row_is_not_a_proof(client, totp_clock):
    """M2: a confirmed secret behind a disabled method row proves nothing (here: signed-in re-enrolment)."""
    u = await h.register(client, totp_clock, account_type="delivery")
    async with SessionLocal() as db:
        await db.execute(update(UserVerificationMethod).where(UserVerificationMethod.user_id == uuid.UUID(u["id"])).values(disabled_at=utcnow()))
        await db.commit()
    r = await client.post("/me/totp/reenrol", headers=u["headers"], json={"password": h.PASSWORD, "code": h.next_code(totp_clock, u["secret"])})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "invalid_code"


# ------------------------------------------------------- a user account: no NID
async def test_user_account_recovers_with_password_and_admin_approval(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock)  # a student account: no NID, ever
    token = await _start(client, u["email"], "user")
    r = await client.post("/auth/recovery/verify", json={"token": token, "password": h.PASSWORD})
    assert r.status_code == 202 and r.json() == {"status": "pending_admin"}
    rid = await _pending_id(client, admin)
    detail = (await client.get(f"/admin/recovery/{rid}", headers=admin["headers"])).json()
    assert "nid" not in detail["request"]["factors"] and all(detail["request"]["factors"].values())
    assert (await client.post(f"/admin/recovery/{rid}/approve", headers=admin["headers"])).status_code == 200
    await _end_cooloff()
    setup = (await client.post("/auth/recovery/complete", json={"token": token, "password": h.PASSWORD})).json()
    await _reenrol(client, totp_clock, setup)


async def test_user_account_recovery_still_needs_the_password(client, totp_clock):
    await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock)
    token = await _start(client, u["email"], "user")
    r = await client.post("/auth/recovery/verify", json={"token": token, "password": "Wrong-Pass-123"})
    assert r.status_code == 400 and r.json() == FAILED


async def test_recovery_of_one_type_never_starts_for_another(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock)  # only a user account holds this address
    token = await _start(client, u["email"], "delivery")  # same answer shape: a decoy
    r = await client.post("/auth/recovery/verify", json={"token": token, "nid_number": NID, "password": h.PASSWORD})
    assert r.status_code == 400 and r.json() == FAILED
    assert (await client.get("/admin/recovery", headers=admin["headers"])).json() == []
