"""Admin console API. Every mutating action is audit-logged."""
import json
import uuid
from datetime import datetime, timedelta
from decimal import Decimal
from typing import Annotated, Literal

from urllib.parse import quote

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Query, Request, Response, UploadFile
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse, StreamingResponse
from sqlalchemy import Select, func, or_, select

from app.core import csvsafe
from app.core.config import get_settings
from app.core.deps import DB, AdminExportUser, AdminPiiUser, AdminUser, IdempotencyKey, audit
from app.core.errors import bad_request, forbidden, not_found
from app.core.storage import get_kyc_storage, kyc_content_type
from app.core.security import (
    blind_index,
    decrypt_str,
    encrypt_str,
    hash_password,
    new_totp_secret,
    normalize_bd_phone,
    normalize_email,
)
from app.models import (
    Area,
    AuditLog,
    Contract,
    DeliveryProfile,
    DeliveryRule,
    EmailClaim,
    Institution,
    KycSubmission,
    Message,
    Order,
    Payment,
    Payout,
    RecoveryRequest,
    Refund,
    Report,
    Shop,
    User,
)
from app.models.base import utcnow
from app.models.enums import (
    AccountStatus,
    ContractStatus,
    EmailClaimStatus,
    KycStatus,
    OrderStatus as S,
    PaymentStatus,
    RecoveryStatus,
    RefundStatus,
    ReportStatus,
    AccountType,
    ApprovalStatus,
    SupportReportCategory,
    SupportReportStatus,
)
from app.schemas.api import (
    CLIENT_MSG_ID,
    AdminCodeIn,
    AdminName,
    SupportBulkResolveIn,
    SupportNoteIn,
    SupportNoteOut,
    SupportBulkResolveOut,
    BlockIn,
    ContractResolveIn,
    ContractSummaryOut,
    AdminVerificationOut,
    ContractWorkspaceOut,
    CreateAdminIn,
    DeliveryRuleIn,
    EmailClaimAdminOut,
    EmailClaimApproveIn,
    InstitutionIn,
    InstitutionOut,
    MessageIn,
    MessageOut,
    OrderOut,
    AdminOrderDetailOut,
    AdminPaymentOut,
    AdminPayoutOut,
    DisputeCompleteIn,
    PaymentOut,
    RejectedTrxOut,
    PayoutDueOut,
    PayoutFailIn,
    PayoutOut,
    PayoutRecordIn,
    RecoveryAdminOut,
    RefundIn,
    RefundOut,
    RefundPayIn,
    RejectIn,
    ReportedMessageOut,
    ReportOut,
    ListingRemoveIn,
    ReportResolveIn,
    RevisionOut,
    SupportConversationOut,
    SupportReportCounts,
    SupportReportPatch,
    SupportReportRow,
    VerificationResetIn,
)
from app.api.routers.contracts import download
from app.services import courier as courier_service
from app.services import chat, chat_keys, support_notes, support_reports
from app.services import contracts as contracts_svc
from app.services import gateway_payments as gateway
from app.services import idempotency as idem
from app.services import ledger
from app.services import listings as listings_svc
from app.services import order_service as svc
from app.services import order_state as st
from app.services import payments
from app.services import payouts as payouts_svc
from app.services import reconciliation as recon
from app.services import refunds as refunds_svc
from app.services import recovery as recovery_svc
from app.services.accounts import require_totp, revoke_all, short_device, step_up_if_admin_target
from app.services.common import notify, user_email, user_phone
from app.services.verification import claims as claims_svc

router = APIRouter(prefix="/admin", tags=["admin"])


def _user_row(u: User) -> dict:
    return {
        "id": str(u.id),
        "full_name": u.full_name,
        "email": user_email(u),
        "phone": user_phone(u),
        "status": u.status.value,
        "account_type": u.account_type.value,
        "created_at": u.created_at,
        "last_login_at": u.last_login_at,
    }


# ---------------------------------------------------------------- dashboard
@router.get("/stats")
async def stats(db: DB, admin: AdminUser):
    async def n(model, *where):
        return (await db.execute(select(func.count()).select_from(model).where(*where))).scalar_one()

    return {
        "users": await n(User),
        "kyc_pending": await n(KycSubmission, KycSubmission.status == KycStatus.SUBMITTED),
        "applications_pending": await n(DeliveryProfile, DeliveryProfile.approval_status == ApprovalStatus.PENDING)
        + await n(Shop, Shop.approval_status == ApprovalStatus.PENDING),
        "orders_total": await n(Order),
        "orders_active": await n(Order, Order.status.notin_(list(st.TERMINAL))),
        "payments_to_verify": await n(Payment, Payment.status == PaymentStatus.SUBMITTED),
        "payouts_pending": len(await payouts_svc.due(db)),
        "refunds_pending": await n(Refund, Refund.status.in_([RefundStatus.PENDING_APPROVAL, RefundStatus.APPROVED])),
        "reports_open": await n(Report, Report.status == ReportStatus.OPEN),
        "contract_disputes": await n(Contract, Contract.status == ContractStatus.DISPUTED),
        "recovery_pending": await n(RecoveryRequest, RecoveryRequest.status == RecoveryStatus.PENDING_ADMIN),
        "email_claims_pending": await n(EmailClaim, EmailClaim.status == EmailClaimStatus.PENDING_ADMIN),
    }


# --------------------------------------------------------------------- users
@router.get("/users")
async def list_users(
    db: DB, admin: AdminUser, request: Request, status: AccountStatus | None = None, account_type: AccountType | None = None,
    q: str | None = Query(default=None, max_length=120), limit: int = Query(50, le=200), offset: int = 0,
):
    """Every account of every type. A person with a user AND a delivery account shows up twice (one row per account)."""
    stmt = select(User).order_by(User.created_at.desc()).limit(limit).offset(offset)
    if status:
        stmt = stmt.where(User.status == status)
    if account_type:
        stmt = stmt.where(User.account_type == account_type)
    if q:
        # exact email/phone lookups use the blind index; name uses ILIKE
        conds = [User.full_name.ilike(f"%{q}%")]
        if "@" in q:
            conds.append(User.email_idx == blind_index(normalize_email(q)))
        elif (ph := normalize_bd_phone(q)):
            conds.append(User.phone_idx == blind_index(ph))
        stmt = stmt.where(or_(*conds))
    rows = [_user_row(u) for u in (await db.execute(stmt)).scalars().all()]
    # emails and phones were shown: audited, but never the search term itself (it can be a phone number)
    await audit(db, "admin.users_viewed", admin, "user", None, request, count=len(rows), searched=bool(q), offset=offset)
    return rows


@router.post("/users/{user_id}/block")
async def block_user(user_id: uuid.UUID, body: BlockIn, db: DB, admin: AdminUser, request: Request):
    u = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if u is None:
        raise not_found("user_not_found")
    if u.id == admin.id:
        raise bad_request("cannot_block_self")
    await step_up_if_admin_target(db, admin, u, body.totp_code, request)
    u.status = AccountStatus.BLOCKED if body.status == "blocked" else AccountStatus.SUSPENDED
    u.blocked_reason = body.reason
    await revoke_all(db, u.id, "admin_block")
    await audit(db, "admin.user_block", admin, "user", u.id, request, reason=body.reason)
    return {"status": u.status.value}


