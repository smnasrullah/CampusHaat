"""What a person may do to their own account (Phase 23-1): photo, university, deactivate, ask for deletion.

Deactivating is reversible: listings are hidden, every device is signed out, and the next sign-in brings it back.
Deleting is a request to the admins (what must be kept, and for how long, is still open: docs/09). Both are refused
while somebody else is waiting on this account: orders, contracts, open job posts or money.
"""
from __future__ import annotations

import uuid
from datetime import timedelta

from fastapi import Request, UploadFile
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.core.deps import audit
from app.core.errors import bad_request, conflict, forbidden
from app.core.images import read_image_upload, reencode
from app.core.security import verify_password
from app.core.storage import get_storage
from app.models import Contract, Institution, Listing, Order, Posting, Refund, User
from app.models.base import utcnow
from app.models.enums import AccountStatus, ContractStatus, LedgerAccountKind as K, ListingStatus, PostStatus, RefundStatus, SupportReportCategory
from app.services import ledger, support_reports
from app.services.accounts import is_locked, lock_user, register_failure, require_step_up, revoke_all
from app.services.listing_images import remove_files
from app.services.order_state import TERMINAL

INSTITUTION_EVERY = timedelta(days=30)


# ------------------------------------------------------------------- photo
def _has_profile(user: User) -> None:
    if user.profile is None:  # admins have none: nobody would see a photo
        raise forbidden("account_type_forbidden")


async def set_avatar(db: AsyncSession, user: User, upload: UploadFile) -> None:
    """Stored re-encoded (no EXIF, no payload) under a random address that says nothing about whose it is. Commits."""
    _has_profile(user)
    data, _ = await read_image_upload(upload)
    encoded = await run_in_threadpool(reencode, data)
    old, key = user.profile.avatar_key, f"avatars/{uuid.uuid4().hex}/{uuid.uuid4().hex}.webp"
    storage = get_storage()
    try:
        await storage.put(key, encoded.thumb, "image/webp")
        user.profile.avatar_key = key
        await db.commit()
    except Exception:
        await remove_files([key])
        raise
    if old:
        await remove_files([old])


async def remove_avatar(db: AsyncSession, user: User) -> None:
    _has_profile(user)
    old, user.profile.avatar_key = user.profile.avatar_key, None
    await db.commit()
    if old:
        await remove_files([old])


# -------------------------------------------------------------- university
async def set_institution(db: AsyncSession, user: User, institution_id: uuid.UUID, request: Request) -> None:
    """It decides which university-only posts a person sees, so it moves at most once in 30 days, and is audited."""
    if user.profile.institution_id == institution_id:
        return
    if await db.get(Institution, institution_id) is None:
        raise bad_request("unknown_institution")
    last = user.profile.institution_changed_at
    if last is not None and utcnow() - last < INSTITUTION_EVERY:
        raise bad_request("institution_change_too_soon")
    user.profile.institution_id, user.profile.institution_changed_at = institution_id, utcnow()
    await audit(db, "profile.institution_change", user, "user", user.id, request)


# ----------------------------------------------------------------- leaving
async def open_business(db: AsyncSession, user: User) -> list[str]:
    """What still ties somebody else to this account."""

    async def any_row(stmt) -> bool:
        return (await db.execute(stmt.limit(1))).first() is not None

    found = []
    if await any_row(select(Order.id).where(or_(Order.buyer_id == user.id, Order.seller_id == user.id), Order.status.notin_(list(TERMINAL)))):
        found.append("orders")
    party = or_(Contract.client_id == user.id, Contract.freelancer_id == user.id)
    if await any_row(select(Contract.id).where(party, Contract.status.in_([ContractStatus.ACTIVE, ContractStatus.DISPUTED]))):
        found.append("contracts")
    if await any_row(select(Posting.id).where(Posting.poster_id == user.id, Posting.status == PostStatus.OPEN)):
        found.append("posts")
    owed = await ledger.balance(db, K.SELLER_PAYABLE, user.id) + await ledger.balance(db, K.COURIER_PAYABLE, user.id)
    refund = select(Refund.id).join(Order, Order.id == Refund.order_id).where(
        Order.buyer_id == user.id, Refund.status.in_([RefundStatus.PENDING_APPROVAL, RefundStatus.APPROVED])
    )
    if owed > 0 or await any_row(refund):
        found.append("money")
    return found


async def _prove_owner(db: AsyncSession, user: User, password: str, method: str, code: str, request: Request) -> User:
    """Password, then nothing left open, then a fresh code (so a refusal does not use the code up)."""
    user = await lock_user(db, user.id)
    if is_locked(user) or not verify_password(password, user.password_hash):
        if not is_locked(user):
            await register_failure(db, user)
        raise forbidden("invalid_credentials")
    if found := await open_business(db, user):
        raise conflict("account_has_open_business", ", ".join(found))
    return await require_step_up(db, user, method, code, request, "auth.step_up_failed")


async def deactivate(db: AsyncSession, user: User, password: str, method: str, code: str, request: Request) -> None:
    user = await _prove_owner(db, user, password, method, code, request)
    # sold-out listings name the seller too
    rows = (await db.execute(select(Listing).where(Listing.seller_id == user.id, Listing.status.in_([ListingStatus.ACTIVE, ListingStatus.SOLD])))).scalars()
    for row in rows:
        row.status, row.hidden_with_account = ListingStatus.PAUSED, True
    user.status = AccountStatus.DEACTIVATED
    await audit(db, "account.deactivate", user, "user", user.id, request)
    await revoke_all(db, user.id, "deactivated")


async def reactivate(db: AsyncSession, user: User, request: Request) -> None:
    """A successful sign-in. Only what deactivating hid comes back."""
    user.status = AccountStatus.ACTIVE
    for row in (await db.execute(select(Listing).where(Listing.seller_id == user.id, Listing.hidden_with_account))).scalars():
        row.hidden_with_account = False
        if row.status == ListingStatus.PAUSED:  # not one an admin took down meanwhile
            row.status = ListingStatus.ACTIVE if row.quantity > 0 else ListingStatus.SOLD
    await audit(db, "account.reactivate", user, "user", user.id, request)


async def request_deletion(db: AsyncSession, user: User, password: str, method: str, code: str, request: Request) -> None:
    user = await _prove_owner(db, user, password, method, code, request)
    report = await support_reports.create(db, user, SupportReportCategory.ACCOUNT, "Please delete my account.", None, None)
    await audit(db, "account.delete_request", user, "support_report", report.id, request)
