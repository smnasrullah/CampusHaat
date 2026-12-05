"""Sign-up: the details first, then proof of identity with ONE enabled verification method.

One sign-up = one account of ONE type (user / delivery / shop; admins are made by an admin). Every "is it taken"
check is per (account_type, email or phone): the same person may hold one account of each type.

register         -> pending_registrations row (reserves nothing, sends nothing) + registration_token
register/method  -> totp: a secret is stored (encrypted) on the pending row and shown once per call (same secret)
                    email_otp: a 6-digit code is mailed to the address (or "you already have an account" if it has one)
proof            -> register/totp/confirm or register/email-otp/verify: re-check that neither identifier belongs to an
                    account of that type, INSERT users (UNIQUE indexes are the final arbiter): a `user` account is ACTIVE
                    at once (no NID); delivery / shop start in PENDING_KYC with their DeliveryProfile / Shop (approval
                    pending). An account nobody ever finished verifying is taken over instead (docs/03 "Unfinished
                    accounts").

Every Subject is built from the STORED pending row, never from request input. The HTTP answers of /auth/register and
of the email send are the same for every valid input: whether the address already has an account is never revealed
to the requester. For a taken address a code row is still created (and never mailed), so a guess answers exactly like
a wrong guess for a free address.
"""
from __future__ import annotations

import json
import re
import uuid
from datetime import timedelta

import jwt
from fastapi import BackgroundTasks, Request, Response
from sqlalchemy import delete, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import kv
from app.core.config import KNOWN_METHODS, get_settings
from app.core.deps import audit
from app.core.errors import bad_request, conflict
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
    new_backup_codes,
    new_totp_secret,
    normalize_bd_phone,
    normalize_email,
    totp_uri,
    validate_password_strength,
    verify_totp,
)
from app.models import (
    Area,
    BackupCode,
    DeliveryProfile,
    Institution,
    KycSubmission,
    PendingRegistration,
    Profile,
    Shop,
    User,
    UserSession,
    UserVerificationMethod,
)
from app.models.base import utcnow
from app.models.enums import AccountStatus, AccountType, ApprovalStatus
from app.schemas.api import RegisterIn, TokenOut
from app.services import templates
from app.services.accounts import issue_session, lock_user, token_out
from app.services.verification import claims, registry
from app.services.verification.base import Purpose, Subject


RESUME_AFTER = timedelta(hours=1)  # an unfinished account sharing only one identifier must be at least this old


def _token_for(p: PendingRegistration) -> str:
    return create_jwt(str(p.id), "registration", get_settings().registration_hours * 60)


def methods_status() -> list[dict]:
    """Every known method, in config order, and whether it is switched on."""
    enabled = set(get_settings().enabled_methods)
    return [{"key": k, "enabled": k in enabled} for k in KNOWN_METHODS]


async def start(db: AsyncSession, body: RegisterIn, request: Request) -> dict:
    s = get_settings()
    problems = validate_password_strength(body.password)
    if problems:
        raise bad_request("weak_password", "Password needs: " + ", ".join(problems))
    phone = normalize_bd_phone(body.phone)
    if phone is None:
        raise bad_request("invalid_phone", "Use a Bangladeshi mobile number, e.g. 01XXXXXXXXX")
    account_type = AccountType(body.account_type)
    institution_id, details = None, None
    if account_type == AccountType.USER:
        inst = (await db.execute(select(Institution).where(Institution.id == body.institution_id, Institution.is_active))).scalar_one_or_none()
        if inst is None:
            raise bad_request("unknown_institution")
        institution_id = inst.id
    else:
        details = await _type_details(db, body)

    now = utcnow()
    email_clean = str(body.email).strip().lower()
    p = PendingRegistration(
        account_type=account_type,
        email_enc=encrypt_str(email_clean), email_idx=blind_index(normalize_email(email_clean)),
        phone_enc=encrypt_str(phone), phone_idx=blind_index(phone),
        password_hash=hash_password(body.password), full_name=body.full_name.strip(), profession=body.profession,
        institution_id=institution_id, department=body.department, batch_year=body.batch_year, area_id=body.area_id,
        details_enc=encrypt_str(json.dumps(details)) if details is not None else None,
        language=body.language, email_token_expires_at=now, ip=client_ip(request), created_at=now,
        expires_at=now + timedelta(hours=s.registration_hours),
    )
    db.add(p)
    await db.flush()
    await audit(db, "auth.register_started", None, "pending_registration", p.id, request)
    return {"registration_token": _token_for(p), "expires_at": p.expires_at, "methods": [m.key for m in registry.enabled_methods()]}


