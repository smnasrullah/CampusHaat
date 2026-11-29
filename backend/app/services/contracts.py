"""Contract workspace: milestones, delivery of work, acceptance, payment record, closing and disputes.

Status rules live in contract_state.py. Every change here writes, in one transaction: the new status, a
contract_events row, a system message in the contract chat (final: evidence in a dispute) and a notification.

Money: a milestone is paid directly between the two people. The platform only keeps the client's record and the
freelancer's confirmation. Nothing is posted to the ledger, which tracks money the platform itself holds
(docs/09, contract escrow decision).
"""
from __future__ import annotations

import logging
import uuid
from datetime import datetime
from decimal import Decimal

from fastapi import UploadFile
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import bad_request, forbidden, not_found
from app.core.files import CheckedFile, read_work_file
from app.core.ratelimit import check_limit
from app.core.storage import get_private_storage
from app.models import Contract, ContractEvent, Milestone, MilestoneSubmission, Posting, Review, User
from app.models.base import utcnow
from app.models.enums import ContractStatus as C
from app.models.enums import MilestonePayMethod, ReviewContext
from app.models.enums import MilestoneStatus as M
from app.services import chat, contract_state as st
from app.services import jobs
from app.services.common import notify

log = logging.getLogger("campushaat")

MAX_MILESTONES = 50
# english fallback of the chat system messages; the UI translates by code
_TEXT = {
    "milestone_proposed": "Milestone proposed: {title}",
    "milestone_accepted": "Milestone agreed: {title}",
    "milestone_cancelled": "Milestone cancelled: {title}",
    "work_submitted": "Work submitted: {title}",
    "revision_requested": "Revision requested: {title}",
    "work_approved": "Work approved: {title}",
    "payment_recorded": "Client recorded a payment: {title}",
    "payment_confirmed": "Freelancer confirmed the payment: {title}",
    "payment_not_received": "Freelancer reports the payment was not received: {title}",
    "completed": "Contract completed: {title}",
    "cancelled": "Contract cancelled: {title}",
    "disputed": "A dispute was opened: {title}",
    "dispute_withdrawn": "The dispute was withdrawn: {title}",
    "resolved_resume": "Admin closed the dispute; work continues: {title}",
    "resolved_complete": "Admin closed the dispute and completed the contract: {title}",
    "resolved_cancel": "Admin closed the dispute and cancelled the contract: {title}",
}


# ------------------------------------------------------------------ access
async def get_contract(db: AsyncSession, contract_id: uuid.UUID, user: User, *, lock: bool = False) -> tuple[Contract, str]:
    """(contract, the user's side). Anyone else gets the same 404 as for an unknown id."""
    stmt = select(Contract).where(Contract.id == contract_id)
    if lock and db.bind is not None and db.bind.dialect.name == "postgresql":
        # serialise every change to one contract, and re-read it even if this session already holds a copy
        stmt = stmt.with_for_update().execution_options(populate_existing=True)
    c = (await db.execute(stmt)).scalar_one_or_none()
    if c is None or user.id not in (c.client_id, c.freelancer_id):
        raise not_found("contract_not_found")
    return c, st.CLIENT if user.id == c.client_id else st.FREELANCER


async def _milestone(db: AsyncSession, contract: Contract, milestone_id: uuid.UUID) -> Milestone:
    m = (await db.execute(select(Milestone).where(Milestone.id == milestone_id, Milestone.contract_id == contract.id))).scalar_one_or_none()
    if m is None:
        raise not_found("milestone_not_found")
    return m


async def _milestones(db: AsyncSession, contract_id: uuid.UUID) -> list[Milestone]:
    return list((await db.execute(select(Milestone).where(Milestone.contract_id == contract_id).order_by(Milestone.created_at, Milestone.id))).scalars())


async def _record(db: AsyncSession, c: Contract, actor_id: uuid.UUID | None, action: str, m: Milestone | None = None, note: str | None = None) -> None:
    db.add(ContractEvent(contract_id=c.id, milestone_id=m.id if m else None, actor_id=actor_id, action=action, note=note))
    posting_title = (await db.execute(select(Posting.title).where(Posting.id == c.posting_id))).scalar_one()
    title = m.title if m else posting_title
    conv = await chat.ensure_contract_conversation(db, c, posting_title)
    await chat.system_message(db, conv, f"contract.{action}", _TEXT[action].format(title=title), title=title)
    for uid in {c.client_id, c.freelancer_id} - {actor_id}:
        await notify(db, uid, "contract_update", contract_id=c.id, title=posting_title, action=action)


