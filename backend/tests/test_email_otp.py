"""Email one-time codes (the `email_otp` verification method): hashed at rest, single use, bound to purpose and subject,
10 minutes, 5 attempts, resend cooldown, hourly send limits per subject AND per IP that look the same for unknown
accounts, never logged. Called on the service with a real DB session; users come from the real sign-up API."""
import asyncio
import logging
import uuid
from datetime import timedelta

import pytest
import pytest_asyncio
from fastapi import BackgroundTasks
from sqlalchemy import func, select
from sqlalchemy.exc import DBAPIError

from app.core import messaging
from app.core.config import get_settings
from app.core.db import SessionLocal, engine
from app.core.errors import AppError
from app.core.security import blind_index, decrypt_str
from app.models import EmailOtp, User
from app.models.base import utcnow
from app.services.accounts import lock_user, register_failure
from app.services.verification import email_otp as eotp_mod
from app.services.verification import registry
from app.services.verification.base import Purpose, Subject
from tests import helpers as h

M = registry.get("email_otp", require_enabled=False)


@pytest_asyncio.fixture
async def db():
    async with SessionLocal() as session:
        yield session


async def _load(db, uid: str) -> User:
    return (await db.execute(select(User).where(User.id == uuid.UUID(uid)))).scalar_one()


@pytest_asyncio.fixture
async def user(client, totp_clock, db) -> User:
    u = await h.register(client, totp_clock)
    row = await _load(db, u["id"])
    row.email = decrypt_str(row.email_enc)  # test convenience: the plaintext destination
    return row


def subj(u: User) -> Subject:
    return Subject(user=u, subject_idx=u.email_idx, email=decrypt_str(u.email_enc))


async def begin(db, subject: Subject, purpose: Purpose = Purpose.LOGIN, ip: str = "ip1") -> dict:
    bg = BackgroundTasks()
    out = await M.begin(db, subject, purpose, ip_key=ip, bg=bg)
    await db.commit()
    await bg()
    return out


def _code(e: pytest.ExceptionInfo) -> str:
    return e.value.detail["code"]


def _wrong(code: str) -> str:
    return "000000" if code != "000000" else "111111"


async def test_code_is_hashed_at_rest_and_single_use(email_otp_on, db, user):
    out = await begin(db, subj(user))
    assert out == {"resend_after": 60}
    code = h.email_code(user.email)
    assert len(code) == 6 and code.isdigit()
    row = (await db.execute(select(EmailOtp))).scalar_one()
    assert code not in row.code_hash and len(row.code_hash) == 64
    assert row.user_id == user.id and row.pending_registration_id is None and row.purpose == "login"
    assert await M.verify(db, subj(user), Purpose.LOGIN, code) is True
    await db.commit()
    with pytest.raises(AppError, match="otp_expired"):
        await M.verify(db, subj(user), Purpose.LOGIN, code)


async def test_code_bound_to_purpose_and_user(email_otp_on, client, totp_clock, db, user):
    other = await _load(db, (await h.register(client, totp_clock))["id"])
    await begin(db, subj(user), Purpose.LOGIN)
    code = h.email_code(user.email)
    with pytest.raises(AppError, match="otp_expired"):
        await M.verify(db, subj(user), Purpose.PASSWORD_RESET, code)
    with pytest.raises(AppError, match="otp_expired"):
        await M.verify(db, subj(other), Purpose.LOGIN, code)
    # another user's subject index with this user's row is still not this user's code
    with pytest.raises(AppError, match="otp_expired"):
        await M.verify(db, Subject(user=user, subject_idx=other.email_idx), Purpose.LOGIN, code)
    assert await M.verify(db, subj(user), Purpose.LOGIN, code) is True


async def test_expires_after_600_seconds(email_otp_on, db, user, monkeypatch):
    await begin(db, subj(user))
    code = h.email_code(user.email)
    start = utcnow()
    monkeypatch.setattr(eotp_mod, "_now", lambda: start + timedelta(seconds=601))
    with pytest.raises(AppError, match="otp_expired"):
        await M.verify(db, subj(user), Purpose.LOGIN, code)


