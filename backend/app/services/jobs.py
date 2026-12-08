"""Job posts, invitations, proposals, hiring, saved searches and skill suggestions.
What happens after hiring (milestones, delivery, payment record, disputes) is services/contracts.py."""
from __future__ import annotations

import uuid
from collections import Counter

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.errors import bad_request, forbidden, not_found
from app.core.ratelimit import check_limit
from app.core.security import blind_index, decrypt_str, encrypt_str, normalize_email
from app.models import Contract, Posting, PostingInvite, Proposal, SavedSearch, User, UserBlock
from app.models.enums import AccountStatus, AccountType, ContractStatus, PostStatus, ProposalStatus, Visibility
from app.schemas.api import InviteIn, PostingIn, ProposalIn
from app.services import chat, postings
from app.services.common import notify

OPEN_PROPOSALS = (ProposalStatus.SUBMITTED, ProposalStatus.SHORTLISTED)
MAX_INVITES = 50
MAX_SAVED_SEARCHES = 20
SKILL_SAMPLE = 1000  # newest public posts the suggestions are drawn from


def _locked(db: AsyncSession, stmt):
    if db.bind is not None and db.bind.dialect.name == "postgresql":
        return stmt.with_for_update().execution_options(populate_existing=True)
    return stmt


async def visible_posting(db: AsyncSession, posting_id: uuid.UUID, user: User) -> Posting:
    p = (await db.execute(select(Posting).where(Posting.id == posting_id))).scalar_one_or_none()
    if p is None or not postings.may_read(p, user):
        raise not_found("posting_not_found")  # don't reveal that a private post exists
    return p


async def own_posting(db: AsyncSession, posting_id: uuid.UUID, user: User, *, lock: bool = False) -> Posting:
    stmt = select(Posting).where(Posting.id == posting_id)
    p = (await db.execute(_locked(db, stmt) if lock else stmt)).scalar_one_or_none()
    if p is None or not postings.can_see(p, user):
        raise not_found("posting_not_found")
    if p.poster_id != user.id:
        raise forbidden("not_your_posting")
    return p


# ------------------------------------------------------------------ invitations
def mask_email(email: str) -> str:
    local, _, domain = email.partition("@")
    return f"{local[:2]}***@{domain}"


async def _blocked_pair(db: AsyncSession, a: uuid.UUID, b: uuid.UUID) -> bool:
    mine, theirs = await chat.blocks_of(db, a)
    return b in mine | theirs


async def find_by_username(db: AsyncSession, viewer: User, username: str) -> User:
    """An active account by its public handle. Blocked pairs look the same as unknown names."""
    await check_limit("username_lookup", viewer.id.hex, 60, 60)
    u = (
        await db.execute(
            select(User).where(
                User.username == username.strip().lstrip("@").lower(), User.account_type == AccountType.USER, User.status == AccountStatus.ACTIVE
            )
        )
    ).scalar_one_or_none()
    if u is None or await _blocked_pair(db, viewer.id, u.id):
        raise not_found("user_not_found")
    return u