async def _area_ids_exist(db: AsyncSession, ids: list[uuid.UUID]) -> bool:
    found = set((await db.execute(select(Area.id).where(Area.id.in_(ids)))).scalars())
    return found == set(ids)


async def _type_details(db: AsyncSession, body: RegisterIn) -> dict:
    """The delivery / shop part of a sign-up, checked against the reference data, as stored (encrypted) until proof."""
    if body.delivery is not None:
        d = body.delivery
        areas = [d.base_area_id, *d.service_area_ids]
        if not await _area_ids_exist(db, areas):
            raise bad_request("unknown_area")
        return {
            "vehicle": d.vehicle.value, "base_area_id": str(d.base_area_id), "address": d.address.strip(),
            "service_area_ids": list(dict.fromkeys(str(a) for a in d.service_area_ids)),
        }
    sh = body.shop
    assert sh is not None  # RegisterIn guarantees it for a shop sign-up
    if not await _area_ids_exist(db, [sh.area_id]):
        raise bad_request("unknown_area")
    return {
        "name": sh.name.strip(), "description": (sh.description or "").strip() or None, "address": sh.address.strip(),
        "area_id": str(sh.area_id), "trade_license": (sh.trade_license or "").strip() or None, "lat": sh.lat, "lng": sh.lng,
    }


