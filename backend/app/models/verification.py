"""Pluggable account verification (phase 14): which methods a user enrolled, email one-time codes, and
"this address is mine" claims. See docs/06-SECURITY.md."""
import uuid
from datetime import datetime

from sqlalchemy import CheckConstraint, ForeignKey, Index, Integer, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, IdMixin, TimestampMixin, UTCDateTime, enum_type, utcnow
from app.models.enums import EmailClaimStatus


class UserVerificationMethod(Base, IdMixin):
    """A verification method (`totp`, `email_otp`, ...) a user has enrolled. One row per (user, method)."""

    __tablename__ = "user_verification_methods"
    __table_args__ = (UniqueConstraint("user_id", "method"),)

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    method: Mapped[str] = mapped_column(String(20))
    enrolled_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    last_used_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    disabled_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class EmailOtp(Base, IdMixin):
    """A one-time code mailed to an address. Belongs to exactly one subject: an existing user or a pending sign-up.
    Only the hash of the code is stored. `subject_idx` is the blind index of the address (limits and lookup)."""

    __tablename__ = "email_otps"
    __table_args__ = (
        CheckConstraint("(user_id IS NULL) <> (pending_registration_id IS NULL)", name="ck_email_otps_one_subject"),
        Index("ix_email_otps_subject_purpose", "subject_idx", "purpose"),
    )

    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True)
    pending_registration_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("pending_registrations.id", ondelete="CASCADE"), nullable=True, index=True
    )
    subject_idx: Mapped[str] = mapped_column(String(64))
    purpose: Mapped[str] = mapped_column(String(20))
    code_hash: Mapped[str] = mapped_column(String(64))
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    consumed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)


class EmailClaim(Base, IdMixin, TimestampMixin):
    """Someone claims an address that already belongs to an account. An admin decides; nothing changes until then."""

    __tablename__ = "email_claims"

    email_idx: Mapped[str] = mapped_column(String(64), index=True)
    email_enc: Mapped[str] = mapped_column(Text)  # the claimant's address (Fernet), used to mail the outcome
    target_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    status: Mapped[EmailClaimStatus] = mapped_column(enum_type(EmailClaimStatus), default=EmailClaimStatus.PENDING_ADMIN, index=True)
    reviewed_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    reject_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