@router.post("/users/{user_id}/unblock")
async def unblock_user(user_id: uuid.UUID, db: DB, admin: AdminUser, request: Request, body: AdminCodeIn | None = None):
    u = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if u is None:
        raise not_found("user_not_found")
    await step_up_if_admin_target(db, admin, u, body and body.totp_code, request)
    # a user / admin account goes back to ACTIVE; a delivery / shop account only if an approved NID exists, else it
    # waits for its NID again
    approved = (await db.execute(select(KycSubmission.id).where(KycSubmission.user_id == u.id, KycSubmission.status == KycStatus.APPROVED))).first()
    u.status = AccountStatus.ACTIVE if approved or not u.needs_nid else AccountStatus.PENDING_KYC
    u.blocked_reason = None
    await audit(db, "admin.user_unblock", admin, "user", u.id, request)
    return {"status": u.status.value}


@router.post("/admins", status_code=201)
async def create_admin(body: CreateAdminIn, db: DB, admin: AdminUser, request: Request):
    """Create another admin. The creator must re-authenticate with their own authenticator code.
    The new admin gets a one-time random password (returned once) and must change it + enrol 2FA at first login."""
    admin = await require_totp(db, admin, body.totp_code, request, "admin.step_up_failed")
    phone = normalize_bd_phone(body.phone)
    if phone is None:
        raise bad_request("invalid_phone")
    email_idx, phone_idx = blind_index(normalize_email(body.email)), blind_index(phone)
    taken = select(User.id).where(User.account_type == AccountType.ADMIN, or_(User.email_idx == email_idx, User.phone_idx == phone_idx))
    if (await db.execute(taken)).first():  # one admin account per email / phone; the person's other accounts are separate
        raise bad_request("account_exists")
    import secrets

    temp_pw = "Aa1-" + secrets.token_urlsafe(12)
    new = User(
        account_type=AccountType.ADMIN,
        email_enc=encrypt_str(body.email.strip().lower()),
        email_idx=email_idx,
        phone_enc=encrypt_str(phone),
        phone_idx=phone_idx,
        password_hash=hash_password(temp_pw),
        full_name=body.full_name.strip(),
        status=AccountStatus.ACTIVE,
        must_change_password=True,
        totp_secret_enc=encrypt_str(new_totp_secret()),
        # the creating admin vouches for the new admin's email and phone (no OTP flow for staff accounts); audited below
        email_verified_at=utcnow(),
        phone_verified_at=utcnow(),
    )
    db.add(new)
    await db.flush()
    await audit(db, "admin.create_admin", admin, "user", new.id, request)
    await audit(db, "auth.identifiers_vouched", admin, "user", new.id, request, by="admin")
    return {"id": str(new.id), "temporary_password": temp_pw, "note": "Shown once. User must change it and set up 2FA at first login."}


# ----------------------------------------------------------------------- KYC
@router.get("/kyc")
async def kyc_queue(
    db: DB, admin: AdminUser, request: Request, view: Literal["pending", "decided"] = "pending", account_type: Literal["delivery", "shop"] | None = None,
):
    """pending: oldest first (all of them). decided: approved or rejected, newest decision first (the last 200). One query."""
    stmt = select(KycSubmission, User.full_name).join(User, User.id == KycSubmission.user_id).where(
        KycSubmission.account_type.in_([AccountType.DELIVERY, AccountType.SHOP])
    )
    if account_type:
        stmt = stmt.where(KycSubmission.account_type == AccountType(account_type))
    if view == "pending":
        stmt = stmt.where(KycSubmission.status == KycStatus.SUBMITTED).order_by(KycSubmission.created_at)
    else:
        stmt = stmt.where(KycSubmission.status.in_([KycStatus.APPROVED, KycStatus.REJECTED])).order_by(KycSubmission.reviewed_at.desc()).limit(200)
    out = [
        {
            "id": str(k.id), "user_id": str(k.user_id), "account_type": k.account_type.value, "full_name": full_name,
            "name_on_nid": k.name_on_nid, "status": k.status.value, "submitted_at": k.created_at, "reviewed_at": k.reviewed_at,
        }
        for k, full_name in (await db.execute(stmt)).all()
    ]
    await audit(db, "admin.kyc_queue_viewed", admin, "kyc", None, request, count=len(out), view=view)
    return out


def _same_name(a: str, b: str) -> bool:
    return " ".join(a.casefold().split()) == " ".join(b.casefold().split())


async def _typed_account(db, u: User) -> dict | None:
    """What the account typed when it signed up, to read beside the NID (admin-only: a courier's address). None when
    an old account has no profile / shop row: the NID must still open."""
    def area(a: Area | None) -> dict | None:
        return {"id": str(a.id), "name_en": a.name_en, "name_bn": a.name_bn} if a else None
    if u.account_type == AccountType.DELIVERY:
        row = (await db.execute(
            select(DeliveryProfile, Area).outerjoin(Area, Area.id == DeliveryProfile.base_area_id).where(DeliveryProfile.user_id == u.id)
        )).one_or_none()
        if row is None:
            return None
        dp, base = row
        return {"vehicle": dp.vehicle.value, "address": dp.address, "base_area": area(base)}
    row = (await db.execute(select(Shop, Area).outerjoin(Area, Area.id == Shop.area_id).where(Shop.owner_id == u.id))).one_or_none()
    if row is None:
        return None
    shop, where = row
    return {"shop_name": shop.name, "address": shop.address, "area": area(where)}


async def _nid_warnings(db, k: KycSubmission) -> list[dict]:
    """The same NID on another account type (any state), or rejected before (any type, this person included).
    Says where and how it stands, never the other submission's NID data or photos. One query."""
    rows = (await db.execute(
        select(KycSubmission, User.status).join(User, User.id == KycSubmission.user_id)
        .where(KycSubmission.nid_idx == k.nid_idx, KycSubmission.id != k.id)
        .where(or_(KycSubmission.account_type != k.account_type, KycSubmission.status == KycStatus.REJECTED))
        .order_by(KycSubmission.created_at)
    )).all()
    return [
        {
            "kind": "rejected_before" if other.status == KycStatus.REJECTED else "other_type", "account_type": other.account_type.value,
            "status": other.status.value, "submitted_at": other.created_at, "user_id": str(other.user_id), "account_status": state.value,
        }
        for other, state in rows
    ]


ViewReason = Annotated[str | None, Query(min_length=3, max_length=200)]


def _view_reason(k: KycSubmission, reason: str | None) -> str:
    """Why an admin opens an NID. Pending ones are opened to verify them; a decided one needs a stated reason."""
    if k.status == KycStatus.SUBMITTED:
        return "verification"
    if not reason or not reason.strip():
        raise bad_request("reason_required", "Say why you are opening this NID")
    return reason.strip()


@router.get("/kyc/{kyc_id}")
async def kyc_detail(kyc_id: uuid.UUID, db: DB, admin: AdminPiiUser, request: Request, reason: ViewReason = None):
    k = (await db.execute(select(KycSubmission).where(KycSubmission.id == kyc_id))).scalar_one_or_none()
    if k is None:
        raise not_found("kyc_not_found")
    why = _view_reason(k, reason)
    await audit(db, "admin.kyc_view", admin, "kyc", k.id, request, reason=why)  # viewing PII is itself audited
    q = f"?reason={quote(why, safe='')}"
    u = (await db.execute(select(User).where(User.id == k.user_id))).scalar_one()
    return {
        "id": str(k.id),
        "user": _user_row(u),
        "account": await _typed_account(db, u),
        "name_matches": _same_name(u.full_name, k.name_on_nid),
        "warnings": await _nid_warnings(db, k),
        "nid": decrypt_str(k.nid_enc),
        "dob": decrypt_str(k.dob_enc),
        "name_on_nid": k.name_on_nid,
        "status": k.status.value,
        "files": {"front": f"/admin/kyc/{k.id}/file/front{q}", "back": f"/admin/kyc/{k.id}/file/back{q}", "selfie": f"/admin/kyc/{k.id}/file/selfie{q}" if k.selfie_key else None},
    }


