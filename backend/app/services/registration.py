"""Sign-up with proof of ownership of BOTH the email address and the phone number.

register -> pending_registrations row (reserves nothing) + email link + SMS code
         -> /email/verify (link, any device)  and  /phone/verify (code, with the registration token)
         -> when both are proven: re-check that neither identifier belongs to an account, INSERT users (UNIQUE
            indexes are the final arbiter), PENDING_VERIFY -> existing TOTP setup -> PENDING_KYC.

The HTTP response of /auth/register is the same for every valid input: whether the email or phone is already in use
is never revealed to the requester. The real owner of an already-registered email gets a "you already have an
account" mail instead of a link.
"""
from __future__ import annotations

import uuid
from datetime import timedelta

import jwt
from fastapi import BackgroundTasks, Request
from sqlalchemy import delete, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import kv
from app.core.config import get_settings
from app.core.deps import audit
from app.core.errors import bad_request, conflict, too_many
from app.core.messaging import send_email
from app.core.net import client_ip, rate_key_ip
from app.core.security import (
    blind_index,
    create_jwt,
    decode_jwt,
    decrypt_str,
    encrypt_str,
    hash_password,
    hash_token,
    new_opaque_token,
    new_totp_secret,
    normalize_bd_phone,
    normalize_email,
    validate_password_strength,
)
from app.models import Institution, PendingRegistration, Profile, User, UserRole
from app.models.base import utcnow
from app.models.enums import AccountStatus, Role, RoleStatus
from app.schemas.api import RegisterIn
from app.services import otp, templates
from app.services.accounts import totp_setup_payload

PURPOSE = "reg"


def _token_for(p: PendingRegistration) -> str:
    return create_jwt(str(p.id), "registration", get_settings().registration_hours * 60)


async def _send_email_link(bg: BackgroundTasks, db: AsyncSession, p: PendingRegistration, email: str) -> None:
    """Per-address daily cap (always on) stops anyone from flooding a stranger's inbox through this form."""
    s = get_settings()
    allowed, retry = await kv.get_kv().hit(f"mail-addr:{p.email_idx}", s.email_per_address_per_day, 86400)
    if not allowed:
        raise too_many("email_limit", "Too many emails sent to this address today.", retry_after=retry)
    taken = (await db.execute(select(User.id).where(User.email_idx == p.email_idx))).first()
    raw = new_opaque_token(32)
    p.email_token_hash, p.email_token_expires_at = hash_token(raw), utcnow() + timedelta(hours=s.email_token_hours)
    if taken:
        subject, body = templates.email("reg_already", p.language, login=f"{s.frontend_base_url}/login")
        bg.add_task(send_email, email, "reg_already", subject, body, {})
    else:
        link = f"{s.frontend_base_url}/verify-email?t={raw}"
        subject, body = templates.email("reg_verify", p.language, link=link, hours=s.email_token_hours)
        bg.add_task(send_email, email, "reg_verify", subject, body, {"token": raw, "link": link})


async def start(db: AsyncSession, body: RegisterIn, request: Request, bg: BackgroundTasks) -> dict:
    s = get_settings()
    problems = validate_password_strength(body.password)
    if problems:
        raise bad_request("weak_password", "Password needs: " + ", ".join(problems))
    phone = normalize_bd_phone(body.phone)
    if phone is None:
        raise bad_request("invalid_phone", "Use a Bangladeshi mobile number, e.g. 01XXXXXXXXX")
    inst = (await db.execute(select(Institution).where(Institution.id == body.institution_id, Institution.is_active))).scalar_one_or_none()
    if inst is None:
        raise bad_request("unknown_institution")

    now = utcnow()
    email_clean = str(body.email).strip().lower()
    p = PendingRegistration(
        email_enc=encrypt_str(email_clean), email_idx=blind_index(normalize_email(email_clean)),
        phone_enc=encrypt_str(phone), phone_idx=blind_index(phone),
        password_hash=hash_password(body.password), full_name=body.full_name.strip(), profession=body.profession,
        institution_id=inst.id, department=body.department, batch_year=body.batch_year, area_id=body.area_id,
        language=body.language, email_token_expires_at=now, ip=client_ip(request), created_at=now,
        expires_at=now + timedelta(hours=s.registration_hours),
    )
    db.add(p)
    await db.flush()
    await _send_email_link(bg, db, p, email_clean)
    resend = await otp.issue(PURPOSE, str(p.id), phone, p.phone_idx, rate_key_ip(request), bg, "reg_otp")
    await audit(db, "auth.register_started", None, "pending_registration", p.id, request)
    return {"registration_token": _token_for(p), "resend_after": resend, "expires_at": p.expires_at}


async def load(db: AsyncSession, registration_token: str) -> PendingRegistration:
    try:
        rid = uuid.UUID(decode_jwt(registration_token, "registration")["sub"])
    except (jwt.PyJWTError, ValueError) as e:
        raise bad_request("registration_expired") from e
    p = (await db.execute(select(PendingRegistration).where(PendingRegistration.id == rid))).scalar_one_or_none()
    if p is None or p.expires_at <= utcnow():
        raise bad_request("registration_expired")
    return p