def _move(c: Contract, m: Milestone, to: M, side: str) -> None:
    st.check_milestone(c.status, m.status, to, side)
    m.status = to


# ------------------------------------------------------------------ milestones
async def propose_milestone(
    db: AsyncSession, contract_id: uuid.UUID, user: User, title: str, description: str | None, amount: Decimal, due_date: datetime | None
) -> Contract:
    c, _ = await get_contract(db, contract_id, user, lock=True)
    if c.status != C.ACTIVE:
        raise bad_request("contract_not_active")
    count = (await db.execute(select(func.count()).select_from(Milestone).where(Milestone.contract_id == c.id))).scalar_one()
    if count >= MAX_MILESTONES:
        raise bad_request("too_many_milestones")
    m = Milestone(contract_id=c.id, title=title.strip(), description=description, amount=amount, due_date=due_date, proposed_by=user.id, status=M.PROPOSED)
    db.add(m)
    await db.flush()
    await _record(db, c, user.id, "milestone_proposed", m)
    return c


async def accept_milestone(db: AsyncSession, contract_id: uuid.UUID, milestone_id: uuid.UUID, user: User) -> Contract:
    c, side = await get_contract(db, contract_id, user, lock=True)
    m = await _milestone(db, c, milestone_id)
    if m.proposed_by == user.id:
        raise forbidden("cannot_accept_own_milestone")
    _move(c, m, M.PENDING, side)
    await _record(db, c, user.id, "milestone_accepted", m)
    return c


async def cancel_milestone(db: AsyncSession, contract_id: uuid.UUID, milestone_id: uuid.UUID, user: User) -> Contract:
    c, side = await get_contract(db, contract_id, user, lock=True)
    m = await _milestone(db, c, milestone_id)
    _move(c, m, M.CANCELLED, side)
    await _record(db, c, user.id, "milestone_cancelled", m)
    return c


# ------------------------------------------------------------------ delivery
async def submit_work(db: AsyncSession, contract_id: uuid.UUID, milestone_id: uuid.UUID, user: User, note: str, uploads: list[UploadFile]) -> Contract:
    s = get_settings()
    # reject outsiders and wrong states before reading any upload
    c, side = await get_contract(db, contract_id, user)
    m = await _milestone(db, c, milestone_id)
    st.check_milestone(c.status, m.status, M.SUBMITTED, side)
    note = note.strip()
    if not note and not uploads:
        raise bad_request("empty_submission")
    if len(uploads) > s.work_files_per_submission:
        raise bad_request("too_many_files")
    await check_limit("work_submit", user.id.hex, s.work_submissions_per_hour, 3600)
    files: list[CheckedFile] = [await read_work_file(u, s.work_file_max_bytes) for u in uploads]

    c, side = await get_contract(db, contract_id, user, lock=True)
    await db.refresh(m)
    _move(c, m, M.SUBMITTED, side)
    storage = get_private_storage()
    stored: list[dict] = []
    try:
        for f in files:
            key = f"work/{c.id.hex}/{uuid.uuid4().hex}.{f.ext}"  # never derived from the uploaded name
            await storage.put(key, f.data, "application/octet-stream")
            stored.append({"key": key, "name": f.name, "size": len(f.data)})
        db.add(MilestoneSubmission(milestone_id=m.id, author_id=user.id, note=note, files=stored))
        await _record(db, c, user.id, "work_submitted", m)
        await db.commit()
    except Exception:
        for item in stored:
            try:
                await storage.delete(item["key"])
            except Exception:  # noqa: BLE001 - an orphan file must not hide the real error
                log.exception("could not delete stored file %s", item["key"])
        raise
    return c


