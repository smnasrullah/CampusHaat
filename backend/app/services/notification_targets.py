"""Where a notification leads: the target registry.

A notification stores a target KIND and an optional entity id, never a URL. Only the kinds in `REGISTRY` exist; each
knows its route (always a path of this app, built here from a fixed template and a UUID) and who may open it. So a
notification can never point outside the site or at a page its reader cannot see: `notify()` refuses an unknown kind or
a malformed id, and opening one re-checks access (`resolve`), answering "no longer available" when the thing is gone
or the reader lost access.
"""
from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.models import ConversationMember, Notification, User
from app.models.enums import AccountType

HOME = {AccountType.USER: "/app", AccountType.DELIVERY: "/delivery", AccountType.SHOP: "/shop", AccountType.ADMIN: "/admin"}
LISTINGS = {AccountType.USER: "/app/listings", AccountType.SHOP: "/shop/listings"}
# a courier reads these in their own console
COURIER_ROUTES = {"order": "/delivery/jobs/{id}", "wallet": "/delivery/earnings"}
# so does a shop
SHOP_ROUTES = {"order": "/shop/orders/{id}"}
OWN_ROUTES = {AccountType.DELIVERY: COURIER_ROUTES, AccountType.SHOP: SHOP_ROUTES}

Check = Callable[[AsyncSession, User, uuid.UUID | None], Awaitable[bool]]


async def _anyone(db: AsyncSession, user: User, _id: uuid.UUID | None) -> bool:
    return True


async def _admin(db: AsyncSession, user: User, _id: uuid.UUID | None) -> bool:
    return user.account_type == AccountType.ADMIN


async def _console(db: AsyncSession, user: User, _id: uuid.UUID | None) -> bool:
    return user.account_type in (AccountType.DELIVERY, AccountType.SHOP)


async def _courier(db: AsyncSession, user: User, _id: uuid.UUID | None) -> bool:
    return user.account_type == AccountType.DELIVERY


async def _order(db: AsyncSession, user: User, oid: uuid.UUID | None) -> bool:
    from app.models import Order
    from app.services import order_service

    order = (await db.execute(select(Order).where(Order.id == oid))).scalar_one_or_none()
    if order is None:
        return False
    try:
        order_service.actor_for(order, user)  # buyer, seller, assigned courier or admin
    except AppError:
        return False
    return True


async def _contract(db: AsyncSession, user: User, cid: uuid.UUID | None) -> bool:
    from app.models import Contract

    c = (await db.execute(select(Contract).where(Contract.id == cid))).scalar_one_or_none()
    return c is not None and (user.id in (c.client_id, c.freelancer_id) or user.account_type == AccountType.ADMIN)


async def _posting(db: AsyncSession, user: User, pid: uuid.UUID | None) -> bool:
    from app.services import jobs

    try:
        await jobs.visible_posting(db, pid, user)  # type: ignore[arg-type]
    except AppError:
        return False
    return True


async def _conversation(db: AsyncSession, user: User, cid: uuid.UUID | None) -> bool:
    m = (await db.execute(select(ConversationMember.id).where(ConversationMember.conversation_id == cid, ConversationMember.user_id == user.id))).first()
    return m is not None


async def _listing(db: AsyncSession, user: User, lid: uuid.UUID | None) -> bool:
    from app.models import Listing

    return (await db.execute(select(Listing.id).where(Listing.id == lid, Listing.seller_id == user.id))).first() is not None


async def _my_posting(db: AsyncSession, user: User, pid: uuid.UUID | None) -> bool:
    from app.models import Posting

    return (await db.execute(select(Posting.id).where(Posting.id == pid, Posting.poster_id == user.id))).first() is not None


async def _my_proposal(db: AsyncSession, user: User, pid: uuid.UUID | None) -> bool:
    """`pid` is the posting I applied to."""
    from app.models import Proposal

    return (await db.execute(select(Proposal.id).where(Proposal.posting_id == pid, Proposal.freelancer_id == user.id))).first() is not None


async def _review_of_me(db: AsyncSession, user: User, rid: uuid.UUID | None) -> bool:
    from app.models import Review

    return (await db.execute(select(Review.id).where(Review.id == rid, Review.reviewee_id == user.id))).first() is not None


@dataclass(frozen=True)
class Target:
    route: str  # "{id}" is replaced by the entity id; "{home}" / "{listings}" by the reader's own page. "#x" is the part of the page.
    check: Check
    needs_id: bool = False