@router.get("/kyc/{kyc_id}/file/{which}")
async def kyc_file(kyc_id: uuid.UUID, which: str, db: DB, admin: AdminPiiUser, request: Request, reason: ViewReason = None):
    k = (await db.execute(select(KycSubmission).where(KycSubmission.id == kyc_id))).scalar_one_or_none()
    key = {"front": k.front_key, "back": k.back_key, "selfie": k.selfie_key}.get(which) if k else None
    if not key:
        raise not_found("file_not_found")
    why = _view_reason(k, reason)
    try:
        content_type = kyc_content_type(key)  # refuses any key outside kyc/ before storage is touched
        body = await get_kyc_storage().get_stream(key)
    except FileNotFoundError:
        raise not_found("file_not_found") from None
    await audit(db, "admin.kyc_file_view", admin, "kyc", k.id, request, which=which, reason=why)
    await db.commit()  # the view is on record before a single byte leaves
    return StreamingResponse(body, media_type=content_type, headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"})


@router.post("/kyc/{kyc_id}/approve")
async def kyc_approve(kyc_id: uuid.UUID, db: DB, admin: AdminUser, request: Request):
    k = (await db.execute(select(KycSubmission).where(KycSubmission.id == kyc_id))).scalar_one_or_none()
    if k is None or k.status != KycStatus.SUBMITTED:
        raise bad_request("kyc_not_pending")
    if k.user_id == admin.id:
        raise forbidden("cannot_review_own_kyc")
    u = (await db.execute(select(User).where(User.id == k.user_id))).scalar_one()
    k.status, k.reviewed_by, k.reviewed_at = KycStatus.APPROVED, admin.id, utcnow()
    # an account closed because its address was reclaimed stays closed: only the audited reopen route undoes that
    if u.status == AccountStatus.PENDING_KYC or (u.status == AccountStatus.CLOSED and u.blocked_reason != "email_claimed"):
        u.status = AccountStatus.ACTIVE
    u.kyc_deadline = None
    await notify(db, u.id, "kyc_approved")
    await audit(db, "admin.kyc_approve", admin, "kyc", k.id, request)
    return {"status": "approved"}


@router.post("/kyc/{kyc_id}/reject")
async def kyc_reject(kyc_id: uuid.UUID, body: RejectIn, db: DB, admin: AdminUser, request: Request):
    """Per product rule: NID not verified => the account is closed (admin can re-open on appeal)."""
    k = (await db.execute(select(KycSubmission).where(KycSubmission.id == kyc_id))).scalar_one_or_none()
    if k is None or k.status != KycStatus.SUBMITTED:
        raise bad_request("kyc_not_pending")
    u = (await db.execute(select(User).where(User.id == k.user_id))).scalar_one()
    k.status, k.reviewed_by, k.reviewed_at, k.reject_reason = KycStatus.REJECTED, admin.id, utcnow(), body.reason
    # closing must not turn a block into "reopenable", nor erase the reclaimed-address marker kyc_approve honours
    if u.status not in (AccountStatus.BLOCKED, AccountStatus.SUSPENDED) and not (u.status == AccountStatus.CLOSED and u.blocked_reason == "email_claimed"):
        u.status, u.blocked_reason = AccountStatus.CLOSED, f"NID rejected: {body.reason}"
    await revoke_all(db, u.id, "kyc_rejected")
    await notify(db, u.id, "kyc_rejected")  # the admin's free-text reason is not mailed out
    await audit(db, "admin.kyc_reject", admin, "kyc", k.id, request, reason=body.reason)
    return {"status": "rejected", "account": u.status.value}


@router.post("/users/{user_id}/reopen")
async def reopen_account(user_id: uuid.UUID, db: DB, admin: AdminUser, request: Request, body: AdminCodeIn | None = None):
    u = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if u is None or u.status != AccountStatus.CLOSED:
        raise bad_request("not_closed")
    await step_up_if_admin_target(db, admin, u, body and body.totp_code, request)
    if u.needs_nid:  # delivery / shop: a fresh NID deadline
        u.status, u.blocked_reason = AccountStatus.PENDING_KYC, None
        u.kyc_deadline = utcnow() + timedelta(days=get_settings().kyc_grace_days)
    else:  # a user account never needs an NID (e.g. closed before 0012 only for a missing NID)
        u.status, u.blocked_reason, u.kyc_deadline = AccountStatus.ACTIVE, None, None
    await audit(db, "admin.reopen", admin, "user", u.id, request)
    return {"status": u.status.value}


# -------------------------------------------------- verification methods
@router.get("/users/{user_id}/verification", response_model=AdminVerificationOut)
async def user_verification(user_id: uuid.UUID, db: DB, admin: AdminPiiUser, request: Request):
    """Which methods the account has, and when they were used. No secrets, hashes, codes or addresses."""
    out = await claims_svc.admin_view(db, user_id)
    await audit(db, "admin.verification_viewed", admin, "user", user_id, request)
    return out


@router.post("/users/{user_id}/verification/reset")
async def user_verification_reset(user_id: uuid.UUID, body: VerificationResetIn, db: DB, admin: AdminUser, request: Request, bg: BackgroundTasks):
    """Clear every method of a user with an approved NID (admin authenticator step-up). They set one up at next login."""
    u = await claims_svc.admin_reset(db, admin, user_id, body.reason, body.totp_code, request, bg)
    return {"status": u.status.value}


# ------------------------------------------------------- email claim queue
@router.get("/email-claims", response_model=list[EmailClaimAdminOut])
async def email_claims(db: DB, admin: AdminUser, request: Request, status: EmailClaimStatus = EmailClaimStatus.PENDING_ADMIN):
    rows = await claims_svc.list_claims(db, status)
    await audit(db, "admin.email_claims_viewed", admin, "email_claim", None, request, count=len(rows))
    return rows


@router.post("/email-claims/{claim_id}/approve")
async def email_claim_approve(claim_id: uuid.UUID, body: EmailClaimApproveIn, db: DB, admin: AdminUser, request: Request, bg: BackgroundTasks):
    """Release the address from the unverified account holding it (that account is CLOSED) so the claimant can sign up.
    Needs the admin's authenticator code (step-up), like a method reset."""
    c = await claims_svc.approve(db, admin, claim_id, body.totp_code, request, bg)
    return {"status": c.status.value}


@router.post("/email-claims/{claim_id}/reject")
async def email_claim_reject(claim_id: uuid.UUID, body: RejectIn, db: DB, admin: AdminUser, request: Request, bg: BackgroundTasks):
    c = await claims_svc.reject(db, admin, claim_id, body.reason, request, bg)
    return {"status": c.status.value}


# ---------------------------------------------------- account recovery queue
async def _recovery_row(db, rr: RecoveryRequest) -> RecoveryAdminOut:
    u = (await db.execute(select(User).where(User.id == rr.user_id))).scalar_one()
    return RecoveryAdminOut(
        id=rr.id, user_id=u.id, full_name=u.full_name, status=rr.status.value, factors=rr.factors or {},
        account_status=u.status.value, account_created_at=u.created_at, last_login_at=u.last_login_at,
        ip=rr.ip, user_agent=short_device(rr.user_agent or ""), created_at=rr.created_at, usable_after=rr.usable_after,
    )


@router.get("/recovery", response_model=list[RecoveryAdminOut])
async def recovery_queue(db: DB, admin: AdminUser, request: Request, status: RecoveryStatus = RecoveryStatus.PENDING_ADMIN):
    rows = (await db.execute(select(RecoveryRequest).where(RecoveryRequest.status == status).order_by(RecoveryRequest.created_at).limit(200))).scalars().all()
    await audit(db, "admin.recovery_queue_viewed", admin, "recovery", None, request, count=len(rows))
    return [await _recovery_row(db, rr) for rr in rows]


@router.get("/recovery/{recovery_id}")
async def recovery_detail(recovery_id: uuid.UUID, db: DB, admin: AdminUser, request: Request):
    """Factor results, account age and the account's recent security events. No NID, no codes. Viewing is audited."""
    rr = await recovery_svc.admin_get(db, recovery_id)
    events = (
        await db.execute(
            select(AuditLog.action, AuditLog.created_at)
            .where(AuditLog.target_id == str(rr.user_id), AuditLog.action.like("auth.%"))
            .order_by(AuditLog.created_at.desc())
            .limit(20)
        )
    ).all()
    await audit(db, "admin.recovery_view", admin, "recovery", rr.id, request)
    return {"request": await _recovery_row(db, rr), "recent_events": [{"action": a, "at": t} for a, t in events]}


@router.post("/recovery/{recovery_id}/approve")
async def recovery_approve(recovery_id: uuid.UUID, db: DB, admin: AdminUser, request: Request, bg: BackgroundTasks):
    rr = await recovery_svc.approve(db, admin, recovery_id, request, bg)
    return {"status": rr.status.value, "usable_after": rr.usable_after}


@router.post("/recovery/{recovery_id}/reject")
async def recovery_reject(recovery_id: uuid.UUID, body: RejectIn, db: DB, admin: AdminUser, request: Request, bg: BackgroundTasks):
    rr = await recovery_svc.reject(db, admin, recovery_id, body.reason, request, bg)
    return {"status": rr.status.value}


# ------------------------------------------------- delivery / shop applications
def _application_row(u: User, dp: DeliveryProfile | None, shop: Shop | None) -> dict:
    item = {"account_id": str(u.id), "account_type": u.account_type.value, "full_name": u.full_name, "account_status": u.status.value, "created_at": u.created_at}
    if dp is not None:
        # courier address and areas are admin-only data
        item.update(
            approval_status=dp.approval_status.value, vehicle=dp.vehicle.value, address=dp.address,
            base_area_id=str(dp.base_area_id), service_area_ids=dp.service_area_ids, applied_at=dp.created_at,
        )
    elif shop is not None:
        item.update(
            approval_status=shop.approval_status.value, shop_name=shop.name, address=shop.address, area_id=str(shop.area_id) if shop.area_id else None,
            has_trade_license=shop.trade_license_enc is not None, applied_at=shop.created_at,
        )
    return item


@router.get("/applications")
async def applications(
    db: DB, admin: AdminUser, request: Request, status: ApprovalStatus = ApprovalStatus.PENDING,
    account_type: Literal["delivery", "shop"] | None = None,
):
    """Delivery and shop accounts waiting for (or holding) the admin's decision. Approval needs the NID approved first.
    One query: the profile or shop comes with its account."""
    stmt = (
        select(User, DeliveryProfile, Shop)
        .outerjoin(DeliveryProfile, DeliveryProfile.user_id == User.id)
        .outerjoin(Shop, Shop.owner_id == User.id)
        .where(or_(DeliveryProfile.approval_status == status, Shop.approval_status == status))
        .order_by(User.created_at)
    )
    if account_type:
        stmt = stmt.where(User.account_type == AccountType(account_type))
    out = [_application_row(u, dp, shop) for u, dp, shop in (await db.execute(stmt)).all()]
    await audit(db, "admin.applications_viewed", admin, "application", None, request, count=len(out))
    return out


async def _application(db, account_id: uuid.UUID, admin: User, allowed: tuple[ApprovalStatus, ...]) -> tuple[User, DeliveryProfile | Shop]:
    """A delivery / shop account's application. Admin accounts are never made here: POST /admin/admins needs the
    creator's authenticator code."""
    u = (await db.execute(select(User).where(User.id == account_id))).scalar_one_or_none()
    if u is None or u.account_type not in (AccountType.DELIVERY, AccountType.SHOP):
        raise not_found("application_not_found")
    if u.id == admin.id:
        raise forbidden("cannot_review_own_application")
    model, owner = (DeliveryProfile, DeliveryProfile.user_id) if u.account_type == AccountType.DELIVERY else (Shop, Shop.owner_id)
    row = (await db.execute(select(model).where(owner == u.id))).scalar_one()
    if row.approval_status not in allowed:
        raise bad_request("application_not_pending")
    return u, row


@router.post("/applications/{account_id}/approve")
async def approve_application(account_id: uuid.UUID, db: DB, admin: AdminUser, request: Request):
    u, row = await _application(db, account_id, admin, (ApprovalStatus.PENDING, ApprovalStatus.SUSPENDED, ApprovalStatus.REJECTED))
    if u.status != AccountStatus.ACTIVE:  # the NID comes first
        raise bad_request("kyc_required", "Approve the account's NID first.")
    row.approval_status, row.approved_by, row.approved_at, row.reject_reason = ApprovalStatus.APPROVED, admin.id, utcnow(), None
    await notify(db, u.id, "role_approved", role=u.account_type.value)
    await audit(db, "admin.application_approve", admin, "user", u.id, request, account_type=u.account_type.value)
    return {"status": "approved"}


@router.post("/applications/{account_id}/reject")
async def reject_application(account_id: uuid.UUID, body: RejectIn, db: DB, admin: AdminUser, request: Request):
    """Also takes an approval away again (the account stays; it can no longer deliver / sell)."""
    u, row = await _application(db, account_id, admin, (ApprovalStatus.PENDING, ApprovalStatus.APPROVED, ApprovalStatus.SUSPENDED))
    row.approval_status, row.reject_reason = ApprovalStatus.REJECTED, body.reason
    await notify(db, u.id, "role_rejected", role=u.account_type.value, reason=body.reason)
    await audit(db, "admin.application_reject", admin, "user", u.id, request, reason=body.reason)
    return {"status": "rejected"}


@router.post("/applications/{account_id}/suspend")
async def suspend_application(account_id: uuid.UUID, body: RejectIn, db: DB, admin: AdminUser, request: Request):
    u, row = await _application(db, account_id, admin, (ApprovalStatus.APPROVED,))
    row.approval_status, row.reject_reason = ApprovalStatus.SUSPENDED, body.reason
    await notify(db, u.id, "role_rejected", role=u.account_type.value, reason=body.reason)
    await audit(db, "admin.application_suspend", admin, "user", u.id, request, reason=body.reason)
    return {"status": "suspended"}


# ---------------------------------------------------- orders / payments / payouts
@router.get("/orders", response_model=list[OrderOut])
async def all_orders(db: DB, admin: AdminUser, status: S | None = None, limit: int = Query(50, le=200), offset: int = 0):
    stmt = select(Order).order_by(Order.created_at.desc()).limit(limit).offset(offset)
    if status:
        stmt = stmt.where(Order.status == status)
    return (await db.execute(stmt)).scalars().all()


async def _admin_payments(db, *where) -> list[AdminPaymentOut]:
    """Payments with their order number, the payer's name and what was rejected before on the same order.
    Two queries whatever the number of rows."""
    rows = (await db.execute(
        select(Payment, Order.order_no, User.full_name)
        .join(User, User.id == Payment.payer_id)
        .outerjoin(Order, Order.id == Payment.order_id)
        .where(*where).order_by(Payment.created_at)
    )).all()
    order_ids = {p.order_id for p, _, _ in rows if p.order_id}
    earlier: dict[uuid.UUID, list[Payment]] = {}
    if order_ids:
        rejected = (await db.execute(
            select(Payment).where(Payment.order_id.in_(order_ids), Payment.status == PaymentStatus.REJECTED)
            .order_by(Payment.created_at)
        )).scalars().all()
        for r in rejected:
            earlier.setdefault(r.order_id, []).append(r)
    out = []
    for p, order_no, payer_name in rows:
        before = [r for r in earlier.get(p.order_id, []) if r.id != p.id and r.created_at <= p.created_at]
        out.append(AdminPaymentOut(
            **PaymentOut.model_validate(p).model_dump(), order_no=order_no, payer_name=payer_name,
            earlier_rejections=[RejectedTrxOut(trx_id=r.trx_id, reason=r.reject_reason, at=r.verified_at or r.updated_at) for r in before],
        ))
    return out


@router.get("/orders/{order_id}", response_model=AdminOrderDetailOut)
async def order_detail(order_id: uuid.UUID, db: DB, admin: AdminUser, request: Request):
    """One order's whole money story: the order with its timeline, every payment, every refund and what is held now.
    Shows payers' names, so the view is audited."""
    order = (await db.execute(select(Order).where(Order.id == order_id))).scalar_one_or_none()
    if order is None:
        raise not_found("order_not_found")
    refunds = (await db.execute(select(Refund).where(Refund.order_id == order.id).order_by(Refund.created_at))).scalars().all()
    api_paid = await refunds_svc.gateway_channels(db, [order.id])
    out = AdminOrderDetailOut(
        order=OrderOut.model_validate(order),
        payments=await _admin_payments(db, Payment.order_id == order.id),
        refunds=[RefundOut.model_validate(r).model_copy(update={"gateway_refund": order.id in api_paid}) for r in refunds],
        held=await ledger.held_for_order(db, order),
    )
    await audit(db, "admin.order_viewed", admin, "order", order.id, request)
    return out


@router.get("/payments", response_model=list[AdminPaymentOut])
async def payments_to_verify(db: DB, admin: AdminUser, status: PaymentStatus = PaymentStatus.SUBMITTED):
    """The queue, oldest first."""
    return await _admin_payments(db, Payment.status == status)


@router.post("/payments/{payment_id}/verify")
async def verify_payment(payment_id: uuid.UUID, db: DB, admin: AdminUser, request: Request, idempotency_key: IdempotencyKey = None):
    rec = await idem.begin(db, admin.id, f"payment-verify:{payment_id}", idempotency_key, {})
    if isinstance(rec, JSONResponse):
        return rec
    p = await payments.verify_payment(db, payment_id, admin)
    await audit(db, "admin.payment_verify", admin, "payment", p.id, request, amount=str(p.amount))
    return idem.finish(rec, {"status": "verified"})


@router.post("/payments/{payment_id}/reject")
async def reject_payment(payment_id: uuid.UUID, body: RejectIn, db: DB, admin: AdminUser, request: Request, idempotency_key: IdempotencyKey = None):
    rec = await idem.begin(db, admin.id, f"payment-reject:{payment_id}", idempotency_key, body.model_dump())
    if isinstance(rec, JSONResponse):
        return rec
    p = await payments.reject_payment(db, payment_id, admin, body.reason)
    await audit(db, "admin.payment_reject", admin, "payment", p.id, request, reason=body.reason)
    return idem.finish(rec, {"status": "rejected"})


@router.post("/payments/gateway/poll")
async def poll_gateway_payments(db: DB, admin: AdminUser, request: Request):
    """Settle open provider checkouts now (the Phase 7 scheduler runs the same function)."""
    counts = await gateway.poll(db, admin.id)
    await audit(db, "admin.gateway_poll", admin, "payment", None, request, **counts)
    return counts


@router.get("/payouts", response_model=list[AdminPayoutOut])
async def payout_history(db: DB, admin: AdminUser, limit: int = Query(100, le=500), offset: int = 0):
    return (await db.execute(select(Payout).order_by(Payout.paid_at.desc()).limit(limit).offset(offset))).scalars().all()


@router.get("/payouts/due", response_model=list[PayoutDueOut])
async def payouts_due(db: DB, admin: AdminUser, request: Request):
    """This week's batch: payees whose released balance is >= payout_minimum, with the wallet to send to."""
    rows = await payouts_svc.due(db)
    await audit(db, "admin.payouts_due_viewed", admin, "payout", None, request, count=len(rows))  # shows wallet numbers
    return rows


@router.get("/payouts/due.csv")
async def payouts_due_csv(db: DB, admin: AdminExportUser, request: Request):
    """The same batch as CSV for bulk sending. Holds wallet numbers: audited, never cached."""
    rows = await payouts_svc.due(db)
    await audit(db, "admin.payouts_csv_exported", admin, "payout", None, request, count=len(rows))
    name = f"payouts-due-{utcnow():%Y-%m-%d}.csv"
    return Response(payouts_svc.due_csv(rows), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"})


@router.post("/payouts", response_model=PayoutOut, status_code=201)
async def record_payout(body: PayoutRecordIn, db: DB, admin: AdminUser, request: Request, idempotency_key: IdempotencyKey = None):
    """The admin has sent `amount` to the payee's saved wallet by hand; record it with the TrxID. A large payout needs
    the authenticator code (403 step_up_required): the code is not part of the idempotent request, and it is checked
    before the key row exists because a wrong code commits its strike."""
    payload = body.model_dump(exclude={"totp_code"})
    if (replay := await idem.stored(db, admin.id, "payout", idempotency_key, payload)) is not None:
        return replay  # a retry of a recorded payout (its code, if any, was already used)
    if body.totp_code:
        await require_totp(db, admin, body.totp_code, request, "admin.step_up_failed")
    elif await payouts_svc.needs_step_up(db, body.payee_id, body.amount):
        # answered before the key row exists, so the retry with the code reuses the key; record_payout checks again
        # under the payee's lock (two payouts racing)
        raise forbidden("step_up_required")
    rec = await idem.begin(db, admin.id, "payout", idempotency_key, payload)
    if isinstance(rec, JSONResponse):
        return rec
    p = await payouts_svc.record_payout(db, admin, body.payee_id, body.payee_kind, body.amount, body.trx_id, stepped_up=bool(body.totp_code))
    await audit(db, "admin.payout_paid", admin, "payout", p.id, request, trx=p.trx_id, amount=str(p.amount))
    return idem.finish(rec, PayoutOut.model_validate(p), 201)


@router.post("/payouts/{payout_id}/fail", response_model=AdminPayoutOut)
async def fail_payout(payout_id: uuid.UUID, body: PayoutFailIn, db: DB, admin: AdminUser, request: Request, idempotency_key: IdempotencyKey = None):
    """The money never arrived: the payout becomes FAILED and the payee is owed the amount again. Always needs the
    authenticator code, checked before the key row exists (a wrong code commits its strike); a retry of the same
    request gets the stored answer."""
    payload = body.model_dump(exclude={"totp_code"})
    if (replay := await idem.stored(db, admin.id, f"payout-fail:{payout_id}", idempotency_key, payload)) is not None:
        return replay
    await require_totp(db, admin, body.totp_code, request, "admin.step_up_failed")
    rec = await idem.begin(db, admin.id, f"payout-fail:{payout_id}", idempotency_key, payload)
    if isinstance(rec, JSONResponse):
        return rec
    p = await payouts_svc.reverse_payout(db, admin, payout_id, body.reason)
    await audit(db, "admin.payout_reversed", admin, "payout", p.id, request, amount=str(p.amount), reason=body.reason)
    return idem.finish(rec, AdminPayoutOut.model_validate(p))


@router.post("/orders/{order_id}/resolve-dispute")
async def resolve_dispute(
    order_id: uuid.UUID, body: DisputeCompleteIn, db: DB, admin: AdminUser, request: Request, idempotency_key: IdempotencyKey = None,
):
    """Dispute rejected: the order completes and held money is released. To refund, use POST /admin/orders/{id}/refunds."""
    rec = await idem.begin(db, admin.id, f"resolve-dispute:{order_id}", idempotency_key, body.model_dump())
    if isinstance(rec, JSONResponse):
        return rec
    order = await svc.get_order(db, order_id)
    if admin.id in (order.buyer_id, order.seller_id, order.courier_id):
        raise forbidden("cannot_decide_own_order")
    await svc.apply_transition(db, order, S.COMPLETED, st.ADMIN, admin.id, f"dispute resolved: completed — {body.reason}")
    await audit(db, "admin.dispute_resolved", admin, "order", order.id, request, outcome="complete", reason=body.reason)
    return idem.finish(rec, {"status": order.status.value})


# ------------------------------------------------------------------ refunds
@router.get("/refunds", response_model=list[RefundOut])
async def list_refunds(db: DB, admin: AdminUser, status: RefundStatus | None = None, limit: int = Query(100, le=500)):
    stmt = select(Refund).order_by(Refund.created_at.desc()).limit(limit)
    if status:
        stmt = stmt.where(Refund.status == status)
    rows = (await db.execute(stmt)).scalars().all()
    api_paid = await refunds_svc.gateway_channels(db, list({r.order_id for r in rows}))
    return [RefundOut.model_validate(r).model_copy(update={"gateway_refund": r.order_id in api_paid}) for r in rows]


@router.post("/orders/{order_id}/refunds", response_model=RefundOut, status_code=201)
async def request_refund(order_id: uuid.UUID, body: RefundIn, db: DB, admin: AdminUser, request: Request, idempotency_key: IdempotencyKey = None):
    """Propose a refund (full or partial item refund + who bears the delivery fee). Approval is a separate step."""
    rec = await idem.begin(db, admin.id, f"refund-request:{order_id}", idempotency_key, body.model_dump())
    if isinstance(rec, JSONResponse):
        return rec
    order = await svc.get_order(db, order_id)
    r = await refunds_svc.request_refund(db, order, admin.id, body.item_refund, body.fee_bearer, body.reason)
    await audit(db, "admin.refund_requested", admin, "refund", r.id, request, order=str(order.id), amount=str(r.buyer_amount))
    return idem.finish(rec, RefundOut.model_validate(r), 201)


@router.post("/refunds/{refund_id}/approve", response_model=RefundOut)
async def approve_refund(refund_id: uuid.UUID, db: DB, admin: AdminUser, request: Request, idempotency_key: IdempotencyKey = None):
    rec = await idem.begin(db, admin.id, f"refund-approve:{refund_id}", idempotency_key, {})
    if isinstance(rec, JSONResponse):
        return rec
    r = await refunds_svc.approve(db, refund_id, admin)
    await audit(db, "admin.refund_approved", admin, "refund", r.id, request, amount=str(r.buyer_amount))
    return idem.finish(rec, RefundOut.model_validate(r))


@router.post("/refunds/{refund_id}/reject", response_model=RefundOut)
async def reject_refund(refund_id: uuid.UUID, body: RejectIn, db: DB, admin: AdminUser, request: Request, idempotency_key: IdempotencyKey = None):
    rec = await idem.begin(db, admin.id, f"refund-reject:{refund_id}", idempotency_key, body.model_dump())
    if isinstance(rec, JSONResponse):
        return rec
    r = await refunds_svc.reject(db, refund_id, admin, body.reason)
    await audit(db, "admin.refund_rejected", admin, "refund", r.id, request, reason=body.reason)
    return idem.finish(rec, RefundOut.model_validate(r))


@router.post("/refunds/{refund_id}/pay", response_model=RefundOut)
async def pay_refund(refund_id: uuid.UUID, body: RefundPayIn, db: DB, admin: AdminUser, request: Request, idempotency_key: IdempotencyKey = None):
    """The admin sent the refund to the wallet the buyer paid from; record the TrxID."""
    rec = await idem.begin(db, admin.id, f"refund-pay:{refund_id}", idempotency_key, body.model_dump())
    if isinstance(rec, JSONResponse):
        return rec
    r = await refunds_svc.mark_paid(db, refund_id, admin, body.trx_id)
    await audit(db, "admin.refund_paid", admin, "refund", r.id, request, trx=r.trx_id, amount=str(r.buyer_amount))
    return idem.finish(rec, RefundOut.model_validate(r))


@router.post("/refunds/{refund_id}/pay-gateway", response_model=RefundOut)
async def pay_refund_gateway(refund_id: uuid.UUID, db: DB, admin: AdminUser, request: Request, idempotency_key: IdempotencyKey = None):
    """Send the approved refund back through the provider that took the payment, and record its refund TrxID."""
    rec = await idem.begin(db, admin.id, f"refund-pay-gateway:{refund_id}", idempotency_key, {})
    if isinstance(rec, JSONResponse):
        return rec
    r = await refunds_svc.pay_via_gateway(db, refund_id, admin)
    await audit(db, "admin.refund_paid_gateway", admin, "refund", r.id, request, trx=r.trx_id, amount=str(r.buyer_amount))
    return idem.finish(rec, RefundOut.model_validate(r).model_copy(update={"gateway_refund": True}))


@router.get("/refunds/{refund_id}/receiver")
async def refund_receiver(refund_id: uuid.UUID, db: DB, admin: AdminUser, request: Request):
    """The wallet to send an approved refund to (the one the buyer paid from). Audited: it is PII."""
    method, number = await refunds_svc.receiver(db, refund_id)
    await audit(db, "admin.refund_receiver_viewed", admin, "refund", refund_id, request)
    return {"method": method, "number": number}


# ------------------------------------------------------------ reconciliation
@router.get("/reconciliation")
async def reconciliation(db: DB, admin: AdminUser):
    return jsonable_encoder(await recon.report(db), custom_encoder={Decimal: str})  # money as exact strings, never floats


@router.get("/reconciliation.csv")
async def reconciliation_csv(db: DB, admin: AdminExportUser, request: Request):
    rep = await recon.report(db)
    await audit(db, "admin.reconciliation_export", admin, None, None, request, ok=rep["ok"])
    name = f"reconciliation-{rep['generated_at']:%Y%m%d-%H%M}.csv"
    return Response(recon.to_csv(rep), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{name}"'})


# ------------------------------------------------------------------ reports
@router.get("/reports", response_model=list[ReportOut])
async def list_reports(db: DB, admin: AdminUser, status: ReportStatus = ReportStatus.OPEN):
    return (await db.execute(select(Report).where(Report.status == status).order_by(Report.created_at))).scalars().all()


REASON = Query(min_length=3, max_length=200, description="why the admin opens it; written to the audit log")


@router.get("/reports/{report_id}/messages", response_model=list[ReportedMessageOut])
async def reported_messages(report_id: uuid.UUID, db: DB, admin: AdminPiiUser, request: Request, reason: str = REASON):
    """Only the messages the reporter chose, decrypted on demand (with the text before any edit), never the rest of
    the conversation. One audit entry per decrypted message, with the reason."""
    r, msgs = await chat.reported_messages(db, report_id)
    names = await chat.display_names(db, {m.sender_id for m in msgs if m.sender_id}, admin)
    out = []
    for msg, shaped in zip(msgs, await chat.render(db, msgs, admin), strict=True):
        revisions = [RevisionOut(revision=n, body=t) for n, t in await chat_keys.open_revisions(db, msg)]
        # a removed message is still shown to the admin: it was reported, and removal must not hide evidence
        body = shaped.body or (await chat_keys.open_text(db, msg) if msg.deleted_at else "")
        out.append(ReportedMessageOut(**{**shaped.model_dump(), "body": body, "attachment_count": len(msg.attachments or [])},
                                      sender_name=names.get(msg.sender_id, (None,))[0] if msg.sender_id else None, revisions=revisions))
        await audit(db, "admin.reported_message_decrypt", admin, "message", msg.id, request, report=r.id, reason=reason)
    return out


@router.get("/reports/{report_id}/messages/{message_id}/attachments/{index}")
async def reported_attachment(report_id: uuid.UUID, message_id: uuid.UUID, index: int, db: DB, admin: AdminPiiUser, request: Request, reason: str = REASON):
    r, msgs = await chat.reported_messages(db, report_id)
    msg = next((m for m in msgs if m.id == message_id), None)
    if msg is None:
        raise not_found("message_not_found")
    if not 0 <= index < len(msg.attachments or []):
        raise not_found("file_not_found")
    probe = msg
    if msg.deleted_at:  # removed but still held for the report
        probe = Message(id=msg.id, conversation_id=msg.conversation_id, sender_id=msg.sender_id, attachments=msg.attachments, key_version=msg.key_version)
    data = await chat.attachment_bytes(db, probe, index, thumb=False)
    await audit(db, "admin.reported_attachment_decrypt", admin, "message", msg.id, request, report=r.id, index=index, reason=reason)
    return Response(data, media_type="image/webp", headers={"Cache-Control": "no-store"})


# --------------------------------------------------------- support chats
@router.get("/support", response_model=list[SupportConversationOut])
async def support_inbox(db: DB, admin: AdminUser):
    return await chat.admin_support_inbox(db)


@router.get("/support/reports", response_model=list[SupportReportRow])
async def support_reports_queue(
    db: DB, admin: AdminUser, status: SupportReportStatus | None = None,
    assignee: str | None = Query(default=None, pattern=r"^(me|none|[0-9a-fA-F-]{36})$"), limit: int = Query(default=100, ge=1, le=200), offset: int = Query(default=0, ge=0),
    category: SupportReportCategory | None = None, q: str | None = Query(default=None, min_length=1, max_length=60),
):
    """The "Report to admin" tickets: category, status, assignee; `q` searches the account's name. No text (opening the
    chat is audited)."""
    return await support_reports.queue(db, admin, status, assignee, limit, offset, category, q)


@router.get("/admins", response_model=list[AdminName])
async def admin_names(db: DB, admin: AdminUser):
    """Active admin accounts, by name, for picking who works a report. Ids and names only."""
    rows = (await db.execute(
        select(User.id, User.full_name).where(User.account_type == AccountType.ADMIN, User.status == AccountStatus.ACTIVE).order_by(User.full_name, User.id)
    )).all()
    return [AdminName(id=i, full_name=n) for i, n in rows]


@router.get("/support/reports/counts", response_model=SupportReportCounts)
async def support_reports_counts(db: DB, admin: AdminUser):
    return await support_reports.counts(db)


@router.post("/support/reports/resolve", response_model=SupportBulkResolveOut)
async def support_reports_resolve(body: SupportBulkResolveIn, db: DB, admin: AdminUser, request: Request):
    """Resolve several reports at once. Already resolved and unknown ids are listed, not errors."""
    out = await support_reports.resolve_many(db, admin, body.ids)
    await audit(db, "admin.support_bulk_resolve", admin, "support_report", None, request, resolved=len(out.resolved), already=len(out.already), missing=len(out.missing))
    return out


@router.patch("/support/reports/{report_id}", response_model=SupportReportRow)
async def support_report_update(report_id: uuid.UUID, body: SupportReportPatch, db: DB, admin: AdminUser, request: Request):
    row = await support_reports.update(db, admin, report_id, set(body.model_fields_set), body.status, body.assignee_id)
    await audit(db, "admin.support_report_update", admin, "support_report", report_id, request, **{k: getattr(body, k) for k in body.model_fields_set})
    return row


@router.get("/support/{conv_id}/notes", response_model=list[SupportNoteOut])
async def support_notes_list(conv_id: uuid.UUID, db: DB, admin: AdminUser, request: Request):
    """The admins' internal notes on a support chat, oldest first. Reading them is audited."""
    out = await support_notes.listing(db, admin, conv_id)
    await audit(db, "admin.support_notes_view", admin, "conversation", conv_id, request, notes=len(out))
    return out


@router.post("/support/{conv_id}/notes", response_model=SupportNoteOut, status_code=201)
async def support_note_add(conv_id: uuid.UUID, body: SupportNoteIn, db: DB, admin: AdminUser, request: Request):
    """Leave a note for the other admins. The account never sees it; the audit row never holds its text."""
    out = await support_notes.add(db, admin, conv_id, body.body)
    await audit(db, "admin.support_note_add", admin, "conversation", conv_id, request, note=out.id)
    return out


@router.get("/support/{conv_id}/messages", response_model=list[MessageOut])
async def support_messages(
    conv_id: uuid.UUID, db: DB, admin: AdminUser, request: Request, before_seq: int | None = Query(default=None, ge=1), limit: int = Query(default=50, ge=1, le=100),
):
    """Support chats are addressed to the admin team; every opening is audited (no reason needed)."""
    out = await chat.admin_support_history(db, conv_id, admin, before_seq, limit)
    await audit(db, "admin.support_view", admin, "conversation", conv_id, request, messages=len(out))
    return out


@router.post("/support/{conv_id}/messages", response_model=MessageOut, status_code=201)
async def support_reply(conv_id: uuid.UUID, body: MessageIn, db: DB, admin: AdminUser, request: Request):
    out = await chat.admin_support_reply(db, conv_id, admin, body.body, body.client_msg_id, body.reply_to_id)
    await support_reports.on_admin_reply(db, conv_id, admin)
    await audit(db, "admin.support_reply", admin, "conversation", conv_id, request)
    return out


@router.post("/support/{conv_id}/attachments", response_model=MessageOut, status_code=201)
async def support_reply_photo(
    conv_id: uuid.UUID, db: DB, admin: AdminUser, request: Request, file: UploadFile = File(...), body: str = Form(default="", max_length=2000),
    client_msg_id: str | None = Form(default=None, pattern=CLIENT_MSG_ID), reply_to_id: uuid.UUID | None = Form(default=None),
):
    """A photo answer in a support chat (a screenshot of where to tap). Same checks as a member's photo."""
    out = await chat.admin_support_attachment(db, conv_id, admin, file, body, client_msg_id, reply_to_id)
    await support_reports.on_admin_reply(db, conv_id, admin)
    await audit(db, "admin.support_reply", admin, "conversation", conv_id, request, photo=True)
    return out


@router.get("/support/{conv_id}/messages/{message_id}/attachments/{index}")
async def support_attachment(conv_id: uuid.UUID, message_id: uuid.UUID, index: int, db: DB, admin: AdminUser, request: Request, thumb: bool = False):
    await chat.admin_support_history(db, conv_id, admin, None, 1)  # 404 unless a support chat
    msg = (await db.execute(select(Message).where(Message.id == message_id, Message.conversation_id == conv_id))).scalar_one_or_none()
    if msg is None:
        raise not_found("message_not_found")
    data = await chat.attachment_bytes(db, msg, index, thumb)
    await audit(db, "admin.support_attachment_view", admin, "message", msg.id, request, index=index)
    return Response(data, media_type="image/webp", headers={"Cache-Control": "no-store"})


@router.post("/reports/{report_id}/resolve", response_model=ReportOut)
async def resolve_report(report_id: uuid.UUID, body: ReportResolveIn, db: DB, admin: AdminUser, request: Request):
    r = (await db.execute(select(Report).where(Report.id == report_id))).scalar_one_or_none()
    if r is None:
        raise not_found()
    before = r.status
    r.status, r.admin_id, r.admin_note, r.action_taken = ReportStatus(body.status), admin.id, body.admin_note, body.action_taken
    if r.status != before and r.status in (ReportStatus.RESOLVED, ReportStatus.DISMISSED):
        # only the outcome: the admin's note is internal, and the reported person is told nothing here
        await notify(db, r.reporter_id, f"report_{r.status.value}")
    await audit(db, "admin.report_resolve", admin, "report", r.id, request, status=body.status)
    return r


# -------------------------------------------------------------- listings
@router.post("/listings/{listing_id}/remove", status_code=204)
async def remove_listing(listing_id: uuid.UUID, body: ListingRemoveIn, db: DB, admin: AdminUser, request: Request):
    await listings_svc.remove_by_admin(db, listing_id, body.reason)
    await audit(db, "admin.listing_remove", admin, "listing", listing_id, request)


@router.post("/listings/{listing_id}/restore", status_code=204)
async def restore_listing(listing_id: uuid.UUID, db: DB, admin: AdminUser, request: Request):
    await listings_svc.restore_by_admin(db, listing_id)
    await audit(db, "admin.listing_restore", admin, "listing", listing_id, request)


# -------------------------------------------------------------- contract disputes
@router.get("/contracts/disputed", response_model=list[ContractSummaryOut])
async def disputed_contracts(db: DB, admin: AdminUser):
    stmt = select(Contract).where(Contract.status == ContractStatus.DISPUTED).order_by(Contract.disputed_at)
    return await contracts_svc.summaries(db, list((await db.execute(stmt)).scalars()))


@router.get("/contracts/{contract_id}", response_model=ContractWorkspaceOut)
async def disputed_contract(contract_id: uuid.UUID, db: DB, admin: AdminUser, request: Request):
    """Only a contract that was disputed. Every view is audited."""
    c = await contracts_svc.admin_contract(db, contract_id)
    await audit(db, "admin.contract_view", admin, "contract", c.id, request)
    return await contracts_svc.workspace(db, c, None)


@router.get("/contracts/{contract_id}/submissions/{submission_id}/files/{index}")
async def disputed_contract_file(contract_id: uuid.UUID, submission_id: uuid.UUID, index: int, db: DB, admin: AdminUser, request: Request):
    c = await contracts_svc.admin_contract(db, contract_id)
    item, stream = await contracts_svc.work_file(db, c, submission_id, index)
    await audit(db, "admin.contract_file_view", admin, "contract", c.id, request, submission=submission_id, index=index)
    return download(item, stream)


@router.post("/contracts/{contract_id}/resolve", response_model=ContractWorkspaceOut)
async def resolve_contract(contract_id: uuid.UUID, body: ContractResolveIn, db: DB, admin: AdminUser, request: Request):
    c = await contracts_svc.resolve_dispute(db, contract_id, admin, body.outcome, body.note)
    await audit(db, "admin.contract_resolve", admin, "contract", c.id, request, outcome=body.outcome)
    await db.flush()
    return await contracts_svc.workspace(db, c, None)


# -------------------------------------------------------- reference data / rules
@router.post("/institutions", response_model=InstitutionOut, status_code=201)
async def add_institution(body: InstitutionIn, db: DB, admin: AdminUser, request: Request):
    import re

    slug = re.sub(r"[^a-z0-9]+", "-", body.name_en.lower()).strip("-")
    if (await db.execute(select(Institution.id).where(Institution.slug == slug))).first():
        raise bad_request("institution_exists")
    inst = Institution(name_en=body.name_en, name_bn=body.name_bn, short_name=body.short_name, kind=body.kind, city=body.city, area_id=body.area_id, website=body.website, slug=slug, source="admin")
    db.add(inst)
    await db.flush()
    await audit(db, "admin.institution_add", admin, "institution", inst.id, request)
    return inst


@router.post("/delivery-rules", status_code=201)
async def publish_delivery_rules(body: DeliveryRuleIn, db: DB, admin: AdminUser, request: Request):
    latest = (await db.execute(select(func.max(DeliveryRule.version)))).scalar_one() or 0
    for r in (await db.execute(select(DeliveryRule).where(DeliveryRule.is_active))).scalars():
        r.is_active = False
    rule = DeliveryRule(version=latest + 1, **body.model_dump())
    db.add(rule)
    await courier_service.announce_rules(db, latest + 1)
    await audit(db, "admin.rules_publish", admin, "delivery_rules", latest + 1, request)
    return {"version": latest + 1}


def _audit_filter(
    action: str | None = Query(default=None, max_length=80), actor_id: uuid.UUID | None = None,
    target_type: str | None = Query(default=None, max_length=40), since: datetime | None = None, until: datetime | None = None,
) -> Select:
    """The audit-log filters, shared by the page and its CSV export. They combine; newest first."""
    stmt = select(AuditLog).order_by(AuditLog.created_at.desc(), AuditLog.id)
    for col, val in ((AuditLog.action, action), (AuditLog.actor_id, actor_id), (AuditLog.target_type, target_type)):
        if val is not None and val != "":
            stmt = stmt.where(col == val)
    if since:
        stmt = stmt.where(AuditLog.created_at >= since)
    if until:
        stmt = stmt.where(AuditLog.created_at <= until)
    return stmt


AuditQuery = Annotated[Select, Depends(_audit_filter)]
AUDIT_EXPORT_ROWS = 10_000


@router.get("/audit-logs")
async def audit_logs(db: DB, admin: AdminUser, stmt: AuditQuery, limit: int = Query(100, le=500), offset: int = Query(0, ge=0, le=100_000)):
    """Newest first. Filters combine; page with limit + offset (ask for one row more than shown to know whether there is a next page)."""
    stmt = stmt.limit(limit).offset(offset)
    return [{"id": str(a.id), "actor_id": str(a.actor_id) if a.actor_id else None, "action": a.action, "target": f"{a.target_type}:{a.target_id}", "ip": a.ip, "meta": a.meta, "at": a.created_at} for a in (await db.execute(stmt)).scalars()]


@router.get("/audit-logs.csv")
async def audit_logs_csv(db: DB, admin: AdminExportUser, request: Request, stmt: AuditQuery, action: str | None = Query(default=None, max_length=80)):
    """The filtered log as CSV (newest first, at most AUDIT_EXPORT_ROWS rows). Holds IPs: never cached; the export is audited."""
    rows = (await db.execute(stmt.limit(AUDIT_EXPORT_ROWS))).scalars().all()
    body = csvsafe.write(
        ("at", "actor_id", "action", "target", "ip", "meta"),
        ((a.created_at.isoformat(), a.actor_id, a.action, f"{a.target_type}:{a.target_id}", a.ip, json.dumps(a.meta or {}, ensure_ascii=False, sort_keys=True, default=str)) for a in rows),
    )
    await audit(db, "admin.audit_export", admin, "audit_log", None, request, count=len(rows), filter_action=action)
    return Response(body, media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="audit-log-{utcnow():%Y-%m-%d}.csv"', "Cache-Control": "no-store"})