def _shop_slug(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "shop"
    return f"{base[:160]}-{uuid.uuid4().hex[:6]}"


def _attach_type_rows(db: AsyncSession, user: User, p: PendingRegistration) -> None:
    """The delivery profile or the shop of a new delivery / shop account, waiting for the admin's approval."""
    if p.details_enc is None:
        return
    d = json.loads(decrypt_str(p.details_enc))
    if p.account_type == AccountType.DELIVERY:
        db.add(DeliveryProfile(
            user_id=user.id, vehicle=d["vehicle"], base_area_id=uuid.UUID(d["base_area_id"]), address=d["address"],
            service_area_ids=d["service_area_ids"], approval_status=ApprovalStatus.PENDING,
        ))
    elif p.account_type == AccountType.SHOP:
        db.add(Shop(
            owner_id=user.id, name=d["name"], slug=_shop_slug(d["name"]), description=d["description"], address=d["address"],
            area_id=uuid.UUID(d["area_id"]), lat=d["lat"], lng=d["lng"],
            trade_license_enc=encrypt_str(d["trade_license"]) if d["trade_license"] else None, approval_status=ApprovalStatus.PENDING,
        ))


async def load(db: AsyncSession, registration_token: str | None, *, lock: bool = False) -> PendingRegistration:
    """The pending sign-up named by a valid registration token; expired, unknown or already completed ->
    registration_expired. lock=True serialises parallel proofs of one sign-up (PostgreSQL row lock)."""
    try:
        rid = uuid.UUID(decode_jwt(registration_token or "", "registration")["sub"])
    except (jwt.PyJWTError, ValueError, KeyError) as e:
        raise bad_request("registration_expired") from e
    stmt = select(PendingRegistration).where(PendingRegistration.id == rid)
    if lock and db.bind is not None and db.bind.dialect.name == "postgresql":
        stmt = stmt.with_for_update()
    p = (await db.execute(stmt)).scalar_one_or_none()
    if p is None or p.expires_at <= utcnow() or p.completed_user_id is not None:
        raise bad_request("registration_expired")
    return p


def _subject(p: PendingRegistration) -> Subject:
    # from the stored row only: the blind index of the canonical address and the address itself
    return Subject(pending=p, subject_idx=p.email_idx, email=decrypt_str(p.email_enc))


async def choose_method(db: AsyncSession, p: PendingRegistration, method: str, request: Request, bg: BackgroundTasks) -> dict:
    m = registry.get(method)  # unknown or switched off -> 404 method_disabled
    if m.key == "email_otp":
        return await send_email_code(db, p, request, bg)
    if await claims.address_reclaimed(db, p.email_idx, p.account_type):  # a reclaimed address must prove the mailbox again
        raise bad_request("email_verification_required")
    if p.totp_secret_enc is None:  # one secret per sign-up: asking again shows the same one
        p.totp_secret_enc = encrypt_str(new_totp_secret())
    p.verify_method = "totp"
    secret = decrypt_str(p.totp_secret_enc)
    return {"totp_uri": totp_uri(secret, decrypt_str(p.email_enc)), "totp_secret": secret}


async def send_email_code(db: AsyncSession, p: PendingRegistration, request: Request, bg: BackgroundTasks) -> dict:
    """Mail a sign-up code. If the address already has an account the owner gets "you already have an account"
    instead: the same limits run, a code row is still stored (so a guess answers like any wrong guess) but the code is
    thrown away, and the response is identical."""
    method = registry.get("email_otp")
    p.verify_method = "email_otp"
    subject = _subject(p)
    taken = (await db.execute(select(User.id).where(User.account_type == p.account_type, User.email_idx == p.email_idx))).first() is not None
    taken = taken and await _unfinished_account(db, p, via="email_otp") is None  # whoever proves the mailbox may finish that one
    out = await method.begin(db, subject, Purpose.SIGNUP, ip_key=rate_key_ip(request), bg=BackgroundTasks() if taken else bg)
    if taken:
        s = get_settings()
        subj, body = templates.email("reg_already", p.language, login=f"{s.frontend_base_url}{login_path(p.account_type)}")
        bg.add_task(send_email, subject.email, "reg_already", subj, body, {})
    return out


async def confirm_totp(db: AsyncSession, p: PendingRegistration, code: str, request: Request, response: Response, bg: BackgroundTasks) -> TokenOut:
    registry.get("totp")
    if await claims.address_reclaimed(db, p.email_idx, p.account_type):  # chosen before the address was released
        raise bad_request("email_verification_required")
    s = get_settings()
    # 5 tries per sign-up, on top of the per-IP limit of the route
    if await kv.get_kv().incr(f"reg-totp-att:{p.id}", s.registration_hours * 3600) > s.otp_max_attempts:
        raise bad_request("otp_attempts_exceeded")
    step = verify_totp(decrypt_str(p.totp_secret_enc), code) if p.totp_secret_enc else None
    if step is None:
        raise bad_request("invalid_code")
    user = await _complete(db, p, request, via="totp", totp_step=step)
    codes = new_backup_codes()
    for c in codes:
        db.add(BackupCode(user_id=user.id, code_hash=hash_token(c)))
    access = await issue_session(db, user, request, response, bg)
    return token_out(request, access, user, codes)


async def verify_email_code(db: AsyncSession, p: PendingRegistration, code: str, request: Request, response: Response, bg: BackgroundTasks) -> TokenOut:
    # nothing of this subject's email_otps is written in this transaction before verify (its caller contract)
    if not await registry.get("email_otp").verify(db, _subject(p), Purpose.SIGNUP, code):
        raise bad_request("invalid_code")
    user = await _complete(db, p, request, via="email_otp")
    access = await issue_session(db, user, request, response, bg)
    return token_out(request, access, user)


def login_path(account_type: AccountType) -> str:
    """The web app's sign-in page of each account type."""
    return "/login" if account_type == AccountType.USER else f"/{account_type.value}/login"


def _same_person(p: PendingRegistration):
    return or_(User.email_idx == p.email_idx, User.phone_idx == p.phone_idx)


async def _replace_type_rows(db: AsyncSession, user: User, p: PendingRegistration) -> None:
    """An unfinished delivery / shop account taken over: its details are the new sign-up's."""
    await db.execute(delete(DeliveryProfile).where(DeliveryProfile.user_id == user.id))
    await db.execute(delete(Shop).where(Shop.owner_id == user.id))
    await db.flush()
    _attach_type_rows(db, user, p)


async def _unfinished_account(db: AsyncSession, p: PendingRegistration, *, via: str, lock: bool = False) -> User | None:
    """The account this sign-up may finish instead of being refused (docs/03 "Unfinished accounts"), or None.

    Only ONE account may hold the email or the phone, and nobody may ever have got anywhere with it. The same email and
    phone pair resumes at once; one of the two only after RESUME_AFTER. An account whose mailbox or phone was proven
    (sign-up before 0011) is finished only by proving that mailbox again: an authenticator proves neither."""
    ids = (await db.execute(select(User.id).where(User.account_type == p.account_type, _same_person(p)))).scalars().all()
    if len(ids) != 1:
        return None
    user = await lock_user(db, ids[0]) if lock else (await db.execute(select(User).where(User.id == ids[0]))).scalar_one()
    if user.status != AccountStatus.PENDING_VERIFY or user.must_change_password:
        return None
    if any((user.verified_via, user.totp_confirmed_at, user.last_login_at, user.blocked_reason, user.username)):
        return None
    for model in (UserVerificationMethod, KycSubmission, UserSession):
        if (await db.execute(select(model.id).where(model.user_id == user.id).limit(1))).first():
            return None
    if (user.email_verified_at or user.phone_verified_at) and not (via == "email_otp" and user.email_idx == p.email_idx):
        return None
    same_pair = user.email_idx == p.email_idx and user.phone_idx == p.phone_idx
    return user if same_pair or user.created_at <= utcnow() - RESUME_AFTER else None


async def _complete(db: AsyncSession, p: PendingRegistration, request: Request, *, via: str, totp_step: int | None = None) -> User:
    """Identity proven with `via`: turn the pending row into an account, unless the email or phone is already taken by
    an account of the same type. An account nobody ever finished is taken over instead (_unfinished_account)."""
    clash = (await db.execute(select(User.id).where(User.account_type == p.account_type, _same_person(p)))).first()
    unfinished = await _unfinished_account(db, p, via=via, lock=True) if clash else None
    user = None
    if not clash or unfinished:
        now, totp = utcnow(), via == "totp"
        needs_nid = p.account_type.needs_nid
        values = dict(
            account_type=p.account_type,
            email_enc=p.email_enc, email_idx=p.email_idx, phone_enc=p.phone_enc, phone_idx=p.phone_idx,
            email_verified_at=now if via == "email_otp" else None, phone_verified_at=None,
            password_hash=p.password_hash, full_name=p.full_name,
            status=AccountStatus.PENDING_KYC if needs_nid else AccountStatus.ACTIVE,
            kyc_deadline=now + timedelta(days=get_settings().kyc_grace_days) if needs_nid else None, verified_via=via,
            totp_secret_enc=p.totp_secret_enc if totp else None, totp_confirmed_at=now if totp else None,
            totp_last_step=totp_step if totp else None, totp_pending_secret_enc=None, failed_logins=0, locked_until=None,
        )
        profile = dict(
            profession=p.profession, institution_id=p.institution_id, department=p.department, batch_year=p.batch_year,
            area_id=p.area_id, language=p.language,
        )
        try:
            async with db.begin_nested():
                if unfinished is None:
                    user = User(**values)
                    user.profile = Profile(**profile)
                    db.add(user)
                    await db.flush()
                    _attach_type_rows(db, user, p)
                else:
                    user = unfinished
                    for name, value in values.items():
                        setattr(user, name, value)
                    if user.profile is None:
                        user.profile = Profile(**profile)
                    for name, value in profile.items():
                        setattr(user.profile, name, value)
                    await _replace_type_rows(db, user, p)
                    await db.execute(delete(BackupCode).where(BackupCode.user_id == user.id))
                await db.flush()
        except IntegrityError:  # lost a race with a parallel sign-up for the same email/phone
            user = None
    if user is None:
        await audit(db, "auth.register_identifier_in_use", None, "pending_registration", p.id, request)
        await db.delete(p)
        await db.commit()
        raise conflict("identifier_in_use", "This email or phone already has an account. Log in, or contact support.")
    await registry.enrol(db, user, via)
    p.completed_user_id, p.password_hash, p.totp_secret_enc, p.details_enc = user.id, "", None, None  # now only on the user
    if unfinished is not None:
        await audit(db, "auth.register_resumed", user, "user", user.id, request, via=via)
    await audit(db, "auth.register", user, "user", user.id, request, via=via)
    return user


async def sweep_expired_registrations(db: AsyncSession) -> int:
    """For the scheduler. Correctness does not depend on it: expired rows are ignored on read."""
    res = await db.execute(delete(PendingRegistration).where(PendingRegistration.expires_at <= utcnow()))
    await db.commit()
    return res.rowcount or 0
