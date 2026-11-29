"""Account recovery when the authenticator is lost and no backup code is left.

start    : identifier -> ALWAYS the same 202. Only if the account exists, is not blocked, has an admin-APPROVED NID and
           is not over the failure limit: email link to the STORED address + SMS code to the STORED phone.
verify   : link token + SMS code + NID number + password, all in one go, ONE try per request. Any wrong factor gives
           the same `recovery_failed`; the request is then dead and counts towards the 7-day failure limit.
admin    : approve / reject (never their own request). Approval starts a cool-off; the owner gets email + SMS
           with a cancel link.
complete : after the cool-off, link + password -> new authenticator secret (pending until proven with a code).
Every step is audited, without PII.
"""
from __future__ import annotations

from datetime import timedelta

from fastapi import BackgroundTasks, Request
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.deps import audit
from app.core.errors import AppError, bad_request, forbidden, not_found
from app.core.messaging import send_sms
from app.core.net import client_ip, rate_key_ip
from app.core.ratelimit import check_limit
from app.core.security import (
    blind_index,
    encrypt_str,
    hash_password,
    hash_token,
    new_opaque_token,
    new_totp_secret,
    normalize_nid,
    verify_password,
)
from app.models import AuditLog, KycSubmission, RecoveryRequest, User
from app.models.base import utcnow
from app.models.enums import AccountStatus, KycStatus, RecoveryStatus as R
from app.schemas.api import TotpSetupInfo
from app.services import otp, templates
from app.services.accounts import find_user, mail_user, notify_admins, revoke_all, totp_setup_payload
from app.services.common import user_phone

PURPOSE = "rec"
_DECOY_HASH = hash_password("decoy-password-for-timing-1A")  # unknown links cost the same argon2 work
_OPEN = (R.STARTED, R.PENDING_ADMIN, R.APPROVED)


def _generic() -> AppError:
    return bad_request("recovery_failed", "Recovery could not be verified.")


async def _approved_nid_idx(db: AsyncSession, user_id) -> str | None:
    return (
        await db.execute(select(KycSubmission.nid_idx).where(KycSubmission.user_id == user_id, KycSubmission.status == KycStatus.APPROVED).limit(1))
    ).scalar_one_or_none()


async def start(db: AsyncSession, identifier: str, request: Request, bg: BackgroundTasks) -> None:
    s, now = get_settings(), utcnow()
    user = await find_user(db, identifier)
    if user is None or user.status == AccountStatus.BLOCKED:
        return
    failures = (
        await db.execute(select(func.count()).select_from(RecoveryRequest).where(RecoveryRequest.user_id == user.id, RecoveryRequest.status == R.FAILED, RecoveryRequest.created_at >= now - timedelta(days=7)))
    ).scalar_one()
    if failures >= s.recovery_max_failures:
        await audit(db, "recovery.refused_too_many_failures", None, "user", user.id, request)
        return
    if await _approved_nid_idx(db, user.id) is None:
        await audit(db, "recovery.unavailable_no_nid", None, "user", user.id, request)
        mail_user(bg, user, "recovery_unavailable")
        return
    open_rows = (await db.execute(select(RecoveryRequest).where(RecoveryRequest.user_id == user.id, RecoveryRequest.status.in_(_OPEN)))).scalars().all()
    for rr in open_rows:
        if rr.status == R.STARTED or rr.expires_at <= now:
            rr.status, rr.email_token_hash = R.EXPIRED, None  # a new start replaces an unfinished one
        else:
            await audit(db, "recovery.start_ignored_open_request", None, "recovery", rr.id, request)
            return  # one at a time: waiting for admin / cool-off

    raw = new_opaque_token(32)
    rr = RecoveryRequest(user_id=user.id, email_token_hash=hash_token(raw), ip=client_ip(request), user_agent=request.headers.get("user-agent", "")[:255], created_at=now, expires_at=now + timedelta(hours=1))
    db.add(rr)
    await db.flush()
    mail_user(bg, user, "recovery_verify", link=f"{s.frontend_base_url}/recover/verify?t={raw}", token=raw)
    try:
        await otp.issue(PURPOSE, str(rr.id), user_phone(user), user.phone_idx, rate_key_ip(request), bg, "recovery_otp")
    except AppError as e:  # a limit must not reveal that the account exists: same 202, the user can retry later
        await audit(db, "recovery.sms_not_sent", None, "recovery", rr.id, request, reason=e.detail["code"])  # type: ignore[index]
    await audit(db, "recovery.start", None, "recovery", rr.id, request)


