"""Email reclaim (decision 1) and the admin tools around verification methods.

While Gmail OTP is off, a sign-up is proven with the authenticator app only, so `email_verified_at` stays NULL and an
address can be held by someone who does not own it. Once Gmail OTP is on, the owner proves the mailbox with a code
(purpose EMAIL_CLAIM) and files a claim; an admin decides. Approval releases the address from the unverified account
(that account is CLOSED, audited) so the owner can sign up with it.

- Enumeration: start always answers the same 202 body. A code goes out only when an account holds the canonical
  address AND has not verified it. Unknown and verified addresses make the same limit calls (Subject with only the
  subject index) and send nothing. Every verify failure is the same 400 invalid_code.
- Subjects come from STORED data: subject = the holding account, subject_idx = its email_idx, the code goes to its
  stored address. Lookups use blind_index(normalize_email(typed)), so every spelling of one Gmail mailbox
  (dots, +tags, googlemail) is one subject, one cooldown and one open claim (Review Focus 3).
- A wrong claim code is NOT a strike on the holding account (the claimant is not its holder; striking would let anyone
  lock it). Guessing is bounded by the 5 tries per code, a per-IP rate limit on verify and CAPTCHA on start.
- Caller contract of EmailOtpMethod.verify: nothing writes this subject's email_otps rows before verify here.
- Account types: a claim is about the account of ONE type holding the address (the same address may be held once
  per type). The claim row names that account; "reclaimed" is per type too.
"""
from __future__ import annotations

import uuid

from fastapi import BackgroundTasks, Request
from sqlalchemy import delete, exists, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.deps import audit
from app.core.errors import AppError, bad_request, forbidden, not_found
from app.core.messaging import send_email
from app.core.net import client_ip, rate_key_ip
from app.core.security import blind_index, decrypt_str, encrypt_str, mask_email, normalize_email
from app.models import BackupCode, Contract, EmailClaim, EmailOtp, KycSubmission, Order, Posting, RecoveryRequest, User, UserVerificationMethod
from app.models.base import utcnow
from app.models.enums import (
    AccountStatus,
    AccountType,
    ContractStatus,
    EmailClaimStatus,
    KycStatus,
    LedgerAccountKind,
    PostStatus,
    RecoveryStatus,
)
from app.services import ledger, templates
from app.services import order_state as order_st
from app.services.accounts import lock_user, mail_user, notify_admins, require_totp, revoke_all, when
from app.services.notifications import notify
from app.services.verification import registry
from app.services.verification.base import Purpose, Subject

# a status the reset must not lift: the account stays blocked / closed, only its methods are cleared
_KEEP_STATUS = {AccountStatus.BLOCKED, AccountStatus.SUSPENDED, AccountStatus.CLOSED}


def _idx(typed: str) -> str:
    return blind_index(normalize_email(typed))


async def _holder(db: AsyncSession, idx: str, account_type: AccountType) -> User | None:
    """The account of that type holding this address, only while it has NOT verified it (otherwise nothing can be claimed)."""
    user = (await db.execute(select(User).where(User.account_type == account_type, User.email_idx == idx))).scalar_one_or_none()
    return user if user is not None and user.email_verified_at is None else None


# ---------------------------------------------------------------- claimant
async def start(db: AsyncSession, typed: str, account_type: str, request: Request, bg: BackgroundTasks) -> dict:
    method = registry.get("email_otp")
    idx = _idx(typed)
    target = await _holder(db, idx, AccountType(account_type))
    subject = Subject(user=target, subject_idx=target.email_idx, email=decrypt_str(target.email_enc)) if target else Subject(subject_idx=idx)
    return await method.begin(db, subject, Purpose.EMAIL_CLAIM, ip_key=rate_key_ip(request), bg=bg)


