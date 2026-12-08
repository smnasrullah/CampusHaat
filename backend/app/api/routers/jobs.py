"""Upwork-like module: postings (job / task / project), invitations, proposals, saved searches.
Rules live in services/jobs.py; after hiring see routers/contracts.py."""
import uuid
from decimal import Decimal

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select

from app.core.deps import DB, MemberUser, CurrentUser, audit
from app.core.ratelimit import RateLimit
from app.models import Contract, Proposal, User
from app.models.enums import PostType, ProposalStatus
from app.schemas.api import (
    ContractOut,
    ContractSummaryOut,
    InviteIn,
    InviteOut,
    PostingDetailOut,
    PostingIn,
    PostingOut,
    ProposalIn,
    ProposalOut,
    SentProposalOut,
    SavedSearchIn,
    SavedSearchOut,
    UserLookupOut,
)
from app.services import contracts, jobs, postings, search

router = APIRouter(tags=["jobs"])


async def _detail(db, p, user) -> dict:
    poster = (await db.execute(select(User).where(User.id == p.poster_id))).scalar_one()
    mine = await jobs.my_proposal(db, p.id, user)
    return {
        **PostingOut.model_validate(p).model_dump(),
        "poster_name": poster.full_name,
        "hired": await jobs.hired_count(db, p.id),
        "invited_me": postings.is_invited(p, user),
        "my_proposal": (await jobs.proposal_rows(db, [mine]))[0] if mine else None,
    }


@router.post("/postings", response_model=PostingOut, status_code=201)
async def create_posting(body: PostingIn, db: DB, user: MemberUser, request: Request):
    p = await jobs.create_posting(db, user, body)
    await audit(db, "posting.create", user, "posting", p.id, request)
    return p