async def invite(db: AsyncSession, posting: Posting, poster: User, invites: list[InviteIn]) -> None:
    """Add invitations and notify the people who can now see the post. Inviting by email answers the same whether or
    not that address has an account, so it cannot be used to find out who is registered."""
    if posting.status != PostStatus.OPEN:
        raise bad_request("posting_closed")
    for item in invites:
        await check_limit("job_invite", poster.id.hex, get_settings().job_invites_per_hour, 3600)
        target: User | None
        row: PostingInvite
        if item.username:
            target = await find_by_username(db, poster, item.username)
            if target.id == poster.id:
                raise bad_request("cannot_invite_self")
            if any(i.user_id == target.id for i in posting.invites):
                continue
            row = PostingInvite(posting_id=posting.id, user_id=target.id)
        else:
            email = normalize_email(str(item.email))
            idx = blind_index(email)
            if idx == poster.email_idx or any(i.email_idx == idx for i in posting.invites):
                continue
            row = PostingInvite(posting_id=posting.id, email_idx=idx, email_hint_enc=encrypt_str(mask_email(str(item.email).strip().lower())))
            # jobs are for user accounts: the same address may also hold a delivery / shop account, never invited
            invitee = select(User).where(User.account_type == AccountType.USER, User.email_idx == idx, User.status == AccountStatus.ACTIVE)
            target = (await db.execute(invitee)).scalar_one_or_none()
            if target is not None and await _blocked_pair(db, poster.id, target.id):
                target = None
        if len(posting.invites) >= MAX_INVITES:
            raise bad_request("too_many_invites")
        posting.invites.append(row)
        await db.flush()
        # a university post stays inside the university: an invitation does not widen who may see it
        if target is not None and postings.can_see(posting, target):
            already = (await db.execute(select(Proposal.id).where(Proposal.posting_id == posting.id, Proposal.freelancer_id == target.id))).first()
            if not already:
                await notify(db, target.id, "job_invite", posting_id=posting.id, title=posting.title)


async def invite_list(db: AsyncSession, posting: Posting) -> list[dict]:
    ids = [i.user_id for i in posting.invites if i.user_id]
    users = {u.id: u for u in (await db.execute(select(User).where(User.id.in_(ids)))).scalars()} if ids else {}
    out = []
    for i in posting.invites:
        if i.user_id:
            u = users.get(i.user_id)
            out.append({"id": i.id, "kind": "username", "label": f"@{u.username}" if u and u.username else "—", "name": u.full_name if u else None})
        else:
            out.append({"id": i.id, "kind": "email", "label": decrypt_str(i.email_hint_enc) if i.email_hint_enc else "—", "name": None})
    return out


async def remove_invite(db: AsyncSession, posting: Posting, invite_id: uuid.UUID) -> None:
    row = next((i for i in posting.invites if i.id == invite_id), None)
    if row is None:
        raise not_found("invite_not_found")
    if posting.visibility == Visibility.PRIVATE and len(posting.invites) == 1:
        raise bad_request("private_needs_invites")
    posting.invites.remove(row)


# ------------------------------------------------------------------ postings
async def create_posting(db: AsyncSession, poster: User, body: PostingIn) -> Posting:
    if body.budget_min is not None and body.budget_max is not None and body.budget_min > body.budget_max:
        raise bad_request("invalid_budget")
    if body.visibility == Visibility.PRIVATE and not body.invites:
        raise bad_request("private_needs_invites")
    data = body.model_dump(exclude={"invites"})
    if body.post_type.value != "project":
        data["team_size"] = 1
    p = Posting(poster_id=poster.id, institution_id=poster.profile.institution_id if poster.profile else None, invites=[], **data)
    db.add(p)
    await db.flush()
    await invite(db, p, poster, body.invites)
    if p.visibility == Visibility.PRIVATE and not p.invites:  # e.g. only the poster's own address
        raise bad_request("private_needs_invites")
    return p


async def hired_count(db: AsyncSession, posting_id: uuid.UUID) -> int:
    """Filled places: contracts that were not cancelled."""
    return (
        await db.execute(select(func.count()).select_from(Contract).where(Contract.posting_id == posting_id, Contract.status != ContractStatus.CANCELLED))
    ).scalar_one()


async def _stop_hiring(db: AsyncSession, posting: Posting) -> None:
    posting.status = PostStatus.IN_PROGRESS
    rows = (await db.execute(select(Proposal).where(Proposal.posting_id == posting.id, Proposal.status.in_(OPEN_PROPOSALS)))).scalars()
    for other in rows:
        other.status = ProposalStatus.REJECTED
        await notify(db, other.freelancer_id, "proposal_rejected", posting_id=posting.id, title=posting.title)