async def verify(db: AsyncSession, email_token: str, sms_code: str, nid_number: str, password: str, request: Request) -> None:
    stmt = select(RecoveryRequest).where(RecoveryRequest.email_token_hash == hash_token(email_token or ""))
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update()  # one try per link, also for parallel requests
    rr = (await db.execute(stmt)).scalar_one_or_none()
    if rr is None or rr.status != R.STARTED or rr.expires_at <= utcnow():
        verify_password(password, _DECOY_HASH)  # same work as a real attempt
        raise _generic()
    user = (await db.execute(select(User).where(User.id == rr.user_id))).scalar_one()
    factors = {"email": True}
    try:
        await otp.check(PURPOSE, str(rr.id), sms_code)
        factors["sms"] = True
    except AppError:
        factors["sms"] = False
    nid = normalize_nid(nid_number)
    approved_idx = await _approved_nid_idx(db, user.id)
    factors["nid"] = bool(nid and approved_idx and blind_index(nid) == approved_idx)
    factors["password"] = verify_password(password, user.password_hash)
    factors["account_open"] = user.status not in (AccountStatus.BLOCKED,)
    rr.factors, rr.email_token_hash = factors, None  # one try: the link is spent either way
    if not all(factors.values()):
        rr.status = R.FAILED
        await audit(db, "recovery.factor_failed", None, "recovery", rr.id, request, **{k: v for k, v in factors.items()})
        await db.commit()
        raise _generic()
    rr.status = R.PENDING_ADMIN
    rr.expires_at = utcnow() + timedelta(days=7)
    await notify_admins(db, "recovery_pending", recovery_id=rr.id)
    await audit(db, "recovery.submitted", None, "recovery", rr.id, request)


# -------------------------------------------------------------------- admin
async def admin_get(db: AsyncSession, rid) -> RecoveryRequest:
    rr = (await db.execute(select(RecoveryRequest).where(RecoveryRequest.id == rid))).scalar_one_or_none()
    if rr is None:
        raise not_found("recovery_not_found")
    return rr


async def approve(db: AsyncSession, admin: User, rid, request: Request, bg: BackgroundTasks) -> RecoveryRequest:
    s = get_settings()
    rr = await admin_get(db, rid)
    if rr.user_id == admin.id:
        raise forbidden("cannot_review_own_recovery")
    if rr.status != R.PENDING_ADMIN:
        raise bad_request("recovery_not_pending")
    user = (await db.execute(select(User).where(User.id == rr.user_id))).scalar_one()
    complete_raw, cancel_raw = new_opaque_token(32), new_opaque_token(32)
    rr.status, rr.reviewed_by, rr.reviewed_at = R.APPROVED, admin.id, utcnow()
    rr.usable_after = utcnow() + timedelta(hours=s.recovery_cooloff_hours)
    rr.expires_at = rr.usable_after + timedelta(hours=s.recovery_window_hours)
    rr.complete_token_hash, rr.cancel_token_hash = hash_token(complete_raw), hash_token(cancel_raw)
    mail_user(
        bg, user, "recovery_approved", usable_after=rr.usable_after.strftime("%Y-%m-%d %H:%M"),
        complete=f"{s.frontend_base_url}/recover/complete?t={complete_raw}", cancel=f"{s.frontend_base_url}/recover/cancel?t={cancel_raw}",
        complete_token=complete_raw, cancel_token=cancel_raw,
    )
    bg.add_task(send_sms, user_phone(user), "recovery_approved", templates.sms("recovery_approved"), {})
    await audit(db, "admin.recovery_approve", admin, "recovery", rr.id, request)
    return rr


