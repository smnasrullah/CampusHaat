"""Account recovery when the authenticator is lost and no backup code is left.

start    : identifier + account type -> ALWAYS a 202 of the same shape. A real request is made only if the account of
           that type exists, is not blocked, is not over the failure limit and has no open request, and (delivery / shop
           accounts) has an admin-APPROVED NID. `user` accounts have no NID: password (+ email) and the admin decide.
           Gmail OTP ON : `{"status": "sent"}`; the link goes to the STORED address.
           Gmail OTP OFF: `{"status": "sent", "recovery_token": ...}` for EVERY input. A refused or unknown account
           gets a decoy token of the same length that is never stored, so it fails at verify like a wrong factor.
verify   : token + NID number (delivery / shop only) + password, all in one go, ONE try per request. Factors: nid
           (delivery / shop), password, account_open (+ email when the token came by mail). Any wrong factor gives the same `recovery_failed`; the request is then
           dead and counts towards the 7-day failure limit.
admin    : approve / reject (never their own request). Approval starts a cool-off; the owner gets an in-app notice
           (cancel button: POST /me/recovery/{id}/cancel), and with an emailed start also an email with complete + cancel links.
           Gmail OTP off: the owner's stored address still gets a warning (no token) at submit and at approval.
complete : after the cool-off, token + password -> new authenticator secret (pending until proven with a code).
           The token is the mailed completion link (emailed start) or the requester's recovery token (Gmail OTP off).
Every step is audited, without PII or tokens. No SMS.
"""
from __future__ import annotations

from datetime import timedelta

from fastapi import BackgroundTasks, Request
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.deps import audit
from app.core.errors import AppError, bad_request, forbidden, not_found
from app.core.net import client_ip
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
from app.models.enums import AccountStatus, AccountType, KycStatus, RecoveryStatus as R
from app.schemas.api import TotpSetupInfo
from app.services import notifications
from app.services.accounts import find_user, mail_user, notify_admins, revoke_all, totp_setup_payload

_DECOY_HASH = hash_password("decoy-password-for-timing-1A")  # unknown links cost the same argon2 work
_OPEN = (R.STARTED, R.PENDING_ADMIN, R.APPROVED)


def _generic() -> AppError:
    return bad_request("recovery_failed", "Recovery could not be verified.")


async def _approved_nid_idx(db: AsyncSession, user_id) -> str | None:
    return (
        await db.execute(select(KycSubmission.nid_idx).where(KycSubmission.user_id == user_id, KycSubmission.status == KycStatus.APPROVED).limit(1))
    ).scalar_one_or_none()


async def start(db: AsyncSession, identifier: str, account_type: str, request: Request, bg: BackgroundTasks) -> dict:
    """The response body: the same shape for every input in the current mode (see the module docstring)."""
    by_email = get_settings().email_otp_enabled
    raw = new_opaque_token(32)  # a decoy unless _open_request stores it
    user = await _open_request(db, identifier, AccountType(account_type), raw, by_email, request, bg)
    if by_email:
        if user is not None:
            mail_user(bg, user, "recovery_verify", link=f"{get_settings().frontend_base_url}/recover/verify?t={raw}", token=raw)
        return {"status": "sent"}
    return {"status": "sent", "recovery_token": raw}