async def close_hiring(db: AsyncSession, posting_id: uuid.UUID, user: User) -> Posting:
    """Stop taking proposals: start with the people hired so far, or cancel the post if nobody was hired."""
    p = await own_posting(db, posting_id, user, lock=True)
    if p.status != PostStatus.OPEN:
        raise bad_request("posting_closed")
    if await hired_count(db, p.id):
        await _stop_hiring(db, p)
        await sync_status(db, p)
    else:
        await _stop_hiring(db, p)
        p.status = PostStatus.CANCELLED
    return p


async def sync_status(db: AsyncSession, posting: Posting) -> None:
    """After hiring has stopped, the post ends when its last contract ends."""
    if posting.status != PostStatus.IN_PROGRESS:
        return
    statuses = list((await db.execute(select(Contract.status).where(Contract.posting_id == posting.id))).scalars())
    if any(s not in (ContractStatus.COMPLETED, ContractStatus.CANCELLED) for s in statuses):
        return
    posting.status = PostStatus.COMPLETED if ContractStatus.COMPLETED in statuses else PostStatus.CANCELLED


# ------------------------------------------------------------------ proposals
async def my_proposal(db: AsyncSession, posting_id: uuid.UUID, user: User) -> Proposal | None:
    return (await db.execute(select(Proposal).where(Proposal.posting_id == posting_id, Proposal.freelancer_id == user.id))).scalar_one_or_none()


async def submit_proposal(db: AsyncSession, posting_id: uuid.UUID, user: User, body: ProposalIn) -> Proposal:
    p = await visible_posting(db, posting_id, user)
    if p.poster_id == user.id:
        raise bad_request("cannot_apply_to_own_posting")
    if p.status != PostStatus.OPEN:
        raise bad_request("posting_closed")
    prop = await my_proposal(db, p.id, user)
    if prop is not None and prop.status != ProposalStatus.WITHDRAWN:
        raise bad_request("already_applied")
    if prop is None:
        prop = Proposal(posting_id=p.id, freelancer_id=user.id, **body.model_dump())
        try:
            async with db.begin_nested():
                db.add(prop)
        except IntegrityError as e:
            raise bad_request("already_applied") from e
    else:  # applying again after a withdrawal
        prop.cover_letter, prop.bid_amount, prop.eta_days, prop.status = body.cover_letter, body.bid_amount, body.eta_days, ProposalStatus.SUBMITTED
    await notify(db, p.poster_id, "proposal_new", posting_id=p.id, title=p.title)
    return prop


async def _own_open_proposal(db: AsyncSession, proposal_id: uuid.UUID, user: User) -> tuple[Proposal, Posting]:
    prop = (await db.execute(select(Proposal).where(Proposal.id == proposal_id))).scalar_one_or_none()
    if prop is None or prop.freelancer_id != user.id:
        raise not_found("proposal_not_found")
    # lock the posting first (same order as hiring), so a proposal cannot change while it is being accepted
    posting = (await db.execute(_locked(db, select(Posting).where(Posting.id == prop.posting_id)))).scalar_one()
    await db.refresh(prop)
    if prop.status not in OPEN_PROPOSALS or posting.status != PostStatus.OPEN:
        raise bad_request("proposal_locked")
    return prop, posting


async def edit_proposal(db: AsyncSession, proposal_id: uuid.UUID, user: User, body: ProposalIn) -> Proposal:
    prop, posting = await _own_open_proposal(db, proposal_id, user)
    if not postings.can_see(posting, user):
        raise not_found("posting_not_found")
    prop.cover_letter, prop.bid_amount, prop.eta_days = body.cover_letter, body.bid_amount, body.eta_days
    return prop


async def withdraw_proposal(db: AsyncSession, proposal_id: uuid.UUID, user: User) -> Proposal:
    prop, _ = await _own_open_proposal(db, proposal_id, user)
    prop.status = ProposalStatus.WITHDRAWN
    return prop


