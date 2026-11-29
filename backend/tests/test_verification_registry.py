"""The verification method registry: which methods exist, which are on, which a user enrolled. TOTP behaviour is the
same as before the registry (replay guard, +-1 step drift, ASCII digits only); backup codes are single use."""
import uuid

import pyotp
import pytest
import pytest_asyncio
from sqlalchemy import delete, func, select

from app.core.db import SessionLocal
from app.core.errors import AppError
from app.models import User, UserVerificationMethod
from app.services import totp_reenrol
from app.services.verification import registry
from app.services.verification.base import Purpose, Subject
from app.services.verification.registry import MethodState
from tests import helpers as h


@pytest_asyncio.fixture
async def db():
    async with SessionLocal() as session:
        yield session


@pytest_asyncio.fixture
async def account(client, totp_clock, db):
    u = await h.register(client, totp_clock)
    row = (await db.execute(select(User).where(User.id == uuid.UUID(u["id"])))).scalar_one()
    return u, row


def test_known_methods_in_config_order(settings):
    assert [m.key for m in registry.all_methods()] == ["totp", "email_otp"]
    assert [m.key for m in registry.enabled_methods()] == ["totp"]
    settings(verification_methods="email_otp,totp")
    assert [m.key for m in registry.enabled_methods()] == ["email_otp", "totp"]
    with pytest.raises(AppError, match="method_disabled"):
        registry.get("sms", require_enabled=False)


def test_require_method_dependency_is_404_when_off(settings):
    dep = registry.require_method("email_otp")
    with pytest.raises(AppError) as e:
        dep()
    assert e.value.status_code == 404 and e.value.detail["code"] == "method_disabled"
    settings(verification_methods="totp,email_otp")
    dep()
    registry.require_method("totp")()


async def test_totp_verify_behaviour_unchanged(account, db, totp_clock):
    u, user = account
    totp = registry.get("totp")
    s = Subject(user=user, subject_idx=user.email_idx)
    totp_clock["t"] += 300
    t = totp_clock["t"]
    code_prev, code_next = pyotp.TOTP(u["secret"]).at(t - 30), pyotp.TOTP(u["secret"]).at(t + 30)
    assert await totp.verify(db, s, Purpose.LOGIN, code_prev) is True  # one step behind: accepted
    assert await totp.verify(db, s, Purpose.LOGIN, code_prev) is False  # replay of the same step: refused
    assert await totp.verify(db, s, Purpose.LOGIN, code_next) is True  # one step ahead: accepted
    assert await totp.verify(db, s, Purpose.LOGIN, pyotp.TOTP(u["secret"]).at(t + 90)) is False  # three steps: refused
    arabic = pyotp.TOTP(u["secret"]).at(t + 300).translate(str.maketrans("0123456789", "٠١٢٣٤٥٦٧٨٩"))
    totp_clock["t"] += 300
    assert await totp.verify(db, s, Purpose.LOGIN, arabic) is False  # non-ASCII digits never match
    assert await totp.verify(db, s, Purpose.LOGIN, u["backup_codes"][0]) is False  # a backup code is not a TOTP
    assert await totp.is_enrolled(db, user) is True


async def test_backup_code_single_use(account, db):
    u, user = account
    assert await registry.verify_backup_code(db, user, u["backup_codes"][0]) is True
    assert await registry.verify_backup_code(db, user, u["backup_codes"][0]) is False
    assert await registry.verify_backup_code(db, user, "nope-nope-nope") is False
    # the transition wrapper keeps working for existing callers: TOTP or backup code
    assert await totp_reenrol.check_second_factor(db, user, u["backup_codes"][1].upper()) is True
    assert await totp_reenrol.check_second_factor(db, user, u["backup_codes"][1]) is False


async def test_enrolled_enabled_hides_disabled_methods(account, db, settings):
    _, user = account
    settings(verification_methods="totp,email_otp")
    await registry.enrol(db, user, "totp")
    await registry.enrol(db, user, "email_otp")
    await registry.mark_used(db, user, "email_otp")
    await db.commit()
    states = await registry.enrolled_enabled(db, user)
    assert [st.key for st in states] == ["email_otp", "totp"]  # last used first
    assert all(isinstance(st, MethodState) and st.enrolled_at is not None for st in states)
    assert states[0].last_used_at is not None and states[1].last_used_at is None
    settings(verification_methods="totp")
    assert [st.key for st in await registry.enrolled_enabled(db, user)] == ["totp"]


async def test_totp_from_before_the_registry_counts_as_enrolled(account, db):
    _, user = account
    # an account from before the registry: a confirmed authenticator but no method row (sign-up now writes one)
    await db.execute(delete(UserVerificationMethod).where(UserVerificationMethod.user_id == user.id))
    await db.commit()
    states = await registry.enrolled_enabled(db, user)
    assert [st.key for st in states] == ["totp"] and states[0].enrolled_at == user.totp_confirmed_at
    assert await registry.get("email_otp", require_enabled=False).is_enrolled(db, user) is False


async def test_enrol_is_idempotent_and_sets_verified_via_once(account, db, settings):
    _, user = account
    assert user.verified_via == "totp"  # the sign-up already enrolled it
    await registry.enrol(db, user, "totp")
    await registry.enrol(db, user, "email_otp")
    row = (await db.execute(select(UserVerificationMethod).where(UserVerificationMethod.method == "email_otp"))).scalar_one()
    row.disabled_at = row.enrolled_at
    await registry.enrol(db, user, "totp")
    await registry.enrol(db, user, "email_otp")  # re-enrolling a disabled method switches it back on
    await db.commit()
    assert user.verified_via == "totp"
    rows = (await db.execute(select(UserVerificationMethod).where(UserVerificationMethod.user_id == user.id))).scalars().all()
    assert sorted(r.method for r in rows) == ["email_otp", "totp"] and all(r.disabled_at is None for r in rows)
    assert (await db.execute(select(func.count()).select_from(UserVerificationMethod))).scalar_one() == 2