REGISTRY: dict[str, Target] = {
    "home": Target("{home}", _anyone),
    "order": Target("/app/orders/{id}", _order, needs_id=True),
    "contract": Target("/app/contracts/{id}", _contract, needs_id=True),
    "posting": Target("/jobs/{id}", _posting, needs_id=True),
    "conversation": Target("/app/messages?c={id}", _conversation, needs_id=True),
    "listing": Target("{listings}?item={id}", _listing, needs_id=True),
    "order_offers": Target("/app/orders/{id}#offers", _order, needs_id=True),
    "proposals_received": Target("/jobs/{id}#proposals", _my_posting, needs_id=True),
    # in the two below the id says which row of the list to point at, and is access-checked like any other
    "proposal_sent": Target("/app/proposals?item={id}", _my_proposal, needs_id=True),
    "review_received": Target("/app/reviews?tab=received&item={id}", _review_of_me, needs_id=True),
    "contract_reviews": Target("/app/contracts/{id}#reviews", _contract, needs_id=True),
    "wallet": Target("/app/wallet", _anyone),
    "delivery_requests": Target("/delivery/requests", _courier),
    "delivery_rules": Target("/delivery/rules", _courier),
    "delivery_availability": Target("/delivery/availability", _courier),
    "kyc": Target("/app/kyc", _anyone),
    "console": Target("{home}", _console),
    "security": Target("/app/settings/security", _anyone),
    "add_email_method": Target("/app/settings/security?add=email_otp", _anyone),
    "admin_recovery": Target("/admin/recovery", _admin),
    "admin_email_claims": Target("/admin/email-claims", _admin),
    "admin_payouts": Target("/admin/payouts", _admin),
}

_WALLET = {"payout_paid", "payout_failed", "payout_account_changed", "earning_released"}
_ADMIN = {
    "recovery_pending": "admin_recovery", "recovery_cancelled": "admin_recovery", "email_claim_pending": "admin_email_claims",
    "payout_reversed": "admin_payouts",
}


def _uuid(v: object) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(v))
    except (ValueError, TypeError, AttributeError):
        return None


def target_for(type_: str, payload: dict) -> tuple[str, uuid.UUID | None]:
    """The default target of a notification type, from the ids in its payload. Unknown or missing ids lead home."""
    if type_ in _WALLET:
        return "wallet", None
    if type_ in _ADMIN:
        return _ADMIN[type_], None
    if type_.startswith("kyc_"):
        return "kyc", None
    if type_ in ("role_approved", "role_rejected") and payload.get("role") in ("delivery", "shop"):
        return "console", None
    if type_ == "email_claim_filed":
        return "add_email_method", None
    if type_ == "recovery_approved":
        return "security", None
    if type_ in ("message", "message_request") and (cid := _uuid(payload.get("conversation_id"))):
        return "conversation", cid
    by_type = {"delivery_offer": ("order_offers", "order_id"), "proposal_new": ("proposals_received", "posting_id"), "proposal_rejected": ("proposal_sent", "posting_id")}
    if type_ in by_type:
        kind, key = by_type[type_]
        if eid := _uuid(payload.get(key)):
            return kind, eid
    for key, kind in (("listing_id", "listing"), ("order_id", "order"), ("contract_id", "contract"), ("posting_id", "posting")):
        if eid := _uuid(payload.get(key)):
            return kind, eid
    return "home", None


def check_target(kind: str, target_id: uuid.UUID | None) -> None:
    """Only registered kinds, with a UUID exactly when the kind needs one. A programming error otherwise."""
    t = REGISTRY.get(kind)
    if t is None:
        raise ValueError(f"unknown notification target kind: {kind!r}")
    if t.needs_id != (target_id is not None) or (target_id is not None and not isinstance(target_id, uuid.UUID)):
        raise ValueError(f"notification target {kind!r} needs_id={t.needs_id}")


def route_of(kind: str, target_id: uuid.UUID | None, account_type: AccountType) -> str:
    """The path in this app. A row with a kind no longer registered (an old version) leads home."""
    t = REGISTRY.get(kind)
    if t is None or (t.needs_id and target_id is None):
        return HOME[account_type]
    route = OWN_ROUTES.get(account_type, {}).get(kind, t.route)
    path = route.replace("{home}", HOME[account_type]).replace("{listings}", LISTINGS.get(account_type, HOME[account_type])).replace("{id}", str(target_id) if target_id else "")
    assert path.startswith("/") and not path.startswith("//")  # noqa: S101  same-origin, always
    return path


async def resolve(db: AsyncSession, note: Notification, user: User) -> str | None:
    """The route if the reader may still open the target; None if it is gone or they lost access."""
    t = REGISTRY.get(note.target_kind)
    if t is None or (t.needs_id and note.target_id is None):
        return None
    if not await t.check(db, user, note.target_id):
        return None
    return route_of(note.target_kind, note.target_id, user.account_type)


def build(user_id: uuid.UUID, type_: str, payload: dict[str, str], target: tuple[str, uuid.UUID | None] | None = None) -> Notification:
    """A notification row with its target checked against the registry. Every writer goes through here."""
    kind, tid = target if target is not None else target_for(type_, payload)
    check_target(kind, tid)
    return Notification(id=uuid.uuid4(), user_id=user_id, type=type_, payload=payload, target_kind=kind, target_id=tid)
