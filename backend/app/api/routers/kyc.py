"""NID submission (user side) + role applications (delivery / shop)."""
import re
import uuid
from datetime import date

from fastapi import APIRouter, File, Form, Request, UploadFile
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from starlette.concurrency import run_in_threadpool

from app.core.deps import DB, CurrentUser, audit
from app.core.errors import bad_request, conflict
from app.core.images import check_decodable, read_image_upload
from app.core.ratelimit import check_limit
from app.core.security import blind_index, encrypt_str, normalize_nid
from app.core.storage import get_kyc_storage
from app.models import DeliveryProfile, KycSubmission, Shop, UserRole
from app.models.enums import AccountStatus, KycStatus, Role, RoleStatus
from app.schemas.api import DeliveryApplyIn, ShopApplyIn

router = APIRouter(tags=["kyc"])

SUBMITS_PER_HOUR = 10  # per account: also bounds how many NID numbers one account can probe for "already used"


async def read_nid_image(upload: UploadFile) -> tuple[bytes, str]:
    data, ext = await read_image_upload(upload)
    await run_in_threadpool(check_decodable, data)
    return data, ext


async def save_private_image(owner: uuid.UUID, data: bytes, ext: str) -> str:
    """Store outside any public path, under a random name."""
    key = f"kyc/{owner}/{uuid.uuid4().hex}{ext}"
    content_type = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}[ext]
    await get_kyc_storage().put(key, data, content_type)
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
    if user.status not in (AccountStatus.PENDING_KYC, AccountStatus.ACTIVE):
        raise bad_request("kyc_not_allowed_in_state")
    await check_limit("kyc_submit", user.id.hex, SUBMITS_PER_HOUR, 3600)
    nid = normalize_nid(nid_number)
    if nid is None:
        raise bad_request("invalid_nid", "NID must be 10, 13 or 17 digits")
    if not re.search(r"\w", name_on_nid):
        raise bad_request("invalid_name")
    nid_idx = blind_index(nid)

    # one NID = one account. Rejected submissions don't count.
    clash = (
        await db.execute(
            select(KycSubmission).where(
                KycSubmission.nid_idx == nid_idx, KycSubmission.user_id != user.id, KycSubmission.status != KycStatus.REJECTED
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
        for data, ext in images:
            keys.append(await save_private_image(user.id, data, ext))
        sub = KycSubmission(
            user_id=user.id,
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
            await get_kyc_storage().delete(key)
        if isinstance(e, IntegrityError):
            mine = any(s in str(e.orig) for s in ("uq_kyc_live_user", "kyc_submissions.user_id"))
            raise (conflict("kyc_already_submitted") if mine else conflict("nid_already_used", "This NID is already linked to another account.")) from None
        raise
    return {"id": str(sub.id), "status": sub.status.value}


@router.get("/kyc/status")
async def kyc_status(db: DB, user: CurrentUser):
    sub = (await db.execute(select(KycSubmission).where(KycSubmission.user_id == user.id).order_by(KycSubmission.created_at.desc()))).scalars().first()
    return {
        "account_status": user.status.value,
        "kyc_status": sub.status.value if sub else None,
        "reject_reason": sub.reject_reason if sub else None,
        "deadline": user.kyc_deadline,
    }


# ------------------------------------------------------------ role applications
async def _ensure_applicable(user, role: Role) -> UserRole | None:
    if user.status != AccountStatus.ACTIVE:
        raise bad_request("kyc_required", "Get your NID verified first")
    existing = next((r for r in user.roles if r.role == role), None)
    if existing and existing.status in (RoleStatus.PENDING, RoleStatus.APPROVED):
        raise conflict("already_applied")
    return existing


@router.post("/delivery/apply", status_code=201, tags=["delivery"])
async def apply_delivery(body: DeliveryApplyIn, db: DB, user: CurrentUser, request: Request):
    existing = await _ensure_applicable(user, Role.DELIVERY)
    dp = (await db.execute(select(DeliveryProfile).where(DeliveryProfile.user_id == user.id))).scalar_one_or_none()
    if dp is None:
        dp = DeliveryProfile(user_id=user.id, vehicle=body.vehicle, base_area_id=body.base_area_id, address=body.address.strip())
        db.add(dp)
    dp.vehicle, dp.base_area_id, dp.address = body.vehicle, body.base_area_id, body.address.strip()
    dp.service_area_ids = [str(a) for a in body.service_area_ids]
    if existing:
        existing.status = RoleStatus.PENDING
    else:
        user.roles.append(UserRole(role=Role.DELIVERY, status=RoleStatus.PENDING))
    await audit(db, "role.apply", user, "role", "delivery", request)
    return {"status": "pending"}


@router.post("/shops/apply", status_code=201, tags=["shop"])
async def apply_shop(body: ShopApplyIn, db: DB, user: CurrentUser, request: Request):
    existing = await _ensure_applicable(user, Role.SHOP)
    base = re.sub(r"[^a-z0-9]+", "-", body.name.lower()).strip("-") or "shop"
    slug = f"{base}-{uuid.uuid4().hex[:6]}"
    shop = (await db.execute(select(Shop).where(Shop.owner_id == user.id))).scalar_one_or_none()
    if shop is None:
        shop = Shop(owner_id=user.id, name=body.name.strip(), slug=slug, address=body.address.strip())
        db.add(shop)
    shop.name, shop.description, shop.address, shop.area_id = body.name.strip(), body.description, body.address.strip(), body.area_id
    shop.lat, shop.lng = body.lat, body.lng
    shop.trade_license_enc = encrypt_str(body.trade_license) if body.trade_license else None
    if existing:
        existing.status = RoleStatus.PENDING
    else:
        user.roles.append(UserRole(role=Role.SHOP, status=RoleStatus.PENDING))
    await audit(db, "role.apply", user, "role", "shop", request)
    return {"status": "pending"}