async def work_file(db: AsyncSession, contract: Contract, submission_id: uuid.UUID, index: int):
    """(file record, byte stream). The caller has already checked who may see this contract."""
    sub = (
        await db.execute(
            select(MilestoneSubmission)
            .join(Milestone, Milestone.id == MilestoneSubmission.milestone_id)
            .where(MilestoneSubmission.id == submission_id, Milestone.contract_id == contract.id)
        )
    ).scalar_one_or_none()
    if sub is None or not 0 <= index < len(sub.files):
        raise not_found("file_not_found")
    item = sub.files[index]
    try:
        return item, await get_private_storage().get_stream(item["key"])
    except FileNotFoundError as e:
        raise not_found("file_not_found") from e


async def request_revision(db: AsyncSession, contract_id: uuid.UUID, milestone_id: uuid.UUID, user: User, note: str) -> Contract:
    c, side = await get_contract(db, contract_id, user, lock=True)
    m = await _milestone(db, c, milestone_id)
    _move(c, m, M.REVISION_REQUESTED, side)
    await _record(db, c, user.id, "revision_requested", m, note)
    return c


async def approve_work(db: AsyncSession, contract_id: uuid.UUID, milestone_id: uuid.UUID, user: User) -> Contract:
    c, side = await get_contract(db, contract_id, user, lock=True)
    m = await _milestone(db, c, milestone_id)
    if m.status != M.SUBMITTED:  # PAID -> APPROVED is the freelancer's "not received", never an approval
        raise bad_request("invalid_milestone_transition")
    _move(c, m, M.APPROVED, side)
    m.approved_at = utcnow()
    await _record(db, c, user.id, "work_approved", m)
    return c


# ------------------------------------------------------------------ payment record
async def mark_paid(db: AsyncSession, contract_id: uuid.UUID, milestone_id: uuid.UUID, user: User, method: MilestonePayMethod, trx_id: str | None) -> Contract:
    c, side = await get_contract(db, contract_id, user, lock=True)
    m = await _milestone(db, c, milestone_id)
    trx = (trx_id or "").strip().upper() or None
    if method in (MilestonePayMethod.BKASH, MilestonePayMethod.NAGAD) and not trx:
        raise bad_request("trx_required")
    _move(c, m, M.PAID, side)
    # not claimed in trx_ids: this is a private record, and claiming it would let anyone block a real payment's TrxID
    m.paid_method, m.paid_trx_id, m.paid_at, m.payment_confirmed_at = method, trx, utcnow(), None
    await _record(db, c, user.id, "payment_recorded", m, method.value)
    return c


async def confirm_payment(db: AsyncSession, contract_id: uuid.UUID, milestone_id: uuid.UUID, user: User) -> Contract:
    c, side = await get_contract(db, contract_id, user, lock=True)
    m = await _milestone(db, c, milestone_id)
    if side != st.FREELANCER:
        raise forbidden("not_allowed_for_actor")
    if c.status == C.DISPUTED:
        raise bad_request("contract_not_active")
    if m.status != M.PAID or m.payment_confirmed_at is not None:
        raise bad_request("invalid_milestone_transition")
    m.payment_confirmed_at = utcnow()
    await _record(db, c, user.id, "payment_confirmed", m)
    return c


async def payment_not_received(db: AsyncSession, contract_id: uuid.UUID, milestone_id: uuid.UUID, user: User, note: str) -> Contract:
    c, side = await get_contract(db, contract_id, user, lock=True)
    m = await _milestone(db, c, milestone_id)
    if m.status != M.PAID or m.payment_confirmed_at is not None:
        raise bad_request("invalid_milestone_transition")
    _move(c, m, M.APPROVED, side)
    m.paid_method = m.paid_trx_id = m.paid_at = None
    await _record(db, c, user.id, "payment_not_received", m, note)
    return c


# ------------------------------------------------------------------ the contract itself
def can_close(milestones: list[Milestone]) -> bool:
    live = [m for m in milestones if m.status != M.CANCELLED]
    return bool(live) and all(m.status == M.PAID and m.payment_confirmed_at is not None for m in live)


async def can_cancel(db: AsyncSession, contract_id: uuid.UUID) -> bool:
    """Only while nothing has ever been handed in; after that it takes a dispute."""
    handed_in = await db.execute(
        select(MilestoneSubmission.id).join(Milestone, Milestone.id == MilestoneSubmission.milestone_id).where(Milestone.contract_id == contract_id).limit(1)
    )
    return handed_in.first() is None


