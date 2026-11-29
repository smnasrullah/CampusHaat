import uuid
from datetime import datetime
from decimal import Decimal

from sqlalchemy import JSON, ForeignKey, Integer, Numeric, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import UTCDateTime, Base, IdMixin, TimestampMixin, enum_type, utcnow
from app.models.enums import (
    BudgetType,
    ContractStatus,
    MilestonePayMethod,
    MilestoneStatus,
    PostStatus,
    PostType,
    ProposalStatus,
    Visibility,
)
from app.models.search import SearchColumns, searchable


class Posting(Base, IdMixin, TimestampMixin, SearchColumns):
    """Upwork-like post: job / task ("kaj") / project. Visibility: public, my-university, private(invite)."""

    __tablename__ = "postings"

    poster_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    post_type: Mapped[PostType] = mapped_column(enum_type(PostType), index=True)
    visibility: Mapped[Visibility] = mapped_column(enum_type(Visibility), default=Visibility.PUBLIC, index=True)
    title: Mapped[str] = mapped_column(String(200), index=True)
    description: Mapped[str] = mapped_column(Text)
    skills: Mapped[list[str]] = mapped_column(JSON, default=list)
    budget_type: Mapped[BudgetType] = mapped_column(enum_type(BudgetType), default=BudgetType.FIXED)
    budget_min: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    budget_max: Mapped[Decimal | None] = mapped_column(Numeric(12, 2), nullable=True)
    deadline: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    institution_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("institutions.id"), nullable=True, index=True)
    remote_ok: Mapped[bool] = mapped_column(default=True)
    area_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("areas.id"), nullable=True)
    team_size: Mapped[int] = mapped_column(Integer, default=1)  # projects
    status: Mapped[PostStatus] = mapped_column(enum_type(PostStatus), default=PostStatus.OPEN, index=True)

    invites: Mapped[list["PostingInvite"]] = relationship(lazy="selectin", cascade="all, delete-orphan", order_by="PostingInvite.created_at")


searchable(Posting, title=lambda p: p.title, doc=lambda p: [p.title, *(p.skills or [])], body=lambda p: p.description)


class PostingInvite(Base, IdMixin):
    """Who the poster invited: either an account (found by username) or an email address (blind index only), which
    matches whoever owns that address, now or after they sign up. Grants visibility on PRIVATE posts only."""

    __tablename__ = "posting_invites"
    __table_args__ = (UniqueConstraint("posting_id", "user_id"), UniqueConstraint("posting_id", "email_idx"))

    posting_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("postings.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    email_idx: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    email_hint_enc: Mapped[str | None] = mapped_column(Text, nullable=True)  # masked address, to show the poster
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class SavedSearch(Base, IdMixin):
    __tablename__ = "saved_searches"
    __table_args__ = (UniqueConstraint("user_id", "name"),)

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    filters: Mapped[dict] = mapped_column(JSON, default=dict)  # the job board's filters (schemas.api.JobFilters)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class Proposal(Base, IdMixin, TimestampMixin):
    __tablename__ = "proposals"
    __table_args__ = (UniqueConstraint("posting_id", "freelancer_id"),)

    posting_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("postings.id", ondelete="CASCADE"), index=True)
    freelancer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    cover_letter: Mapped[str] = mapped_column(Text)
    bid_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    eta_days: Mapped[int] = mapped_column(Integer)
    status: Mapped[ProposalStatus] = mapped_column(enum_type(ProposalStatus), default=ProposalStatus.SUBMITTED, index=True)


class Contract(Base, IdMixin, TimestampMixin):
    __tablename__ = "contracts"

    posting_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("postings.id"), index=True)
    proposal_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("proposals.id"), unique=True)
    client_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    freelancer_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    status: Mapped[ContractStatus] = mapped_column(enum_type(ContractStatus), default=ContractStatus.ACTIVE, index=True)
    closed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)  # completed or cancelled
    # the latest dispute; the full history is in contract_events
    disputed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    disputed_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    dispute_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    resolution_note: Mapped[str | None] = mapped_column(Text, nullable=True)


class Milestone(Base, IdMixin, TimestampMixin):
    __tablename__ = "milestones"

    contract_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("contracts.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    due_date: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    status: Mapped[MilestoneStatus] = mapped_column(enum_type(MilestoneStatus), default=MilestoneStatus.PROPOSED)
    proposed_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    # payment made outside the platform, as recorded by the client and confirmed by the freelancer
    paid_method: Mapped[MilestonePayMethod | None] = mapped_column(enum_type(MilestonePayMethod), nullable=True)
    paid_trx_id: Mapped[str | None] = mapped_column(String(40), nullable=True)
    paid_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    payment_confirmed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class MilestoneSubmission(Base, IdMixin):
    """One hand-in of work. Kept for every round, so a dispute can see what was delivered when."""

    __tablename__ = "milestone_submissions"

    milestone_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("milestones.id", ondelete="CASCADE"), index=True)
    author_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    note: Mapped[str] = mapped_column(Text, default="")
    files: Mapped[list[dict]] = mapped_column(JSON, default=list)  # {"key": private storage key, "name": ..., "size": ...}
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class ContractEvent(Base, IdMixin):
    """Append-only timeline of a contract: what happened, who did it, and their note."""

    __tablename__ = "contract_events"

    contract_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("contracts.id", ondelete="CASCADE"), index=True)
    milestone_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    action: Mapped[str] = mapped_column(String(40))
    note: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
