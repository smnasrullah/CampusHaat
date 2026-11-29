import enum
import uuid
from datetime import UTC, datetime
from typing import TypeVar

from sqlalchemy import DateTime, TypeDecorator, Uuid
from sqlalchemy import Enum as SAEnum
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

E = TypeVar("E", bound=enum.Enum)


def utcnow() -> datetime:
    return datetime.now(UTC)


class UTCDateTime(TypeDecorator):
    """Always timezone-aware UTC, also on SQLite (which drops tzinfo) -> comparisons never mix naive/aware."""

    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_value(self, value, dialect):
        if value is not None and value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        return value.astimezone(UTC) if value is not None else None

    def process_result_value(self, value, dialect):
        if value is not None and value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        return value


class Base(DeclarativeBase):
    pass


def enum_type(e: type[E]) -> SAEnum:
    """Portable enum: VARCHAR + stored value (works on SQLite for tests and PostgreSQL in prod)."""
    return SAEnum(e, native_enum=False, length=40, values_callable=lambda x: [i.value for i in x], validate_strings=True)


class IdMixin:
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)


class TimestampMixin:
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, onupdate=utcnow)
