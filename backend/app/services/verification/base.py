"""Shared types of the verification methods. Backup codes live here too: they are a fallback, not a method."""
from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum
from typing import Protocol

from fastapi import BackgroundTasks
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_token
from app.models import BackupCode, PendingRegistration, User
from app.models.base import utcnow


class Purpose(StrEnum):
    """What a code is for. A code issued for one purpose never works for another."""

    SIGNUP = "signup"
    LOGIN = "login"
    PASSWORD_RESET = "password_reset"
    SENSITIVE_ACTION = "sensitive_action"
    ENROL = "enrol"
    EMAIL_CLAIM = "email_claim"


@dataclass(frozen=True)
class Subject:
    """Whom a code is for: an existing user, a pending sign-up, or nobody (an unknown address: limits still apply).
    `subject_idx` is the blind index of the canonical email and keys every limit. `email` is the plaintext
    destination and is never logged."""

    user: User | None = None
    pending: PendingRegistration | None = None
    subject_idx: str = ""
    email: str = ""


class VerificationMethod(Protocol):
    key: str

    def is_enabled(self) -> bool: ...

    async def is_enrolled(self, db: AsyncSession, user: User) -> bool: ...

    async def begin(self, db: AsyncSession, subject: Subject, purpose: Purpose, *, ip_key: str, bg: BackgroundTasks) -> dict: ...

    async def verify(self, db: AsyncSession, subject: Subject, purpose: Purpose, proof: str) -> bool:
        """True = proven. False = wrong proof (the caller calls accounts.register_failure). Raises AppError when the
        proof can no longer succeed (expired, attempts used up) or the method is off."""
        ...


async def verify_backup_code(db: AsyncSession, user: User, code: str) -> bool:
    """An unused backup code of this user (case-insensitive). Consumed on success."""
    code = (code or "").strip()
    bc = (
        await db.execute(select(BackupCode).where(BackupCode.user_id == user.id, BackupCode.code_hash == hash_token(code.lower()), BackupCode.used_at.is_(None)))
    ).scalar_one_or_none()
    if bc is None:
        return False
    bc.used_at = utcnow()
    return True