async def _end(db: AsyncSession, c: Contract, to: C) -> None:
    c.status = to
    c.closed_at = utcnow()
    for m in await _milestones(db, c.id):
        if m.status in st.OPEN_MILESTONES:
            m.status = M.CANCELLED
    await db.flush()
    posting = (await db.execute(select(Posting).where(Posting.id == c.posting_id))).scalar_one()
    await jobs.sync_status(db, posting)


async def close_contract(db: AsyncSession, contract_id: uuid.UUID, user: User) -> Contract:
    c, side = await get_contract(db, contract_id, user, lock=True)
    st.check_contract(c.status, C.COMPLETED, side)
    if not can_close(await _milestones(db, c.id)):
        raise bad_request("contract_not_closable")
    await _end(db, c, C.COMPLETED)
    await _record(db, c, user.id, "completed")
    return c


async def cancel_contract(db: AsyncSession, contract_id: uuid.UUID, user: User, reason: str) -> Contract:
    c, side = await get_contract(db, contract_id, user, lock=True)
    st.check_contract(c.status, C.CANCELLED, side)
    if not await can_cancel(db, c.id):
        raise bad_request("contract_has_work")
    await _end(db, c, C.CANCELLED)
    await _record(db, c, user.id, "cancelled", note=reason)
    return c


async def open_dispute(db: AsyncSession, contract_id: uuid.UUID, user: User, reason: str) -> Contract:
    c, side = await get_contract(db, contract_id, user, lock=True)
    st.check_contract(c.status, C.DISPUTED, side)
    c.status, c.disputed_at, c.disputed_by, c.dispute_reason, c.resolution_note = C.DISPUTED, utcnow(), user.id, reason, None
    await _record(db, c, user.id, "disputed", note=reason)
    return c


async def withdraw_dispute(db: AsyncSession, contract_id: uuid.UUID, user: User) -> Contract:
    c, side = await get_contract(db, contract_id, user, lock=True)
    st.check_contract(c.status, C.ACTIVE, side)
    if c.disputed_by != user.id:
        raise forbidden("not_your_dispute")
    c.status = C.ACTIVE
    await _record(db, c, user.id, "dispute_withdrawn")
    return c


async def admin_contract(db: AsyncSession, contract_id: uuid.UUID, *, lock: bool = False) -> Contract:
    """Admins may open only contracts that were disputed at some point (data minimisation)."""
    stmt = select(Contract).where(Contract.id == contract_id)
    if lock and db.bind is not None and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update().execution_options(populate_existing=True)
    c = (await db.execute(stmt)).scalar_one_or_none()
    if c is None or c.disputed_at is None:
        raise not_found("contract_not_found")
    return c


async def resolve_dispute(db: AsyncSession, contract_id: uuid.UUID, admin: User, outcome: str, note: str) -> Contract:
    c = await admin_contract(db, contract_id, lock=True)
    if admin.id in (c.client_id, c.freelancer_id):
        raise forbidden("cannot_resolve_own_dispute")
    to = {"resume": C.ACTIVE, "complete": C.COMPLETED, "cancel": C.CANCELLED}[outcome]
    if c.status != C.DISPUTED:  # an admin acts on open disputes only
        raise bad_request("invalid_contract_transition")
    st.check_contract(c.status, to, st.ADMIN)
    c.resolution_note = note
    if to == C.ACTIVE:
        c.status = to
    else:
        await _end(db, c, to)  # approved milestones stay payable
    await _record(db, c, admin.id, f"resolved_{outcome}", note=note)
    return c


# ------------------------------------------------------------------ views
async def summaries(db: AsyncSession, contracts: list[Contract]) -> list[dict]:
    """List rows with names and milestone counts, in a fixed number of queries."""
    if not contracts:
        return []
    ids = [c.id for c in contracts]
    titles = dict((await db.execute(select(Posting.id, Posting.title).where(Posting.id.in_([c.posting_id for c in contracts])))).all())
    people = {c.client_id for c in contracts} | {c.freelancer_id for c in contracts}
    names = dict((await db.execute(select(User.id, User.full_name).where(User.id.in_(people)))).all())
    counts: dict[uuid.UUID, dict[str, int]] = {}
    rows = await db.execute(select(Milestone.contract_id, Milestone.status, func.count()).where(Milestone.contract_id.in_(ids)).group_by(Milestone.contract_id, Milestone.status))
    for cid, status, n in rows.all():
        counts.setdefault(cid, {})[status.value] = n
    return [
        {
            **{k: getattr(c, k) for k in ("id", "posting_id", "client_id", "freelancer_id", "amount", "status", "created_at")},
            "title": titles[c.posting_id], "client_name": names[c.client_id], "freelancer_name": names[c.freelancer_id],
            "milestones": counts.get(c.id, {}),
        }
        for c in contracts
    ]