async def accept_proposal(db: AsyncSession, proposal_id: uuid.UUID, user: User) -> Contract:
    prop = (await db.execute(select(Proposal).where(Proposal.id == proposal_id))).scalar_one_or_none()
    if prop is None:
        raise not_found("proposal_not_found")
    # the row lock serialises two hires, so a team can never end up larger than team_size
    p = await own_posting(db, prop.posting_id, user, lock=True)
    await db.refresh(prop)
    if p.status != PostStatus.OPEN or prop.status not in OPEN_PROPOSALS:
        raise bad_request("proposal_not_acceptable")
    freelancer = (await db.execute(select(User).where(User.id == prop.freelancer_id))).scalar_one()
    if freelancer.status != AccountStatus.ACTIVE:
        raise bad_request("proposal_not_acceptable")
    if (await db.execute(select(Contract.id).where(Contract.proposal_id == prop.id))).first():
        raise bad_request("proposal_not_acceptable")
    if await hired_count(db, p.id) >= p.team_size:
        raise bad_request("team_full")
    prop.status = ProposalStatus.ACCEPTED
    contract = Contract(posting_id=p.id, proposal_id=prop.id, client_id=p.poster_id, freelancer_id=prop.freelancer_id, amount=prop.bid_amount)
    db.add(contract)
    await db.flush()
    if await hired_count(db, p.id) >= p.team_size:
        await _stop_hiring(db, p)
    await chat.ensure_contract_conversation(db, contract, p.title)
    await notify(db, prop.freelancer_id, "proposal_accepted", posting_id=p.id, contract_id=contract.id, title=p.title)
    return contract


async def _decidable(db: AsyncSession, proposal_id: uuid.UUID, user: User) -> tuple[Proposal, Posting]:
    """A proposal the poster may still answer: theirs, open, on a post that is still hiring."""
    prop = (await db.execute(select(Proposal).where(Proposal.id == proposal_id))).scalar_one_or_none()
    if prop is None:
        raise not_found("proposal_not_found")
    posting = await own_posting(db, prop.posting_id, user, lock=True)  # same lock as hiring and withdrawing
    await db.refresh(prop)
    if posting.status != PostStatus.OPEN or prop.status not in OPEN_PROPOSALS:
        raise bad_request("proposal_locked")
    return prop, posting


async def set_shortlisted(db: AsyncSession, proposal_id: uuid.UUID, user: User, on: bool) -> Proposal:
    """The poster's own bookmark: the applicant sees it in their list, nobody is notified."""
    prop, _ = await _decidable(db, proposal_id, user)
    prop.status = ProposalStatus.SHORTLISTED if on else ProposalStatus.SUBMITTED
    return prop


async def decline_proposal(db: AsyncSession, proposal_id: uuid.UUID, user: User) -> Proposal:
    prop, posting = await _decidable(db, proposal_id, user)
    prop.status = ProposalStatus.REJECTED
    await notify(db, prop.freelancer_id, "proposal_rejected", posting_id=posting.id, title=posting.title)
    return prop


async def sent_by(db: AsyncSession, user: User, limit: int = 200) -> list[dict]:
    """"Proposals I sent": newest change first, with the post each one answers."""
    stmt = select(Proposal).where(Proposal.freelancer_id == user.id).order_by(Proposal.updated_at.desc()).limit(limit)
    rows = await proposal_rows(db, list((await db.execute(stmt)).scalars()))
    if not rows:
        return []
    ids = [r["posting_id"] for r in rows]
    posts = {p.id: p for p in (await db.execute(select(Posting).where(Posting.id.in_(ids)))).scalars()}
    posters = dict((await db.execute(select(User.id, User.full_name).where(User.id.in_([p.poster_id for p in posts.values()])))).all())
    for r in rows:
        p = posts[r["posting_id"]]
        # an invitation may since have been withdrawn: the title they answered stays, the link does not
        r.update(posting_title=p.title, posting_status=p.status, poster_name=posters[p.poster_id], can_open=postings.may_read(p, user))
    return rows