async def _open_request(
    db: AsyncSession, identifier: str, account_type: AccountType, raw: str, by_email: bool, request: Request, bg: BackgroundTasks
) -> User | None:
    """Store a new request carrying hash(`raw`) and return its user, or None when nothing may be started."""
    s, now = get_settings(), utcnow()
    if account_type == AccountType.ADMIN:  # an admin's methods are reset by another admin
        return None
    user = await find_user(db, identifier, account_type)
    if user is None or user.status == AccountStatus.BLOCKED:
        return None
    failures = (
        await db.execute(select(func.count()).select_from(RecoveryRequest).where(RecoveryRequest.user_id == user.id, RecoveryRequest.status == R.FAILED, RecoveryRequest.created_at >= now - timedelta(days=7)))
    ).scalar_one()
    if failures >= s.recovery_max_failures:
        await audit(db, "recovery.refused_too_many_failures", None, "user", user.id, request)
        return None
    if user.needs_nid and await _approved_nid_idx(db, user.id) is None:
        await audit(db, "recovery.unavailable_no_nid", None, "user", user.id, request)
        mail_user(bg, user, "recovery_unavailable")
        return None
    open_rows = (await db.execute(select(RecoveryRequest).where(RecoveryRequest.user_id == user.id, RecoveryRequest.status.in_(_OPEN)))).scalars().all()
    for rr in open_rows:
        if rr.status == R.STARTED or rr.expires_at <= now:
            rr.status, rr.email_token_hash, rr.requester_token_hash = R.EXPIRED, None, None  # a new start replaces an unfinished one
        else:
            await audit(db, "recovery.start_ignored_open_request", None, "recovery", rr.id, request)
            return None  # one at a time: waiting for admin / cool-off

    h = hash_token(raw)
    rr = RecoveryRequest(
        user_id=user.id, email_token_hash=h, requester_token_hash=None if by_email else h,  # one lookup at verify either way
        ip=client_ip(request), user_agent=request.headers.get("user-agent", "")[:255], created_at=now, expires_at=now + timedelta(hours=1),
    )
    db.add(rr)
    await db.flush()
    await audit(db, "recovery.start", None, "recovery", rr.id, request, by_email=by_email)
    return user


async def verify(db: AsyncSession, token: str, nid_number: str | None, password: str, request: Request, bg: BackgroundTasks) -> None:
    stmt = select(RecoveryRequest).where(RecoveryRequest.email_token_hash == hash_token(token or ""))
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update()  # one try per token, also for parallel requests
    rr = (await db.execute(stmt)).scalar_one_or_none()
    if rr is None or rr.status != R.STARTED or rr.expires_at <= utcnow():
        verify_password(password, _DECOY_HASH)  # same work as a real attempt (a decoy token lands here)
        raise _generic()
    user = (await db.execute(select(User).where(User.id == rr.user_id))).scalar_one()
    factors: dict[str, bool] = {} if rr.requester_token_hash else {"email": True}  # a token from the response proves no inbox
    if user.needs_nid:  # a `user` account has no NID: password (+ email) and the admin review carry the decision
        nid = normalize_nid(nid_number or "")
        approved_idx = await _approved_nid_idx(db, user.id)
        factors["nid"] = bool(nid and approved_idx and blind_index(nid) == approved_idx)
    factors["password"] = verify_password(password, user.password_hash)
    factors["account_open"] = user.status not in (AccountStatus.BLOCKED,)
    # one try: the token is spent for verify either way. requester_token_hash stays: with email off it completes the request.
    rr.factors, rr.email_token_hash = factors, None
    if not all(factors.values()):
        rr.status, rr.requester_token_hash = R.FAILED, None
        await audit(db, "recovery.factor_failed", None, "recovery", rr.id, request, **{k: v for k, v in factors.items()})
        await db.commit()
        raise _generic()
    rr.status = R.PENDING_ADMIN
    rr.expires_at = utcnow() + timedelta(days=7)
    await notify_admins(db, "recovery_pending", recovery_id=rr.id)
    if rr.requester_token_hash:  # no start mail went out: warn the owner's inbox now (no token, only the sign-in page)
        mail_user(bg, user, "recovery_submitted_notice", login=f"{get_settings().frontend_base_url}/login")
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
    rr.status, rr.reviewed_by, rr.reviewed_at = R.APPROVED, admin.id, utcnow()
    rr.usable_after = utcnow() + timedelta(hours=s.recovery_cooloff_hours)
    rr.expires_at = rr.usable_after + timedelta(hours=s.recovery_window_hours)
    usable_after = rr.usable_after.strftime("%Y-%m-%d %H:%M")
    # in the app, whatever the mode: a signed-in owner who did not ask for this cancels it there
    await notifications.notify(db, user.id, "recovery_approved", recovery_id=rr.id, usable_after=usable_after)
    if rr.requester_token_hash is None:  # started by email link: the completion and cancel links go to that inbox
        complete_raw, cancel_raw = new_opaque_token(32), new_opaque_token(32)
        rr.complete_token_hash, rr.cancel_token_hash = hash_token(complete_raw), hash_token(cancel_raw)
        mail_user(
            bg, user, "recovery_approved", usable_after=usable_after,
            complete=f"{s.frontend_base_url}/recover/complete?t={complete_raw}", cancel=f"{s.frontend_base_url}/recover/cancel?t={cancel_raw}",
            complete_token=complete_raw, cancel_token=cancel_raw,
        )
    else:  # token handed to the requester: the owner's inbox gets a warning with no token, only the sign-in page
        mail_user(bg, user, "recovery_approved_notice", usable_after=usable_after, login=f"{s.frontend_base_url}/login")
    await audit(db, "admin.recovery_approve", admin, "recovery", rr.id, request)
    return rr


