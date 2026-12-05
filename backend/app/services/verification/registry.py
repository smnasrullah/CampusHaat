"""Which verification methods exist, which are switched on (VERIFICATION_METHODS, in that order) and which a user
enrolled. Routers go through here; they never pick a method class themselves."""
from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import KNOWN_METHODS, get_settings
from app.core.errors import not_found
from app.models import User, UserVerificationMethod
from app.models.base import utcnow
from app.services.verification.base import VerificationMethod, verify_backup_code
from app.services.verification.email_otp import EmailOtpMethod
from app.services.verification.totp import TotpMethod

__all__ = [
    "MethodState", "all_methods", "enabled_methods", "enrol", "enrolled_enabled", "get", "mark_used", "require_method", "verify_backup_code",
]

_METHODS: dict[str, VerificationMethod] = {m.key: m for m in (TotpMethod(), EmailOtpMethod())}
assert tuple(_METHODS) == KNOWN_METHODS, "config.KNOWN_METHODS and the registry disagree"


@dataclass(frozen=True)
class MethodState:
    key: str
    enrolled_at: datetime | None
    last_used_at: datetime | None


def all_methods() -> list[VerificationMethod]:
    return list(_METHODS.values())


def enabled_methods() -> list[VerificationMethod]:
    return [_METHODS[k] for k in get_settings().enabled_methods if k in _METHODS]


def get(key: str, *, require_enabled: bool = True) -> VerificationMethod:
    """Unknown, or switched off (unless require_enabled=False) -> 404 method_disabled."""
    m = _METHODS.get(key)
    if m is None or (require_enabled and not m.is_enabled()):
        raise not_found("method_disabled")
    return m


def require_method(key: str) -> Callable[[], None]:
    """Route dependency: `dependencies=[Depends(require_method("email_otp"))]` -> 404 method_disabled while it is off."""

    def dependency() -> None:
        get(key)

    return dependency


async def _row(db: AsyncSession, user: User, key: str) -> UserVerificationMethod | None:
    return (
        await db.execute(select(UserVerificationMethod).where(UserVerificationMethod.user_id == user.id, UserVerificationMethod.method == key))
    ).scalar_one_or_none()


async def enrolled_enabled(db: AsyncSession, user: User) -> list[MethodState]:
    """Methods that are switched on AND that this user enrolled, last used first (never used last, then config order)."""
    rows = {
        r.method: r for r in (await db.execute(select(UserVerificationMethod).where(UserVerificationMethod.user_id == user.id))).scalars()
    }
    out: list[MethodState] = []
    for m in enabled_methods():
        if not await m.is_enrolled(db, user):
            continue
        r = rows.get(m.key)
        if r is not None:
            out.append(MethodState(m.key, r.enrolled_at, r.last_used_at))
        else:  # a TOTP from before the registry has no row yet
            out.append(MethodState(m.key, user.totp_confirmed_at if m.key == "totp" else None, None))
    # stable sort: the config order survives among equals
    out.sort(key=lambda st: st.last_used_at.timestamp() if st.last_used_at else float("-inf"), reverse=True)
    return out


async def mark_used(db: AsyncSession, user: User, key: str) -> None:
    get(key, require_enabled=False)
    row = await _row(db, user, key)
    if row is None:  # pre-registry TOTP: create its row now
        row = UserVerificationMethod(user_id=user.id, method=key, enrolled_at=(user.totp_confirmed_at if key == "totp" else None) or utcnow())
        db.add(row)
    row.last_used_at = utcnow()
    await db.flush()


async def enrol(db: AsyncSession, user: User, key: str) -> None:
    """Idempotent: one row per (user, method); re-enrolling a disabled method switches it back on. The first method
    ever enrolled becomes `users.verified_via`."""
    get(key, require_enabled=False)
    row = await _row(db, user, key)
    if row is None:
        db.add(UserVerificationMethod(user_id=user.id, method=key, enrolled_at=utcnow()))
    elif row.disabled_at is not None:
        row.disabled_at, row.enrolled_at = None, utcnow()
    if user.verified_via is None:
        user.verified_via = key
    await db.flush()