async def reject(db: AsyncSession, admin: User, rid, reason: str, request: Request, bg: BackgroundTasks) -> RecoveryRequest:
    rr = await admin_get(db, rid)
    if rr.user_id == admin.id:
        raise forbidden("cannot_review_own_recovery")
    if rr.status != R.PENDING_ADMIN:
        raise bad_request("recovery_not_pending")
    rr.status, rr.reviewed_by, rr.reviewed_at, rr.reject_reason = R.REJECTED, admin.id, utcnow(), reason
    user = (await db.execute(select(User).where(User.id == rr.user_id))).scalar_one()
    mail_user(bg, user, "recovery_rejected")
    await audit(db, "admin.recovery_reject", admin, "recovery", rr.id, request, reason=reason)
    return rr


# -------------------------------------------------------------------- owner
async def cancel(db: AsyncSession, token: str, request: Request, bg: BackgroundTasks) -> None:
    rr = (await db.execute(select(RecoveryRequest).where(RecoveryRequest.cancel_token_hash == hash_token(token or "")))).scalar_one_or_none()
    if rr is None or rr.status != R.APPROVED:
        raise bad_request("invalid_link")
    rr.status, rr.complete_token_hash, rr.cancel_token_hash = R.CANCELLED, None, None
    user = (await db.execute(select(User).where(User.id == rr.user_id))).scalar_one()
    user.totp_pending_secret_enc = None
    await revoke_all(db, user.id, "recovery_cancelled")
    mail_user(bg, user, "recovery_cancelled")
    await notify_admins(db, "recovery_cancelled", recovery_id=rr.id)
    await audit(db, "recovery.cancel", None, "recovery", rr.id, request)


async def complete(db: AsyncSession, token: str, password: str, request: Request) -> TotpSetupInfo:
    rr = (await db.execute(select(RecoveryRequest).where(RecoveryRequest.complete_token_hash == hash_token(token or "")))).scalar_one_or_none()
    if rr is None or rr.status != R.APPROVED or rr.expires_at <= utcnow():
        verify_password(password, _DECOY_HASH)
        raise bad_request("invalid_link")
    if rr.usable_after and rr.usable_after > utcnow():
        raise bad_request("recovery_not_yet", rr.usable_after.isoformat())
    user = (await db.execute(select(User).where(User.id == rr.user_id))).scalar_one()
    # the link alone must not allow unlimited password guessing from many addresses
    await check_limit("recovery_complete", rr.id.hex, 5, 3600, always=True)
    if not verify_password(password, user.password_hash) or user.status in (AccountStatus.BLOCKED, AccountStatus.SUSPENDED):
        await audit(db, "recovery.complete_failed", None, "recovery", rr.id, request)
        await db.commit()
        raise _generic()
    user.totp_pending_secret_enc = encrypt_str(new_totp_secret())
    await audit(db, "recovery.reenrol_started", None, "recovery", rr.id, request)
    return totp_setup_payload(user, user.totp_pending_secret_enc, purpose="totp_reenrol", rid=str(rr.id))


async def sweep_expired(db: AsyncSession) -> int:
    """For the scheduler: close unfinished recoveries whose time is up. Expired rows are already refused on use. Commits."""
    stmt = select(RecoveryRequest).where(RecoveryRequest.status.in_([R.STARTED, R.PENDING_ADMIN, R.APPROVED]), RecoveryRequest.expires_at <= utcnow())
    rows = (await db.execute(stmt)).scalars().all()
    for rr in rows:
        rr.status, rr.email_token_hash, rr.complete_token_hash, rr.cancel_token_hash = R.EXPIRED, None, None, None
        db.add(AuditLog(actor_id=None, action="recovery.expired", target_type="recovery", target_id=str(rr.id), meta={}))
    await db.commit()
    return len(rows)