async def _complete(db: AsyncSession, p: PendingRegistration, request: Request) -> None:
    """Both identifiers proven: turn the pending row into an account, unless one of them is already taken."""
    if not (p.email_verified_at and p.phone_verified_at) or p.completed_user_id:
        return
    clash = (await db.execute(select(User.id).where(or_(User.email_idx == p.email_idx, User.phone_idx == p.phone_idx)))).first()
    user = None
    if not clash:
        secret = new_totp_secret()
        user = User(
            email_enc=p.email_enc, email_idx=p.email_idx, phone_enc=p.phone_enc, phone_idx=p.phone_idx,
            email_verified_at=p.email_verified_at, phone_verified_at=p.phone_verified_at,
            password_hash=p.password_hash, full_name=p.full_name, status=AccountStatus.PENDING_VERIFY, totp_secret_enc=encrypt_str(secret),
        )
        user.profile = Profile(profession=p.profession, institution_id=p.institution_id, department=p.department, batch_year=p.batch_year, area_id=p.area_id, language=p.language)
        user.roles.append(UserRole(role=Role.USER, status=RoleStatus.APPROVED))
        try:
            async with db.begin_nested():
                db.add(user)
                await db.flush()
        except IntegrityError:  # lost a race with a parallel sign-up for the same email/phone
            user = None
    if user is None:
        await audit(db, "auth.register_identifier_in_use", None, "pending_registration", p.id, request)
        await db.delete(p)
        await db.commit()
        raise conflict("identifier_in_use", "This email or phone already has an account. Log in, or contact support.")
    p.completed_user_id, p.password_hash = user.id, ""  # the hash now lives only on the user
    await audit(db, "auth.register", user, "user", user.id, request)


async def verify_email(db: AsyncSession, token: str, request: Request) -> dict:
    """Called by the /verify-email page (POST, never GET: mail scanners prefetch links). Verifies, nothing more:
    no session and no TOTP secret is handed to whoever holds the link."""
    p = (await db.execute(select(PendingRegistration).where(PendingRegistration.email_token_hash == hash_token(token or "")))).scalar_one_or_none()
    if p is None or p.email_token_expires_at <= utcnow() or p.expires_at <= utcnow():
        raise bad_request("invalid_link")
    if (await db.execute(select(User.id).where(User.email_idx == p.email_idx))).first():
        raise bad_request("invalid_link")  # an "already registered" mail carries no usable token, but be sure
    p.email_token_hash = None  # single use
    p.email_verified_at = utcnow()
    await audit(db, "auth.email_verified", None, "pending_registration", p.id, request)
    await _complete(db, p, request)
    return {"status": "verified", "phone_verified": p.phone_verified_at is not None}


async def verify_phone(db: AsyncSession, p: PendingRegistration, code: str, request: Request) -> dict:
    if p.phone_verified_at is None:
        await otp.check(PURPOSE, str(p.id), code)
        p.phone_verified_at = utcnow()
        await audit(db, "auth.phone_verified", None, "pending_registration", p.id, request)
        await _complete(db, p, request)
    return await status(db, p)


async def resend_sms(db: AsyncSession, p: PendingRegistration, request: Request, bg: BackgroundTasks) -> dict:
    if p.phone_verified_at:
        raise bad_request("already_verified")
    resend = await otp.issue(PURPOSE, str(p.id), decrypt_str(p.phone_enc), p.phone_idx, rate_key_ip(request), bg, "reg_otp")
    return {"resend_after": resend}


async def resend_email(db: AsyncSession, p: PendingRegistration, bg: BackgroundTasks) -> dict:
    if p.email_verified_at:
        raise bad_request("already_verified")
    await _send_email_link(bg, db, p, decrypt_str(p.email_enc))
    return {"status": "sent"}


async def status(db: AsyncSession, p: PendingRegistration) -> dict:
    out: dict = {
        "email_verified": p.email_verified_at is not None,
        "phone_verified": p.phone_verified_at is not None,
        "sms_failed": await otp.sms_failed(PURPOSE, str(p.id)),
        "resend_after": await otp.resend_after(PURPOSE, str(p.id)),
        "completed": p.completed_user_id is not None,
        "setup": None,
    }
    if p.completed_user_id:
        user = (await db.execute(select(User).where(User.id == p.completed_user_id))).scalar_one_or_none()
        if user and user.totp_confirmed_at is None:  # only the holder of the registration token gets the secret
            out["setup"] = totp_setup_payload(user)
    return out


async def sweep_expired_registrations(db: AsyncSession) -> int:
    """For the scheduler. Correctness does not depend on it: expired rows are ignored on read."""
    res = await db.execute(delete(PendingRegistration).where(PendingRegistration.expires_at <= utcnow()))
    await db.commit()
    return res.rowcount or 0
