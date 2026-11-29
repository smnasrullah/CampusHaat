import uuid
from datetime import datetime

from sqlalchemy import JSON, Boolean, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint, Uuid, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import UTCDateTime, Base, IdMixin, TimestampMixin, enum_type, utcnow
from app.models.enums import (
    AccountStatus,
    KycStatus,
    Profession,
    Role,
    RoleStatus,
    VehicleType,
)


class User(Base, IdMixin, TimestampMixin):
    """One human = one account. Uniqueness enforced on blind indexes of email, phone AND NID."""

    __tablename__ = "users"

    # PII is stored encrypted; *_idx is the HMAC blind index used for lookup + UNIQUE.
    email_enc: Mapped[str] = mapped_column(Text)
    email_idx: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    phone_enc: Mapped[str] = mapped_column(Text)
    phone_idx: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    # Proof of ownership. A users row exists only after both were verified (or an admin/operator vouched, audited).
    email_verified_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    phone_verified_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    password_hash: Mapped[str] = mapped_column(String(255))

    full_name: Mapped[str] = mapped_column(String(120))
    # optional public handle, chosen by the user: how others invite them without knowing any contact detail
    username: Mapped[str | None] = mapped_column(String(30), nullable=True, unique=True, index=True)
    status: Mapped[AccountStatus] = mapped_column(enum_type(AccountStatus), default=AccountStatus.PENDING_VERIFY, index=True)
    must_change_password: Mapped[bool] = mapped_column(Boolean, default=False)
    kyc_deadline: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    blocked_reason: Mapped[str | None] = mapped_column(Text, nullable=True)

    # which verification method proved this account (NULL = not proven yet, or created before methods existed)
    verified_via: Mapped[str | None] = mapped_column(String(20), nullable=True)

    # --- 2FA (Google Authenticator / TOTP) ---
    totp_secret_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    totp_confirmed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    totp_last_step: Mapped[int | None] = mapped_column(Integer, nullable=True)  # replay protection
    # re-enrolment: the new secret waits here until the user proves it with a code; the old one keeps working until then
    totp_pending_secret_enc: Mapped[str | None] = mapped_column(Text, nullable=True)

    # --- brute-force protection ---
    failed_logins: Mapped[int] = mapped_column(Integer, default=0)
    locked_until: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    last_login_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)

    # --- reputation caches (recomputed on each review) ---
    rating_as_seller: Mapped[float] = mapped_column(Float, default=0)
    rating_as_buyer: Mapped[float] = mapped_column(Float, default=0)
    rating_count: Mapped[int] = mapped_column(Integer, default=0)

    profile: Mapped["Profile"] = relationship(back_populates="user", uselist=False, lazy="selectin")
    roles: Mapped[list["UserRole"]] = relationship(back_populates="user", lazy="selectin", cascade="all, delete-orphan")

    def has_role(self, role: Role, approved_only: bool = True) -> bool:
        return any(r.role == role and (not approved_only or r.status == RoleStatus.APPROVED) for r in self.roles)

    @property
    def role_names(self) -> list[str]:
        return sorted(r.role.value for r in self.roles if r.status == RoleStatus.APPROVED)


class UserRole(Base, IdMixin, TimestampMixin):
    __tablename__ = "user_roles"
    __table_args__ = (UniqueConstraint("user_id", "role"),)

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    role: Mapped[Role] = mapped_column(enum_type(Role))
    status: Mapped[RoleStatus] = mapped_column(enum_type(RoleStatus), default=RoleStatus.PENDING)
    approved_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    approved_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)

    user: Mapped[User] = relationship(back_populates="roles")


class Profile(Base, TimestampMixin):
    __tablename__ = "profiles"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    profession: Mapped[Profession] = mapped_column(enum_type(Profession))
    institution_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("institutions.id"), nullable=True, index=True)
    department: Mapped[str | None] = mapped_column(String(120), nullable=True)
    student_id_enc: Mapped[str | None] = mapped_column(Text, nullable=True)  # student ID / teacher designation
    batch_year: Mapped[int | None] = mapped_column(Integer, nullable=True)
    area_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("areas.id"), nullable=True)
    bio: Mapped[str | None] = mapped_column(Text, nullable=True)
    skills: Mapped[list[str]] = mapped_column(JSON, default=list)
    avatar_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    language: Mapped[str] = mapped_column(String(5), default="bn")
    theme: Mapped[str] = mapped_column(String(10), default="system")

    user: Mapped[User] = relationship(back_populates="profile")


