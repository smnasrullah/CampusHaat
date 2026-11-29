"""Lost authenticator + no backup code: email + SMS + NID + password, admin approval, cool-off, re-enrolment."""
import uuid
from datetime import timedelta

import pytest
from sqlalchemy import select, update

from app.core.db import SessionLocal
from app.models import AuditLog, BackupCode, RecoveryRequest
from app.models.base import utcnow
from app.models.enums import RecoveryStatus
from tests import helpers as h

NID = "1990123456789"


async def _verified_user(client, clock, admin, nid=NID) -> dict:
    u = await h.register(client, clock)
    await h.verify_user(client, clock, admin, u, nid=nid)
    return u


async def _start(client, u) -> dict:
    r = await client.post("/auth/recovery/start", json={"identifier": u["email"]})
    assert r.status_code == 202 and r.json() == {"status": "sent"}
    return {"token": h.email_token(u["email"], "recovery_verify"), "sms_code": h.sms_code(u["phone"], "recovery_otp")}


async def _submit(client, u, nid=NID, password=h.PASSWORD) -> dict:
    f = await _start(client, u)
    r = await client.post("/auth/recovery/verify", json={**f, "nid_number": nid, "password": password})
    assert r.status_code == 202, r.text
    return f


async def _pending_id(client, admin) -> str:
    q = (await client.get("/admin/recovery", headers=admin["headers"])).json()
    assert len(q) == 1
    return q[0]["id"]


async def _end_cooloff() -> None:
    async with SessionLocal() as db:
        await db.execute(update(RecoveryRequest).values(usable_after=utcnow() - timedelta(minutes=1)))
        await db.commit()


async def test_full_recovery_replaces_the_authenticator(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await _verified_user(client, totp_clock, admin)
    await _submit(client, u)
    rid = await _pending_id(client, admin)
    detail = (await client.get(f"/admin/recovery/{rid}", headers=admin["headers"])).json()
    assert detail["request"]["factors"] == {"email": True, "sms": True, "nid": True, "password": True, "account_open": True}
    assert NID not in str(detail)  # the admin sees factor results, never the NID
    r = await client.post(f"/admin/recovery/{rid}/approve", headers=admin["headers"])
    assert r.status_code == 200 and r.json()["status"] == "approved"
    assert h.sent("sms", "recovery_approved", "+880" + u["phone"][1:])
    complete = h.email_token(u["email"], "recovery_approved", "complete_token")

    # cool-off: nothing can be completed for 24 h
    r = await client.post("/auth/recovery/complete", json={"token": complete, "password": h.PASSWORD})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "recovery_not_yet"
    await _end_cooloff()
    setup = (await client.post("/auth/recovery/complete", json={"token": complete, "password": h.PASSWORD})).json()
    r = await client.post("/auth/totp/reenrol/confirm", json={"setup_token": setup["setup_token"], "code": h.next_code(totp_clock, setup["totp_secret"])})
    assert r.status_code == 200 and len(r.json()["backup_codes"]) == 8

    # old sessions, old authenticator and old backup codes are dead; the new authenticator works
    assert (await client.get("/me", headers=u["headers"])).json()["detail"]["code"] == "session_revoked"
    old_secret, u["secret"] = u["secret"], setup["totp_secret"]
    await h.login(client, totp_clock, u)
    m = (await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD})).json()
    assert (await client.post("/auth/login/totp", json={"mfa_token": m["mfa_token"], "code": h.next_code(totp_clock, old_secret)})).status_code == 401
    m = (await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD})).json()
    assert (await client.post("/auth/login/totp", json={"mfa_token": m["mfa_token"], "code": u["backup_codes"][1]})).status_code == 401
    assert h.sent("email", "totp_reenrolled", u["email"])
    # the completion link is spent
    assert (await client.post("/auth/recovery/complete", json={"token": complete, "password": h.PASSWORD})).status_code == 400

    async with SessionLocal() as db:
        actions = [a for (a,) in (await db.execute(select(AuditLog.action))).all()]
        metas = [str(m) for (m,) in (await db.execute(select(AuditLog.meta))).all()]
        rr = (await db.execute(select(RecoveryRequest))).scalar_one()
    for a in ("recovery.start", "recovery.submitted", "admin.recovery_view", "admin.recovery_approve", "recovery.reenrol_started", "recovery.completed", "auth.totp_reenrolled"):
        assert a in actions, a
    assert not any(NID in m or u["phone"][1:] in m for m in metas)  # audited without PII
    assert rr.status == RecoveryStatus.COMPLETED