async def reject(db: AsyncSession, admin: User, rid, reason: str, request: Request, bg: BackgroundTasks) -> RecoveryRequest:
    rr = await admin_get(db, rid)
    if rr.user_id == admin.id:
        raise forbidden("cannot_review_own_recovery")
    if rr.status != R.PENDING_ADMIN:
        raise bad_request("recovery_not_pending")
    rr.status, rr.reviewed_by, rr.reviewed_at, rr.reject_reason = R.REJECTED, admin.id, utcnow(), reason
    rr.requester_token_hash = None
    user = (await db.execute(select(User).where(User.id == rr.user_id))).scalar_one()
    mail_user(bg, user, "recovery_rejected")
    await audit(db, "admin.recovery_reject", admin, "recovery", rr.id, request, reason=reason)
    return rr


# -------------------------------------------------------------------- owner
async def cancel(db: AsyncSession, token: str, request: Request, bg: BackgroundTasks) -> None:
    """With the emailed cancel link: every device is logged out."""
    rr = (await db.execute(select(RecoveryRequest).where(RecoveryRequest.cancel_token_hash == hash_token(token or "")))).scalar_one_or_none()
    if rr is None or rr.status != R.APPROVED:
        raise bad_request("invalid_link")
    user = (await db.execute(select(User).where(User.id == rr.user_id))).scalar_one()
    await _cancel(db, rr, user, None, request, bg)


async def cancel_signed_in(db: AsyncSession, user: User, rid, request: Request, bg: BackgroundTasks) -> None:
    """The signed-in owner cancels their own APPROVED request. Someone else's id, a missing id or another status is the
    same 404. Every OTHER device is logged out; the session that cancelled stays."""
    stmt = select(RecoveryRequest).where(RecoveryRequest.id == rid, RecoveryRequest.user_id == user.id, RecoveryRequest.status == R.APPROVED)
    rr = (await db.execute(stmt)).scalar_one_or_none()
    if rr is None:
        raise not_found("recovery_not_found")
    await _cancel(db, rr, user, user, request, bg, keep=getattr(request.state, "session_id", None))


async def _cancel(db: AsyncSession, rr: RecoveryRequest, user: User, actor: User | None, request: Request, bg: BackgroundTasks, keep=None) -> None:
    rr.status, rr.complete_token_hash, rr.cancel_token_hash, rr.requester_token_hash = R.CANCELLED, None, None, None
    user.totp_pending_secret_enc = None
    await revoke_all(db, user.id, "recovery_cancelled", keep=keep)
    mail_user(bg, user, "recovery_cancelled")
    await notify_admins(db, "recovery_cancelled", recovery_id=rr.id)
    await audit(db, "recovery.cancel", actor, "recovery", rr.id, request, via="in_app" if actor else "email_link")


async def complete(db: AsyncSession, token: str, password: str, request: Request) -> TotpSetupInfo:
    h = hash_token(token or "")
    # the mailed completion link (emailed start) or the requester's recovery token (Gmail OTP off)
    stmt = select(RecoveryRequest).where(or_(RecoveryRequest.complete_token_hash == h, RecoveryRequest.requester_token_hash == h))
    rr = (await db.execute(stmt)).scalar_one_or_none()
    if rr is None or rr.status != R.APPROVED or rr.expires_at <= utcnow():
        verify_password(password, _DECOY_HASH)
        raise bad_request("invalid_link")
    if rr.usable_after and rr.usable_after > utcnow():
        raise bad_request("recovery_not_yet", rr.usable_after.isoformat())
    user = (await db.execute(select(User).where(User.id == rr.user_id))).scalar_one()
    # the token alone must not allow unlimited password guessing from many addresses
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
        rr.requester_token_hash = None
        db.add(AuditLog(actor_id=None, action="recovery.expired", target_type="recovery", target_id=str(rr.id), meta={}))
    await db.commit()
    return len(rows)