async def verify(db: AsyncSession, typed: str, code: str, account_type: str, request: Request) -> dict:
    method = registry.get("email_otp")
    idx = _idx(typed)
    target = await _holder(db, idx, AccountType(account_type))
    if target is None:
        raise bad_request("invalid_code")
    subject = Subject(user=target, subject_idx=target.email_idx, email=decrypt_str(target.email_enc))
    try:
        ok = await method.verify(db, subject, Purpose.EMAIL_CLAIM, code)
    except AppError as e:  # otp_expired / otp_attempts_exceeded: the same generic answer
        raise bad_request("invalid_code") from e
    if not ok:  # no register_failure: the claimant is not the account holder
        raise bad_request("invalid_code")
    open_claim = (
        await db.execute(
            select(EmailClaim.id).where(EmailClaim.target_user_id == target.id, EmailClaim.status == EmailClaimStatus.PENDING_ADMIN)
        )
    ).first()
    if open_claim is None:  # one open claim per address and account; a second proof just confirms it
        claim = EmailClaim(
            id=uuid.uuid4(), email_idx=idx, email_enc=encrypt_str(typed.strip().lower()), target_user_id=target.id,
            status=EmailClaimStatus.PENDING_ADMIN, ip=client_ip(request)[:64],
        )
        db.add(claim)
        await db.flush()
        await notify_admins(db, "email_claim_pending", claim_id=claim.id)
        # the holder may be the real owner who never proved the address: tell them in the app (never by email, the
        # mailbox is the contested channel) so they can verify it in Security settings, which blocks approval
        await notify(db, target.id, "email_claim_filed")
        await audit(db, "auth.email_claim_submitted", None, "email_claim", claim.id, request, target=target.id)
    return {"status": "pending_admin"}


# ------------------------------------------------------- sign-up guard
async def address_reclaimed(db: AsyncSession, email_idx: str, account_type: AccountType) -> bool:
    """An admin released this address (from an account of this type) to the person who proved the mailbox. While Gmail
    OTP is on, a sign-up of that type with it must prove the mailbox again (email OTP only), or the squatter could take
    it straight back with an authenticator."""
    if not registry.get("email_otp", require_enabled=False).is_enabled():
        return False
    q = exists().where(
        EmailClaim.email_idx == email_idx, EmailClaim.status == EmailClaimStatus.APPROVED,
        EmailClaim.target_user_id == User.id, User.account_type == account_type,
    )
    return bool((await db.execute(select(q))).scalar())


# ------------------------------------------------------------------- admin
# money the account is owed or holds; any non-zero balance means closing it would strand money
_OWN_ACCOUNTS = (LedgerAccountKind.BUYER_FUNDS, LedgerAccountKind.REFUNDS, LedgerAccountKind.SELLER_PAYABLE, LedgerAccountKind.COURIER_PAYABLE)
_OPEN_CONTRACT = (ContractStatus.ACTIVE, ContractStatus.DISPUTED)
_OPEN_POSTING = (PostStatus.OPEN, PostStatus.IN_PROGRESS)


async def has_open_business(db: AsyncSession, user_id: uuid.UUID) -> bool:
    """Open orders in any role, open contracts / postings, or a non-zero balance of the account's own ledger accounts.
    Such an account is not closed by a claim: an admin settles that first."""
    open_order = exists().where(
        or_(Order.buyer_id == user_id, Order.seller_id == user_id, Order.courier_id == user_id), Order.status.notin_(list(order_st.TERMINAL))
    )
    open_contract = exists().where(or_(Contract.client_id == user_id, Contract.freelancer_id == user_id), Contract.status.in_(_OPEN_CONTRACT))
    open_posting = exists().where(Posting.poster_id == user_id, Posting.status.in_(_OPEN_POSTING))
    for q in (open_order, open_contract, open_posting):
        if (await db.execute(select(q))).scalar():
            return True
    for kind in _OWN_ACCOUNTS:
        if await ledger.balance(db, kind, user_id) != 0:
            return True
    return False


async def _claim(db: AsyncSession, claim_id: uuid.UUID, admin: User) -> EmailClaim:
    stmt = select(EmailClaim).where(EmailClaim.id == claim_id)
    if ledger.is_postgres(db):  # approve and reject of one claim cannot both commit: the status is re-read under the lock
        stmt = stmt.with_for_update()
    claim = (await db.execute(stmt.execution_options(populate_existing=True))).scalar_one_or_none()
    if claim is None:
        raise not_found("email_claim_not_found")
    if claim.target_user_id == admin.id:
        raise forbidden("cannot_review_own_claim")
    if claim.status != EmailClaimStatus.PENDING_ADMIN:
        raise bad_request("email_claim_not_pending")
    return claim