async def my_contracts(db: AsyncSession, user: User, status: C | None) -> list[dict]:
    stmt = select(Contract).where(or_(Contract.client_id == user.id, Contract.freelancer_id == user.id)).order_by(Contract.created_at.desc())
    if status:
        stmt = stmt.where(Contract.status == status)
    return await summaries(db, list((await db.execute(stmt)).scalars()))


async def workspace(db: AsyncSession, c: Contract, user: User | None) -> dict:
    """Everything the workspace page shows. `user` is None for the admin's read-only view."""
    base = (await summaries(db, [c]))[0]
    milestones = await _milestones(db, c.id)
    subs = (
        await db.execute(
            select(MilestoneSubmission).where(MilestoneSubmission.milestone_id.in_([m.id for m in milestones])).order_by(MilestoneSubmission.created_at)
        )
    ).scalars().all()
    events = (await db.execute(select(ContractEvent).where(ContractEvent.contract_id == c.id).order_by(ContractEvent.created_at, ContractEvent.id))).scalars().all()
    reviews = (
        await db.execute(select(Review).where(Review.context == ReviewContext.CONTRACT, Review.context_id == c.id).order_by(Review.created_at))
    ).scalars().all()
    side = None if user is None else (st.CLIENT if user.id == c.client_id else st.FREELANCER)
    conversation_id = None
    if user is not None:
        conversation_id = (await chat.ensure_contract_conversation(db, c, base["title"])).id  # contracts older than chat
    live = [m for m in milestones if m.status != M.CANCELLED]
    names = {c.client_id: base["client_name"], c.freelancer_id: base["freelancer_name"]}

    def actor(uid: uuid.UUID | None) -> str | None:
        if uid is None:
            return None
        return st.CLIENT if uid == c.client_id else st.FREELANCER if uid == c.freelancer_id else st.ADMIN

    return {
        **base,
        "my_role": side,
        "conversation_id": conversation_id,
        "closed_at": c.closed_at,
        "dispute": None if c.disputed_at is None else {
            "opened_at": c.disputed_at, "opened_by": actor(c.disputed_by), "reason": c.dispute_reason, "resolution_note": c.resolution_note,
            "mine": user is not None and c.disputed_by == user.id,
        },
        "agreed_total": sum((m.amount for m in live if m.status != M.PROPOSED), Decimal("0.00")),
        "paid_total": sum((m.amount for m in live if m.status == M.PAID and m.payment_confirmed_at is not None), Decimal("0.00")),
        "can_close": side == st.CLIENT and c.status == C.ACTIVE and can_close(milestones),
        "can_cancel": side is not None and c.status == C.ACTIVE and await can_cancel(db, c.id),
        "milestone_list": [
            {
                **{k: getattr(m, k) for k in ("id", "title", "description", "amount", "due_date", "status", "approved_at", "paid_method", "paid_trx_id", "paid_at", "payment_confirmed_at")},
                "proposed_by": actor(m.proposed_by),
                "submissions": [
                    {"id": s.id, "note": s.note, "created_at": s.created_at, "files": [{"name": f["name"], "size": f["size"]} for f in s.files]}
                    for s in subs if s.milestone_id == m.id
                ],
            }
            for m in milestones
        ],
        "events": [{"action": e.action, "actor": actor(e.actor_id), "milestone_id": e.milestone_id, "note": e.note, "created_at": e.created_at} for e in events],
        "reviews": [
            {"rating": r.rating, "comment": r.comment, "reviewer_name": names.get(r.reviewer_id), "mine": user is not None and r.reviewer_id == user.id, "created_at": r.created_at}
            for r in reviews
        ],
    }