async def test_five_wrong_then_even_right_code_fails(email_otp_on, db, user):
    await begin(db, subj(user))
    code = h.email_code(user.email)
    for _ in range(5):
        assert await M.verify(db, subj(user), Purpose.LOGIN, _wrong(code)) is False
    with pytest.raises(AppError) as e:
        await M.verify(db, subj(user), Purpose.LOGIN, code)
    assert _code(e) == "otp_attempts_exceeded"
    # destroyed, not paused; the attempts survived even though nobody committed after the wrong guesses
    with pytest.raises(AppError, match="otp_expired"):
        await M.verify(db, subj(user), Purpose.LOGIN, code)
    async with SessionLocal() as fresh:
        row = (await fresh.execute(select(EmailOtp))).scalar_one()
        assert row.attempts == 5 and row.consumed_at is not None


async def test_wrong_attempts_persist_when_the_caller_rolls_back(email_otp_on, db, user):
    await begin(db, subj(user))
    code = h.email_code(user.email)
    assert await M.verify(db, subj(user), Purpose.LOGIN, _wrong(code)) is False
    await db.rollback()  # the route raises invalid_code -> get_db rolls back
    async with SessionLocal() as fresh:
        assert (await fresh.execute(select(EmailOtp.attempts))).scalar_one() == 1


async def test_wrong_guess_leaves_the_callers_transaction_alone(email_otp_on, db, user):
    """verify() never commits or flushes the caller's work: a pending change stays pending and can be rolled back."""
    uid = user.id  # the rollback below expires the ORM objects
    await begin(db, subj(user))
    code = h.email_code(user.email)
    me = await lock_user(db, user.id)
    me.full_name = "Not Committed"  # pending, unflushed
    assert await M.verify(db, subj(user), Purpose.LOGIN, _wrong(code)) is False
    assert me in db.dirty  # still pending: nothing was flushed
    async with SessionLocal() as fresh:
        assert (await fresh.execute(select(User.full_name).where(User.id == uid))).scalar_one() != "Not Committed"
        assert (await fresh.execute(select(EmailOtp.attempts))).scalar_one() == 1  # yet the attempt is stored
    await db.rollback()
    async with SessionLocal() as fresh:
        assert (await fresh.execute(select(User.full_name).where(User.id == uid))).scalar_one() != "Not Committed"
        assert (await fresh.execute(select(EmailOtp.attempts))).scalar_one() == 1


async def test_wrong_guess_after_the_caller_flushed_commits_nothing_of_the_caller(email_otp_on, db, user):
    uid = user.id  # the rollback below expires the ORM objects
    await begin(db, subj(user))
    code = h.email_code(user.email)
    me = await lock_user(db, user.id)
    me.full_name = "Flushed Only"
    await db.flush()  # on SQLite the caller now holds the file's write lock: verify must not wait on it
    assert await M.verify(db, subj(user), Purpose.LOGIN, _wrong(code)) is False
    await db.rollback()
    async with SessionLocal() as fresh:
        assert (await fresh.execute(select(User.full_name).where(User.id == uid))).scalar_one() != "Flushed Only"
        # PostgreSQL: the attempt has its own transaction. SQLite (one writer): it rides in the caller's, see email_otp.py
        expected = 1 if engine.dialect.name == "postgresql" else 0
        assert (await fresh.execute(select(EmailOtp.attempts))).scalar_one() == expected


@pytest.mark.postgres
@pytest.mark.skipif(engine.dialect.name != "postgresql", reason="needs TEST_DATABASE_URL (PostgreSQL row locks)")
async def test_wrong_guess_keeps_the_callers_user_row_lock(email_otp_on, db, user):
    await begin(db, subj(user))
    code = h.email_code(user.email)
    await lock_user(db, user.id)
    assert await M.verify(db, subj(user), Purpose.LOGIN, _wrong(code)) is False
    async with SessionLocal() as other:
        with pytest.raises(DBAPIError):  # still locked by the caller
            await other.execute(select(User.id).where(User.id == user.id).with_for_update(nowait=True))
    await db.rollback()