def _mail_claimant(bg: BackgroundTasks, claim: EmailClaim, template: str, **ctx: object) -> None:
    # the claimant has no account (yet): Bangla, the default language
    subject, body = templates.email(template, "bn", **ctx)
    bg.add_task(send_email, decrypt_str(claim.email_enc), template, subject, body, {k: str(v) for k, v in ctx.items()})


async def list_claims(db: AsyncSession, status: EmailClaimStatus) -> list[dict]:
    rows = (await db.execute(select(EmailClaim).where(EmailClaim.status == status).order_by(EmailClaim.created_at).limit(200))).scalars().all()
    out = []
    for c in rows:
        t = (await db.execute(select(User).where(User.id == c.target_user_id))).scalar_one()
        out.append({
            "id": str(c.id), "email": mask_email(decrypt_str(c.email_enc)), "status": c.status.value, "ip": c.ip,
            "created_at": c.created_at, "reviewed_at": c.reviewed_at, "reject_reason": c.reject_reason,
            "target_user_id": str(t.id), "target_full_name": t.full_name, "target_status": t.status.value,
            "target_created_at": t.created_at, "target_last_login_at": t.last_login_at, "target_verified_via": t.verified_via,
            "has_open_business": await has_open_business(db, t.id),
        })
    return out


async def approve(db: AsyncSession, admin: User, claim_id: uuid.UUID, totp_code: str, request: Request, bg: BackgroundTasks) -> EmailClaim:
    claim = await _claim(db, claim_id, admin)
    await require_totp(db, admin, totp_code, request, "admin.step_up_failed")  # closes an account: admin step-up
    target = await lock_user(db, claim.target_user_id)
    if target.email_verified_at is not None:  # the holder proved the address after all
        raise bad_request("email_already_verified")
    if target.email_idx != claim.email_idx:  # the address left this account in the meantime
        raise bad_request("email_claim_not_pending")
    if await has_open_business(db, target.id):
        raise bad_request("claim_target_has_open_business")
    now = utcnow()
    # free the address for a fresh sign-up; the account keeps a unique, undeliverable placeholder
    target.email_idx = blind_index(f"released:{claim.id}")
    target.email_enc = encrypt_str(f"released-{claim.id}@invalid")
    if target.status not in (AccountStatus.BLOCKED, AccountStatus.SUSPENDED):  # closing must not turn a block into "reopenable"
        target.status, target.blocked_reason = AccountStatus.CLOSED, "email_claimed"
    await db.execute(
        update(EmailOtp).where(EmailOtp.user_id == target.id, EmailOtp.consumed_at.is_(None)).values(consumed_at=now).execution_options(synchronize_session=False)
    )
    await revoke_all(db, target.id, "email_claimed")
    claim.status, claim.reviewed_by, claim.reviewed_at = EmailClaimStatus.APPROVED, admin.id, now
    await notify(db, target.id, "email_claimed")
    _mail_claimant(bg, claim, "email_claim_approved", login=f"{get_settings().frontend_base_url}/register")
    await audit(db, "admin.email_claim_approve", admin, "email_claim", claim.id, request, target=target.id)
    return claim


async def reject(db: AsyncSession, admin: User, claim_id: uuid.UUID, reason: str, request: Request, bg: BackgroundTasks) -> EmailClaim:
    claim = await _claim(db, claim_id, admin)
    claim.status, claim.reviewed_by, claim.reviewed_at, claim.reject_reason = EmailClaimStatus.REJECTED, admin.id, utcnow(), reason
    _mail_claimant(bg, claim, "email_claim_rejected")  # the admin's free-text reason is not mailed out
    await audit(db, "admin.email_claim_reject", admin, "email_claim", claim.id, request, reason=reason)
    return claim


