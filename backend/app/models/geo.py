import uuid

from sqlalchemy import Boolean, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, IdMixin, TimestampMixin, enum_type
from app.models.enums import InstitutionKind


class Area(Base, IdMixin):
    """Division > District > Upazila/Thana > Neighbourhood (level 1..4)."""

    __tablename__ = "areas"

    parent_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("areas.id"), nullable=True, index=True)
    level: Mapped[int] = mapped_column()  # 1 division, 2 district, 3 upazila, 4 neighbourhood
    name_en: Mapped[str] = mapped_column(String(120), index=True)
    name_bn: Mapped[str | None] = mapped_column(String(120), nullable=True)
    slug: Mapped[str] = mapped_column(String(140), unique=True)


class Institution(Base, IdMixin, TimestampMixin):
    """Universities, medical and dental colleges (admin-addable; seeded from the UGC and DGME lists, see seed/data/SOURCES.md)."""

    __tablename__ = "institutions"

    name_en: Mapped[str] = mapped_column(String(200), index=True)
    name_bn: Mapped[str | None] = mapped_column(String(200), nullable=True)
    short_name: Mapped[str | None] = mapped_column(String(30), nullable=True)
    kind: Mapped[InstitutionKind] = mapped_column(enum_type(InstitutionKind), index=True)
    city: Mapped[str | None] = mapped_column(String(120), nullable=True)
    ownership: Mapped[str | None] = mapped_column(String(20), nullable=True)  # public | private | armed_forces
    area_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("areas.id"), nullable=True, index=True)
    slug: Mapped[str] = mapped_column(String(220), unique=True)
    website: Mapped[str | None] = mapped_column(String(200), nullable=True)
    source: Mapped[str | None] = mapped_column(String(200), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