@pytest.mark.postgres
@pytest.mark.skipif(engine.dialect.name != "postgresql", reason="needs TEST_DATABASE_URL (PostgreSQL row locks)")
async def test_parallel_wrong_guesses_never_lose_a_lockout_increment(email_otp_on, db, user):
    """The intended caller pattern lock_user -> verify -> register_failure, fired in parallel."""
    await begin(db, subj(user))
    code = h.email_code(user.email)
    n = get_settings().max_failed_logins - 1  # stay below the lock so the counter is not reset

    async def guess():
        async with SessionLocal() as s:
            u = await lock_user(s, user.id)
            if not await M.verify(s, subj(user), Purpose.LOGIN, _wrong(code)):
                await register_failure(s, u)

    await asyncio.gather(*[guess() for _ in range(n)])
    async with SessionLocal() as fresh:
        assert (await fresh.execute(select(User.failed_logins).where(User.id == user.id))).scalar_one() == n


async def test_parallel_wrong_guesses_get_at_most_five_tries(email_otp_on, db, user):
    """Runs on SQLite and on PostgreSQL (TEST_DATABASE_URL): the counter is one conditional UPDATE either way."""
    await begin(db, subj(user))
    code = h.email_code(user.email)

    async def guess(c: str):
        async with SessionLocal() as s:
            try:
                ok = await M.verify(s, subj(user), Purpose.LOGIN, c)
                await s.commit()
                return ok
            except AppError as e:
                return e.detail["code"]

    results = await asyncio.gather(*[guess(_wrong(code)) for _ in range(10)])
    assert results.count(False) == 5, results
    assert (await guess(code)) in ("otp_attempts_exceeded", "otp_expired")
    async with SessionLocal() as fresh:
        assert (await fresh.execute(select(EmailOtp.attempts))).scalar_one() == 5


async def test_resend_cooldown_60s_and_new_code_kills_old(email_otp_on, db, user, kv_clock):
    await begin(db, subj(user))
    old = h.email_code(user.email)
    with pytest.raises(AppError) as e:
        await begin(db, subj(user))
    assert _code(e) == "otp_cooldown" and e.value.status_code == 429
    # the cooldown is per purpose: a reset code may still be asked for
    await begin(db, subj(user), Purpose.PASSWORD_RESET)
    kv_clock["t"] += 61
    messaging.outbox.clear()
    await begin(db, subj(user))
    new = h.email_code(user.email)
    live_login = select(func.count()).select_from(EmailOtp).where(EmailOtp.consumed_at.is_(None), EmailOtp.purpose == "login")
    assert (await db.execute(live_login)).scalar_one() == 1  # the old login code was killed
    if new != old:
        assert await M.verify(db, subj(user), Purpose.LOGIN, old) is False  # checked against the new code only
    assert await M.verify(db, subj(user), Purpose.LOGIN, new) is True
    live = (await db.execute(select(func.count()).select_from(EmailOtp).where(EmailOtp.consumed_at.is_(None)))).scalar_one()
    assert live == 1  # only the reset code is left


async def test_five_sends_per_hour_per_subject_and_per_ip(email_otp_on, db, user, kv_clock):
    for i in range(5):
        await begin(db, subj(user), ip=f"ip-{i}")
        kv_clock["t"] += 61
    with pytest.raises(AppError) as e:
        await begin(db, subj(user), ip="ip-fresh")
    assert _code(e) == "otp_send_limit" and e.value.status_code == 429
    # per IP: five different addresses from one IP, the sixth is refused
    for i in range(5):
        await begin(db, Subject(subject_idx=blind_index(f"other{i}@example.com")), ip="shared-ip")
    with pytest.raises(AppError) as e:
        await begin(db, Subject(subject_idx=blind_index("other9@example.com")), ip="shared-ip")
    assert _code(e) == "otp_send_limit"
    # an hour later the subject may ask again
    kv_clock["t"] += 3600
    await begin(db, subj(user), ip="ip-later")