@pytest.mark.parametrize("wrong", ["sms", "nid", "password", "email"])
async def test_any_wrong_factor_gives_the_same_answer_and_kills_the_request(client, totp_clock, wrong):
    admin = await h.make_admin(client, totp_clock)
    u = await _verified_user(client, totp_clock, admin)
    f = await _start(client, u)
    body = {**f, "nid_number": NID, "password": h.PASSWORD}
    body.update({"sms": {"sms_code": "000000" if f["sms_code"] != "000000" else "111111"}, "nid": {"nid_number": "1990123456780"},
                 "password": {"password": "Wrong-Pass-123"}, "email": {"token": "z" * 43}}[wrong])
    r = await client.post("/auth/recovery/verify", json=body)
    assert r.status_code == 400 and r.json() == {"detail": {"code": "recovery_failed", "message": "Recovery could not be verified."}}
    r = await client.post("/auth/recovery/verify", json={**f, "nid_number": NID, "password": h.PASSWORD})
    queue = (await client.get("/admin/recovery", headers=admin["headers"])).json()
    if wrong == "email":  # a made-up link touches no request: the real one still works
        assert r.status_code == 202 and len(queue) == 1
    else:  # one try only: the correct values no longer work on this request
        assert r.status_code == 400 and r.json()["detail"]["code"] == "recovery_failed" and queue == []


async def test_another_users_nid_does_not_match(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    a = await _verified_user(client, totp_clock, admin, nid="1990123456789")
    await _verified_user(client, totp_clock, admin, nid="1990987654321")
    f = await _start(client, a)
    r = await client.post("/auth/recovery/verify", json={**f, "nid_number": "1990987654321", "password": h.PASSWORD})
    assert r.json()["detail"]["code"] == "recovery_failed"


async def test_start_answers_the_same_for_unknown_unverified_and_recoverable_accounts(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    good = await _verified_user(client, totp_clock, admin)
    no_nid = await h.register(client, totp_clock)
    answers = []
    for ident in (good["email"], no_nid["email"], "ghost@example.com", "01999999999"):
        r = await client.post("/auth/recovery/start", json={"identifier": ident})
        answers.append((r.status_code, r.json()))
    assert len(set(map(str, answers))) == 1
    # behind the scenes: the recoverable account got link + code, the one without an approved NID an explanation
    assert h.sent("email", "recovery_verify", good["email"]) and h.sent("sms", "recovery_otp")
    assert h.sent("email", "recovery_unavailable", no_nid["email"]) and not h.sent("email", "recovery_verify", no_nid["email"])
    async with SessionLocal() as db:
        assert len((await db.execute(select(RecoveryRequest))).scalars().all()) == 1


async def test_three_failed_requests_block_further_recovery_for_a_week(client, totp_clock, kv_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await _verified_user(client, totp_clock, admin)
    for _ in range(3):
        f = await _start(client, u)
        await client.post("/auth/recovery/verify", json={**f, "nid_number": "1990000000000", "password": h.PASSWORD})
        kv_clock["t"] += 61  # SMS cooldown
    n_sms = len([m for m in h.messaging.outbox if m.kind == "sms"])
    r = await client.post("/auth/recovery/start", json={"identifier": u["email"]})
    assert r.status_code == 202 and r.json() == {"status": "sent"}
    assert len([m for m in h.messaging.outbox if m.kind == "sms"]) == n_sms  # nothing sent
    async with SessionLocal() as db:
        assert (await db.execute(select(AuditLog).where(AuditLog.action == "recovery.refused_too_many_failures"))).first()


async def test_owner_can_cancel_an_approved_recovery(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await _verified_user(client, totp_clock, admin)
    await _submit(client, u)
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
    u = await _verified_user(client, totp_clock, admin)
    await _submit(client, u)
    await client.post(f"/admin/recovery/{await _pending_id(client, admin)}/approve", headers=admin["headers"])
    await _end_cooloff()
    setup = (await client.post("/auth/recovery/complete", json={"token": h.email_token(u["email"], "recovery_approved", "complete_token"), "password": h.PASSWORD})).json()
    await client.post("/auth/recovery/cancel", json={"token": h.email_token(u["email"], "recovery_approved", "cancel_token")})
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
    u = await h.register(client, totp_clock)
    await h.verify_user(client, totp_clock, admin, u)
    assert (await client.get("/admin/recovery", headers=u["headers"])).status_code == 403
    assert (await client.post(f"/admin/recovery/{rid}/approve", headers=u["headers"])).status_code == 403
    assert (await client.get("/admin/recovery")).status_code == 401


async def test_admin_reject_tells_the_owner(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await _verified_user(client, totp_clock, admin)
    await _submit(client, u)
    r = await client.post(f"/admin/recovery/{await _pending_id(client, admin)}/reject", headers=admin["headers"], json={"reason": "selfie does not match"})
    assert r.json()["status"] == "rejected" and h.sent("email", "recovery_rejected", u["email"])


async def test_signed_in_reenrolment_with_a_backup_code(client, totp_clock):
    u = await h.register(client, totp_clock)
    # lost the phone: log in with a backup code, then re-enrol with password + another backup code
    m = (await client.post("/auth/login", json={"identifier": u["email"], "password": h.PASSWORD})).json()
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