# ------------------------------------------------- admin: a user's methods
async def _user(db: AsyncSession, user_id: uuid.UUID) -> User:
    user = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if user is None:
        raise not_found("user_not_found")
    return user


async def admin_view(db: AsyncSession, user_id: uuid.UUID) -> dict:
    """Which methods the account has and when they were used. Never a secret, a hash, a code or the address."""
    user = await _user(db, user_id)
    rows = {r.method: r for r in (await db.execute(select(UserVerificationMethod).where(UserVerificationMethod.user_id == user.id))).scalars()}
    methods = [
        {"key": r.method, "enrolled_at": r.enrolled_at, "last_used_at": r.last_used_at, "disabled_at": r.disabled_at} for r in rows.values()
    ]
    if "totp" not in rows and user.totp_secret_enc and user.totp_confirmed_at:  # an authenticator from before the registry
        methods.append({"key": "totp", "enrolled_at": user.totp_confirmed_at, "last_used_at": None, "disabled_at": None})
    return {"verified_via": user.verified_via, "email_verified_at": user.email_verified_at, "methods": sorted(methods, key=lambda m: m["key"])}


async def admin_reset(db: AsyncSession, admin: User, user_id: uuid.UUID, reason: str, totp_code: str, request: Request, bg: BackgroundTasks) -> User:
    """The user lost every method: an admin who checked them clears all of them (delivery / shop: only with an approved
    NID; a `user` account has none, the admin checks it another way). At the next login the user sets up a method
    again (signin.py's zero-method branch) and status_after_verify makes them ACTIVE."""
    user = await _user(db, user_id)
    if user.id == admin.id:
        raise forbidden("cannot_reset_self")
    if user.is_admin:  # an admin's authenticator is never handed over on a password alone
        raise forbidden("cannot_reset_admin")
    approved = (await db.execute(select(exists().where(KycSubmission.user_id == user.id, KycSubmission.status == KycStatus.APPROVED)))).scalar()
    if user.needs_nid and not approved:
        raise bad_request("nid_not_approved")
    await require_totp(db, admin, totp_code, request, "admin.step_up_failed")
    user = await lock_user(db, user.id)
    now = utcnow()
    rows = {r.method: r for r in (await db.execute(select(UserVerificationMethod).where(UserVerificationMethod.user_id == user.id))).scalars()}
    if "totp" not in rows and user.totp_secret_enc and user.totp_confirmed_at:  # pre-registry authenticator: record it
        rows["totp"] = UserVerificationMethod(user_id=user.id, method="totp", enrolled_at=user.totp_confirmed_at)
        db.add(rows["totp"])
    for r in rows.values():
        if r.disabled_at is None:
            r.disabled_at = now
    user.totp_secret_enc = user.totp_confirmed_at = user.totp_last_step = user.totp_pending_secret_enc = None
    await db.execute(delete(BackupCode).where(BackupCode.user_id == user.id))
    await db.execute(
        update(EmailOtp).where(EmailOtp.user_id == user.id, EmailOtp.consumed_at.is_(None)).values(consumed_at=now).execution_options(synchronize_session=False)
    )
    user.failed_logins, user.locked_until = 0, None
    # an open recovery must not re-enrol behind the reset's back: the user starts over from the next login
    open_rr = (
        await db.execute(select(RecoveryRequest).where(
            RecoveryRequest.user_id == user.id, RecoveryRequest.status.in_((RecoveryStatus.STARTED, RecoveryStatus.PENDING_ADMIN, RecoveryStatus.APPROVED)),
        ))
    ).scalars().all()
    for rr in open_rr:
        rr.status = RecoveryStatus.CANCELLED
        rr.email_token_hash = rr.complete_token_hash = rr.cancel_token_hash = rr.requester_token_hash = None
        await audit(db, "recovery.cancelled_by_reset", admin, "recovery", rr.id, request)
    if user.status not in _KEEP_STATUS:
        user.status = AccountStatus.PENDING_VERIFY
    await revoke_all(db, user.id, "verification_reset")
    mail_user(bg, user, "methods_reset", when=when())
    await audit(db, "admin.verification_reset", admin, "user", user.id, request, reason=reason)
    await db.flush()
    return user
