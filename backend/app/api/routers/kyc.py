"""NID submission: delivery and shop accounts only (a `user` account never needs an NID -> 403 kyc_not_required).
The delivery / shop details themselves are given at sign-up (services/registration.py)."""
import re
import uuid
from datetime import date
from pathlib import Path

from fastapi import APIRouter, File, Form, Request, UploadFile
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from starlette.concurrency import run_in_threadpool

from app.core.config import get_settings
from app.core.deps import DB, CurrentUser, audit
from app.core.errors import bad_request, conflict, forbidden
from app.core.images import check_decodable, read_image_upload
from app.core.ratelimit import check_limit
from app.core.security import blind_index, encrypt_str, normalize_nid
from app.models import DeliveryProfile, KycSubmission, Shop, User
from app.models.enums import AccountStatus, AccountType, ApprovalStatus, KycStatus

router = APIRouter(tags=["kyc"])

SUBMITS_PER_HOUR = 10  # per account: also bounds how many NID numbers one account can probe for "already used"


async def read_nid_image(upload: UploadFile) -> tuple[bytes, str]:
    data, ext = await read_image_upload(upload)
    await run_in_threadpool(check_decodable, data)
    return data, ext


def _needs_nid(user: User) -> None:
    if not user.needs_nid:
        raise forbidden("kyc_not_required", "This account type does not verify with an NID.")


def save_private_image(owner: uuid.UUID, data: bytes, ext: str) -> str:
    """Store outside any public path, under a random name."""
    key = f"kyc/{owner}/{uuid.uuid4().hex}{ext}"
    path = Path(get_settings().storage_dir) / key
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return key


@router.post("/kyc", status_code=201)
async def submit_kyc(
    request: Request,
    db: DB,
    user: CurrentUser,
    nid_number: str = Form(...),
    name_on_nid: str = Form(..., min_length=2, max_length=160),
    date_of_birth: date = Form(...),
    front: UploadFile = File(...),
    back: UploadFile = File(...),
    selfie: UploadFile | None = File(default=None),
):
    _needs_nid(user)
    if user.status not in (AccountStatus.PENDING_KYC, AccountStatus.ACTIVE):
        raise bad_request("kyc_not_allowed_in_state")
    await check_limit("kyc_submit", user.id.hex, SUBMITS_PER_HOUR, 3600)
    nid = normalize_nid(nid_number)
    if nid is None:
        raise bad_request("invalid_nid", "NID must be 10, 13 or 17 digits")
    if not re.search(r"\w", name_on_nid):
        raise bad_request("invalid_name")
    nid_idx = blind_index(nid)

    # one NID = one account per type (a person may back a delivery AND a shop account). Rejected submissions don't count.
    clash = (
        await db.execute(
            select(KycSubmission).where(
                KycSubmission.account_type == user.account_type, KycSubmission.nid_idx == nid_idx,
                KycSubmission.user_id != user.id, KycSubmission.status != KycStatus.REJECTED,
            )
        )
    ).first()
    if clash:
        await audit(db, "kyc.duplicate_nid_attempt", user, "user", user.id, request)
        await db.commit()
        raise conflict("nid_already_used", "This NID is already linked to another account.")
    mine = (
        await db.execute(select(KycSubmission).where(KycSubmission.user_id == user.id, KycSubmission.status.in_([KycStatus.SUBMITTED, KycStatus.APPROVED])))
    ).first()
    if mine:
        raise conflict("kyc_already_submitted")

    # every image is checked before the first one is written: a refused submission leaves nothing on disk
    images = [await read_nid_image(u) for u in (front, back, selfie) if u]
    keys: list[str] = []
    try:
        keys = [save_private_image(user.id, data, ext) for data, ext in images]
        sub = KycSubmission(
            user_id=user.id,
            account_type=user.account_type,
            nid_enc=encrypt_str(nid),
            nid_idx=nid_idx,
            name_on_nid=name_on_nid.strip(),
            dob_enc=encrypt_str(date_of_birth.isoformat()),
            front_key=keys[0],
            back_key=keys[1],
            selfie_key=keys[2] if selfie else None,
        )
        db.add(sub)
        await db.flush()  # the unique indexes decide races the checks above cannot see
        await audit(db, "kyc.submitted", user, "kyc", sub.id, request)
        await db.commit()
    except Exception as e:
        for key in keys:
            (Path(get_settings().storage_dir) / key).unlink(missing_ok=True)
        if isinstance(e, IntegrityError):
            mine = any(s in str(e.orig) for s in ("uq_kyc_live_user", "kyc_submissions.user_id"))
            raise (conflict("kyc_already_submitted") if mine else conflict("nid_already_used", "This NID is already linked to another account.")) from None
        raise
    return {"id": str(sub.id), "status": sub.status.value}


@router.get("/kyc/status")
async def kyc_status(db: DB, user: CurrentUser):
    _needs_nid(user)
    sub = (await db.execute(select(KycSubmission).where(KycSubmission.user_id == user.id).order_by(KycSubmission.created_at.desc()))).scalars().first()
    model, owner = (DeliveryProfile, DeliveryProfile.user_id) if user.account_type == AccountType.DELIVERY else (Shop, Shop.owner_id)
    row = (await db.execute(select(model).where(owner == user.id))).scalar_one_or_none()
    refused = row is not None and row.approval_status in (ApprovalStatus.REJECTED, ApprovalStatus.SUSPENDED)
    return {
        "approval_reason": row.reject_reason if refused else None,
        "account_status": user.status.value,
        "kyc_status": sub.status.value if sub else None,
        "reject_reason": sub.reject_reason if sub else None,
        "deadline": user.kyc_deadline,
    }
