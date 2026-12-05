"""Phase 3 identity tables: pending sign-ups, sessions/devices, account recovery. See docs/10-IDENTITY-THREAT-MODEL.md."""
import uuid
from datetime import datetime

from sqlalchemy import JSON, ForeignKey, Integer, String, Text, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, IdMixin, UTCDateTime, enum_type, utcnow
from app.models.enums import AccountType, Profession, RecoveryStatus


class PendingRegistration(Base, IdMixin):
    """A sign-up that has not proven both email and phone yet. Reserves NOTHING: the indexes are not unique,
    several pending rows may name the same phone, and the first to verify both wins. Deleted 48 h after creation."""

    __tablename__ = "pending_registrations"

    account_type: Mapped[AccountType] = mapped_column(enum_type(AccountType), default=AccountType.USER)
    email_enc: Mapped[str] = mapped_column(Text)
    email_idx: Mapped[str] = mapped_column(String(64), index=True)
    phone_enc: Mapped[str] = mapped_column(Text)
    phone_idx: Mapped[str] = mapped_column(String(64), index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    full_name: Mapped[str] = mapped_column(String(120))
    # user accounts: profession + institution; delivery / shop accounts: their own fields in details_enc
    profession: Mapped[Profession | None] = mapped_column(enum_type(Profession), nullable=True)
    institution_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("institutions.id"), nullable=True)
    department: Mapped[str | None] = mapped_column(String(120), nullable=True)
    batch_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    area_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("areas.id"), nullable=True)
    language: Mapped[str] = mapped_column(String(5), default="bn")
    # delivery: vehicle, areas, address (admin-only data); shop: name, address, area, trade licence. Fernet JSON.
    details_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    # verification chosen at sign-up: the TOTP secret waits here (encrypted) until the first code proves it
    totp_secret_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    verify_method: Mapped[str | None] = mapped_column(String(20), nullable=True)

    email_token_hash: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)  # NULL once used
    email_token_expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    email_verified_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    phone_verified_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    completed_user_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)

    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime(), index=True)


class UserSession(Base, IdMixin):
    """One signed-in device. `id` is the refresh-token family id; access JWTs carry it as `sid`, so revoking a
    session takes effect on the next request, not after the access token expires."""

    __tablename__ = "user_sessions"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    device_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    revoked_reason: Mapped[str | None] = mapped_column(String(40), nullable=True)


class KnownDevice(Base, IdMixin):
    """Devices (random `ch_device` cookie, stored hashed) that have signed in before. A login from any other
    device sends a "new sign-in" email."""

    __tablename__ = "known_devices"
    __table_args__ = (UniqueConstraint("user_id", "device_hash"),)

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    device_hash: Mapped[str] = mapped_column(String(64))
    first_seen_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class RecoveryRequest(Base, IdMixin):
    """Lost authenticator AND no backup code: NID match + password (+ email link when Gmail OTP is on), then admin approval,
    then a cool-off period before re-enrolment. One try per request; every step audited."""

    __tablename__ = "recovery_requests"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    status: Mapped[RecoveryStatus] = mapped_column(enum_type(RecoveryStatus), default=RecoveryStatus.STARTED, index=True)
    email_token_hash: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    factors: Mapped[dict] = mapped_column(JSON, default=dict)  # {"nid": true, "password": false, ...} - never values
    reviewed_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    reject_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    usable_after: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    complete_token_hash: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    cancel_token_hash: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    # proves the browser that started the request is the one polling / completing it (stored hashed)
    requester_token_hash: Mapped[str | None] = mapped_column(String(64), unique=True, nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