async def test_unknown_subject_hits_the_same_limits(email_otp_on, db, kv_clock):
    idx = blind_index("nobody@example.com")
    unknown = Subject(subject_idx=idx, email="nobody@example.com")
    assert await begin(db, unknown, Purpose.PASSWORD_RESET) == {"resend_after": 60}
    with pytest.raises(AppError) as e:
        await begin(db, unknown, Purpose.PASSWORD_RESET)
    assert _code(e) == "otp_cooldown"
    for i in range(4):
        kv_clock["t"] += 61
        await begin(db, unknown, Purpose.PASSWORD_RESET, ip=f"ip-{i}")
    kv_clock["t"] += 61
    with pytest.raises(AppError) as e:
        await begin(db, unknown, Purpose.PASSWORD_RESET, ip="ip-fresh")
    assert _code(e) == "otp_send_limit"
    assert (await db.execute(select(func.count()).select_from(EmailOtp))).scalar_one() == 0
    assert h.no_email_code("nobody@example.com") and messaging.outbox == []
    with pytest.raises(AppError, match="otp_expired"):
        await M.verify(db, unknown, Purpose.PASSWORD_RESET, "123456")


async def test_code_never_logged(email_otp_on, caplog, db, user):
    caplog.set_level(logging.DEBUG)
    await begin(db, subj(user))
    code = h.email_code(user.email)
    assert await M.verify(db, subj(user), Purpose.LOGIN, _wrong(code)) is False
    assert await M.verify(db, subj(user), Purpose.LOGIN, code) is True
    text = "\n".join(r.getMessage() for r in caplog.records)
    assert code not in text and user.email not in text


async def test_mail_is_in_the_users_language_and_names_the_purpose(email_otp_on, db, user):
    await begin(db, subj(user), Purpose.PASSWORD_RESET)
    m = h.sent("email", "email_otp", user.email)
    assert m.meta["code"] in m.body and "পাসওয়ার্ড রিসেট" in m.body  # Bangla is the default
    user.profile.language = "en"
    await db.commit()
    await begin(db, subj(user), Purpose.SIGNUP)
    m = h.sent("email", "email_otp", user.email)
    assert "sign-up" in m.body


async def test_method_disabled_by_default(client, db, user):
    assert registry.get("email_otp", require_enabled=False).is_enabled() is False
    with pytest.raises(AppError, match="method_disabled"):
        registry.get("email_otp")
    with pytest.raises(AppError, match="method_disabled"):
        await begin(db, subj(user))
    with pytest.raises(AppError, match="method_disabled"):
        await M.verify(db, subj(user), Purpose.LOGIN, "123456")


async def test_anonymous_sends_do_not_use_up_the_login_budget(email_otp_on, db, user, kv_clock):
    """I1: five password-reset sends an hour (anyone can trigger them) must not stop the owner's login code."""
    for i in range(5):
        await begin(db, subj(user), Purpose.PASSWORD_RESET, ip=f"anon-{i}")
        kv_clock["t"] += 61
    with pytest.raises(AppError) as e:  # the anonymous budget itself is still capped
        await begin(db, subj(user), Purpose.EMAIL_CLAIM, ip="anon-x")
    assert _code(e) == "otp_send_limit"
    messaging.outbox.clear()
    await begin(db, subj(user), Purpose.LOGIN, ip="owner-ip")
    assert not h.no_email_code(user.email)
    # and the authenticated budget is capped on its own
    for i in range(4):
        kv_clock["t"] += 61
        await begin(db, subj(user), Purpose.SENSITIVE_ACTION if i % 2 else Purpose.ENROL, ip=f"owner-{i}")
    kv_clock["t"] += 61
    with pytest.raises(AppError) as e:
        await begin(db, subj(user), Purpose.LOGIN, ip="owner-y")
    assert _code(e) == "otp_send_limit"