async def proposal_counts(db: AsyncSession, posting_ids: list[uuid.UUID]) -> dict[uuid.UUID, tuple[int, int]]:
    """Per post: (proposals not withdrawn, of which still unanswered). Only ever shown to the poster."""
    stmt = (
        select(Proposal.posting_id, Proposal.status, func.count())
        .where(Proposal.posting_id.in_(posting_ids), Proposal.status != ProposalStatus.WITHDRAWN)
        .group_by(Proposal.posting_id, Proposal.status)
    )
    out: dict[uuid.UUID, tuple[int, int]] = {}
    for posting_id, status, n in (await db.execute(stmt)).all():
        total, new = out.get(posting_id, (0, 0))
        out[posting_id] = (total + n, new + (n if status == ProposalStatus.SUBMITTED else 0))
    return out


async def proposal_rows(db: AsyncSession, proposals: list[Proposal]) -> list[dict]:
    """Proposals with the applicant's public details (the UI never shows ids)."""
    if not proposals:
        return []
    users = {u.id: u for u in (await db.execute(select(User).where(User.id.in_([p.freelancer_id for p in proposals])))).scalars()}
    contracts = dict((await db.execute(select(Contract.proposal_id, Contract.id).where(Contract.proposal_id.in_([p.id for p in proposals])))).all())
    out = []
    for p in proposals:
        u = users[p.freelancer_id]
        out.append(
            {
                **{k: getattr(p, k) for k in ("id", "posting_id", "freelancer_id", "cover_letter", "bid_amount", "eta_days", "status", "created_at")},
                "freelancer_name": u.full_name, "freelancer_username": u.username,
                "freelancer_rating": u.rating_as_seller, "contract_id": contracts.get(p.id),
            }
        )
    return out


async def blocked_user_ids(db: AsyncSession, user_id: uuid.UUID) -> set[uuid.UUID]:
    rows = (await db.execute(select(UserBlock.blocker_id, UserBlock.blocked_id).where((UserBlock.blocker_id == user_id) | (UserBlock.blocked_id == user_id)))).all()
    return {x for pair in rows for x in pair} - {user_id}


# ------------------------------------------------------------ saved searches
async def saved_searches(db: AsyncSession, user: User) -> list[SavedSearch]:
    return list((await db.execute(select(SavedSearch).where(SavedSearch.user_id == user.id).order_by(SavedSearch.created_at))).scalars())


async def save_search(db: AsyncSession, user: User, name: str, filters: dict) -> SavedSearch:
    """Saving under an existing name replaces that search."""
    mine = await saved_searches(db, user)
    row = next((s for s in mine if s.name == name), None)
    if row is None:
        if len(mine) >= MAX_SAVED_SEARCHES:
            raise bad_request("too_many_saved_searches")
        row = SavedSearch(user_id=user.id, name=name)
        db.add(row)
    row.filters = filters
    await db.flush()
    return row


async def delete_search(db: AsyncSession, user: User, search_id: uuid.UUID) -> None:
    row = (await db.execute(select(SavedSearch).where(SavedSearch.id == search_id, SavedSearch.user_id == user.id))).scalar_one_or_none()
    if row is None:
        raise not_found("saved_search_not_found")
    await db.delete(row)


# ------------------------------------------------------------------- skills
async def suggest_skills(db: AsyncSession, user: User, q: str, limit: int) -> list[str]:
    """Skills already used on PUBLIC posts (never from private or university ones) plus the user's own, most used first."""
    rows = (
        await db.execute(select(Posting.skills).where(Posting.visibility == Visibility.PUBLIC).order_by(Posting.created_at.desc()).limit(SKILL_SAMPLE))
    ).scalars()
    own = (user.profile.skills if user.profile else None) or []
    counts: Counter[str] = Counter()
    spelling: dict[str, str] = {}
    for skills in [*rows, own]:
        for s in skills or []:
            key = s.strip().casefold()
            if key:
                counts[key] += 1
                spelling.setdefault(key, s.strip())
    q = q.strip().casefold()
    hits = [k for k in counts if q in k]
    hits.sort(key=lambda k: (not k.startswith(q), -counts[k], k))
    return [spelling[k] for k in hits[:limit]]