@router.get("/postings")
async def list_postings(
    db: DB,
    user: CurrentUser,  # not yet verified: public posts only (services/postings.may_read)
    q: str | None = Query(default=None, max_length=100),
    post_type: PostType | None = None,
    institution_id: uuid.UUID | None = None,
    area_id: uuid.UUID | None = None,
    min_budget: Decimal | None = Query(default=None, ge=0),
    max_budget: Decimal | None = Query(default=None, ge=0),
    remote_ok: bool | None = None,
    mine: bool = False,
    invited: bool = False,
    sort: str | None = Query(default=None, pattern="^(relevance|newest|budget_high|budget_low|deadline)$"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
):
    filters = search.PostingFilters(
        q=q, post_type=post_type, institution_id=institution_id, area_id=area_id, min_budget=min_budget,
        max_budget=max_budget, remote_ok=remote_ok, mine=mine, invited=invited, sort=sort,
    )
    rows, total = await search.search_postings(db, user, filters, page, page_size)  # visibility is filtered in SQL
    items = [PostingOut.model_validate(p).model_dump() for p in rows]
    if mine:  # how many applied is the poster's business only
        counts = await jobs.proposal_counts(db, [p.id for p in rows])
        for item in items:
            item["proposals"], item["new_proposals"] = counts.get(item["id"], (0, 0))
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.get("/postings/{posting_id}", response_model=PostingDetailOut)
async def get_posting(posting_id: uuid.UUID, db: DB, user: CurrentUser):
    return await _detail(db, await jobs.visible_posting(db, posting_id, user), user)


@router.post("/postings/{posting_id}/close-hiring", response_model=PostingDetailOut)
async def close_hiring(posting_id: uuid.UUID, db: DB, user: MemberUser, request: Request):
    p = await jobs.close_hiring(db, posting_id, user)
    await audit(db, "posting.close_hiring", user, "posting", p.id, request)
    await db.flush()
    return await _detail(db, p, user)


@router.get("/postings/{posting_id}/contracts", response_model=list[ContractSummaryOut])
async def posting_team(posting_id: uuid.UUID, db: DB, user: MemberUser):
    """The poster's team view: one contract per hired person, each with its own milestones."""
    p = await jobs.own_posting(db, posting_id, user)
    rows = (await db.execute(select(Contract).where(Contract.posting_id == p.id).order_by(Contract.created_at))).scalars()
    return await contracts.summaries(db, list(rows))


# --------------------------------------------------------------- invitations
@router.get("/postings/{posting_id}/invites", response_model=list[InviteOut])
async def list_invites(posting_id: uuid.UUID, db: DB, user: MemberUser):
    return await jobs.invite_list(db, await jobs.own_posting(db, posting_id, user))


@router.post("/postings/{posting_id}/invites", response_model=list[InviteOut], status_code=201)
async def add_invite(posting_id: uuid.UUID, body: InviteIn, db: DB, user: MemberUser, request: Request):
    p = await jobs.own_posting(db, posting_id, user, lock=True)
    await jobs.invite(db, p, user, [body])
    await audit(db, "posting.invite", user, "posting", p.id, request)
    return await jobs.invite_list(db, p)


@router.delete("/postings/{posting_id}/invites/{invite_id}", status_code=204)
async def delete_invite(posting_id: uuid.UUID, invite_id: uuid.UUID, db: DB, user: MemberUser, request: Request):
    p = await jobs.own_posting(db, posting_id, user, lock=True)
    await jobs.remove_invite(db, p, invite_id)
    await audit(db, "posting.invite_remove", user, "posting", p.id, request)


@router.get("/user-lookup", response_model=UserLookupOut)
async def user_lookup(db: DB, user: MemberUser, username: str = Query(min_length=3, max_length=31)):
    """Exact username only; there is no search over people."""
    u = await jobs.find_by_username(db, user, username)
    return {"username": u.username, "name": u.full_name}


# ----------------------------------------------------------------- proposals
@router.post("/postings/{posting_id}/proposals", response_model=ProposalOut, status_code=201)
async def submit_proposal(posting_id: uuid.UUID, body: ProposalIn, db: DB, user: MemberUser, request: Request):
    prop = await jobs.submit_proposal(db, posting_id, user, body)
    await audit(db, "proposal.submit", user, "posting", posting_id, request)
    await db.flush()
    return (await jobs.proposal_rows(db, [prop]))[0]


@router.get("/postings/{posting_id}/proposals", response_model=list[ProposalOut])
async def list_proposals(posting_id: uuid.UUID, db: DB, user: MemberUser):
    p = await jobs.own_posting(db, posting_id, user)
    stmt = select(Proposal).where(Proposal.posting_id == p.id, Proposal.status != ProposalStatus.WITHDRAWN).order_by(Proposal.created_at)
    return await jobs.proposal_rows(db, list((await db.execute(stmt)).scalars()))


@router.get("/proposals/mine", response_model=list[SentProposalOut], dependencies=[Depends(RateLimit(60, 60, scope="my_proposals"))])
async def my_proposals(db: DB, user: MemberUser):
    return await jobs.sent_by(db, user)


_decisions = [Depends(RateLimit(60, 60, scope="proposal_decision"))]


async def _decided(db, prop, user, action: str, request: Request) -> dict:
    await audit(db, f"proposal.{action}", user, "proposal", prop.id, request)
    await db.flush()
    return (await jobs.proposal_rows(db, [prop]))[0]


@router.post("/proposals/{proposal_id}/shortlist", response_model=ProposalOut, dependencies=_decisions)
async def shortlist_proposal(proposal_id: uuid.UUID, db: DB, user: MemberUser, request: Request):
    return await _decided(db, await jobs.set_shortlisted(db, proposal_id, user, True), user, "shortlist", request)


@router.delete("/proposals/{proposal_id}/shortlist", response_model=ProposalOut, dependencies=_decisions)
async def unshortlist_proposal(proposal_id: uuid.UUID, db: DB, user: MemberUser, request: Request):
    return await _decided(db, await jobs.set_shortlisted(db, proposal_id, user, False), user, "unshortlist", request)


@router.post("/proposals/{proposal_id}/decline", response_model=ProposalOut, dependencies=_decisions)
async def decline_proposal(proposal_id: uuid.UUID, db: DB, user: MemberUser, request: Request):
    return await _decided(db, await jobs.decline_proposal(db, proposal_id, user), user, "decline", request)


@router.patch("/proposals/{proposal_id}", response_model=ProposalOut)
async def edit_proposal(proposal_id: uuid.UUID, body: ProposalIn, db: DB, user: MemberUser, request: Request):
    prop = await jobs.edit_proposal(db, proposal_id, user, body)
    await audit(db, "proposal.edit", user, "proposal", prop.id, request)
    await db.flush()
    return (await jobs.proposal_rows(db, [prop]))[0]


@router.post("/proposals/{proposal_id}/withdraw", response_model=ProposalOut)
async def withdraw_proposal(proposal_id: uuid.UUID, db: DB, user: MemberUser, request: Request):
    prop = await jobs.withdraw_proposal(db, proposal_id, user)
    await audit(db, "proposal.withdraw", user, "proposal", prop.id, request)
    await db.flush()
    return (await jobs.proposal_rows(db, [prop]))[0]


@router.post("/proposals/{proposal_id}/accept", response_model=ContractOut, status_code=201)
async def accept_proposal(proposal_id: uuid.UUID, db: DB, user: MemberUser, request: Request):
    contract = await jobs.accept_proposal(db, proposal_id, user)
    await audit(db, "proposal.accept", user, "proposal", proposal_id, request)
    return contract


# ------------------------------------------------- saved searches and skills
@router.get("/saved-searches", response_model=list[SavedSearchOut])
async def list_saved_searches(db: DB, user: MemberUser):
    return await jobs.saved_searches(db, user)


@router.post("/saved-searches", response_model=SavedSearchOut, status_code=201)
async def save_search(body: SavedSearchIn, db: DB, user: MemberUser):
    return await jobs.save_search(db, user, body.name, body.filters.model_dump(mode="json", exclude_none=True))


@router.delete("/saved-searches/{search_id}", status_code=204)
async def delete_saved_search(search_id: uuid.UUID, db: DB, user: MemberUser):
    await jobs.delete_search(db, user, search_id)  # only ever the caller's own


@router.get("/skills", response_model=list[str])
async def skills(db: DB, user: MemberUser, q: str = Query(default="", max_length=40), limit: int = Query(default=10, ge=1, le=30)):
    return await jobs.suggest_skills(db, user, q, limit)