class RefreshToken(Base, IdMixin):
    """Rotating refresh tokens. Reuse of a revoked token revokes the whole family (theft detection)."""

    __tablename__ = "refresh_tokens"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    family_id: Mapped[uuid.UUID] = mapped_column(Uuid, index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    user_agent: Mapped[str | None] = mapped_column(String(255), nullable=True)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class BackupCode(Base, IdMixin):
    __tablename__ = "backup_codes"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    code_hash: Mapped[str] = mapped_column(String(64), index=True)
    used_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class KycSubmission(Base, IdMixin, TimestampMixin):
    """NID verification. `nid_idx` is UNIQUE among non-rejected rows -> one NID cannot back two accounts."""

    __tablename__ = "kyc_submissions"
    __table_args__ = tuple(
        Index(name, column, unique=True, postgresql_where=text("status <> 'rejected'"), sqlite_where=text("status <> 'rejected'"))
        for name, column in (("uq_kyc_live_nid", "nid_idx"), ("uq_kyc_live_user", "user_id"))
    )

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    nid_enc: Mapped[str] = mapped_column(Text)
    nid_idx: Mapped[str] = mapped_column(String(64), index=True)
    name_on_nid: Mapped[str] = mapped_column(String(160))
    dob_enc: Mapped[str] = mapped_column(Text)
    front_key: Mapped[str] = mapped_column(String(255))  # private object-storage key, never a public URL
    back_key: Mapped[str] = mapped_column(String(255))
    selfie_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    status: Mapped[KycStatus] = mapped_column(enum_type(KycStatus), default=KycStatus.SUBMITTED, index=True)
    reviewed_by: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    reject_reason: Mapped[str | None] = mapped_column(Text, nullable=True)


class Shop(Base, IdMixin, TimestampMixin):
    __tablename__ = "shops"

    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(160))
    slug: Mapped[str] = mapped_column(String(180), unique=True, index=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    trade_license_enc: Mapped[str | None] = mapped_column(Text, nullable=True)
    address: Mapped[str] = mapped_column(Text)
    area_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("areas.id"), nullable=True, index=True)
    lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    logo_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    opening_hours: Mapped[dict] = mapped_column(JSON, default=dict)
    rating: Mapped[float] = mapped_column(Float, default=0)
    rating_count: Mapped[int] = mapped_column(Integer, default=0)


class DeliveryProfile(Base, TimestampMixin):
    """Courier application. Admin approves (after NID check) -> role DELIVERY becomes APPROVED."""

    __tablename__ = "delivery_profiles"

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    vehicle: Mapped[VehicleType] = mapped_column(enum_type(VehicleType), default=VehicleType.MOTORBIKE)
    base_area_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("areas.id"))  # mandatory
    address: Mapped[str] = mapped_column(Text)  # mandatory, visible to admin only
    service_area_ids: Mapped[list[str]] = mapped_column(JSON, default=list)  # districts/areas he serves
    available: Mapped[bool] = mapped_column(Boolean, default=False)
    rules_version_ack: Mapped[int] = mapped_column(Integer, default=0)
    completed_count: Mapped[int] = mapped_column(Integer, default=0)
    rating: Mapped[float] = mapped_column(Float, default=0)
    rating_count: Mapped[int] = mapped_column(Integer, default=0)


class DeliveryRule(Base, IdMixin, TimestampMixin):
    """Admin-authored rules shown on the courier console (versioned; couriers must acknowledge)."""

    __tablename__ = "delivery_rules"

    version: Mapped[int] = mapped_column(Integer, unique=True)
    title_en: Mapped[str] = mapped_column(String(200))
    title_bn: Mapped[str] = mapped_column(String(200))
    body_en: Mapped[str] = mapped_column(Text)
    body_bn: Mapped[str] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
