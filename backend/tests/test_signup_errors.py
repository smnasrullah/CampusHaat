"""Sign-up that fails must say why, and a half-configured server must say so at startup.

The report this file guards against: "Create account" answered a generic banner because the API was newer than the
database it read (migration 0011 not applied) and nothing noticed until the INSERT failed."""
import logging
from datetime import timedelta

import pytest
from sqlalchemy import func, select

from app.core.config import get_settings
from app.core import db
from app.core.db import SessionLocal
from app.core.security import blind_index, encrypt_str, hash_password, new_totp_secret, normalize_bd_phone, normalize_email
from app.main import run_startup_checks
from app.models import KycSubmission, PendingRegistration, Profile, User, UserSession
from app.models.base import utcnow
from app.models.enums import AccountStatus, AccountType, Profession
from app.services import readiness
from tests import helpers as h

OLD_PASSWORD = "Old-Passw0rd-1"


def _code(r) -> str:
    return r.json()["detail"]["code"]


def _fields(r) -> dict[str, str]:
    return {f["field"]: f["code"] for f in r.json()["detail"]["fields"]}


async def _count(model) -> int:
    async with SessionLocal() as db:
        return (await db.execute(select(func.count()).select_from(model))).scalar_one()


async def _body(**kw) -> dict:
    return h.reg_body("new.person@gmail.com", "01912345678", await h.first_institution_id()) | kw


# ------------------------------------------------------------ what the form sends
async def test_the_reported_form_is_accepted(client):
    r = await client.post("/auth/register", json=await _body(batch_year=2022, department=None, language="bn"))
    assert r.status_code == 202, r.text


async def test_empty_optional_fields_mean_not_given(client):
    r = await client.post("/auth/register", json=await _body(department="", batch_year="", area_id=""))
    assert r.status_code == 202, r.text
    async with SessionLocal() as db:
        p = (await db.execute(select(PendingRegistration))).scalar_one()
    assert (p.department, p.batch_year, p.area_id) == (None, None, None)


@pytest.mark.parametrize("value", ["missing", None, ""])
async def test_no_institution_names_the_field(client, value):
    body = await _body()
    if value == "missing":
        del body["institution_id"]
    else:
        body["institution_id"] = value
    r = await client.post("/auth/register", json=body)
    assert r.status_code == 422 and _code(r) == "validation_error", r.text
    assert _fields(r) == {"institution_id": "required"}


async def test_institution_that_is_not_one(client):
    r = await client.post("/auth/register", json=await _body(institution_id="not-an-id"))
    assert r.status_code == 422 and _fields(r) == {"institution_id": "invalid"}
    r = await client.post("/auth/register", json=await _body(institution_id="00000000-0000-0000-0000-000000000000"))
    assert r.status_code == 400 and _code(r) == "unknown_institution"


@pytest.mark.parametrize(
    "change,field,code",
    [
        ({"email": "nobody"}, "email", "invalid_email"),
        ({"email": "a b@gmail.com"}, "email", "invalid_email"),
        ({"email": ""}, "email", "required"),
        ({"password": "Short1a"}, "password", "too_short"),
        ({"password": "A1" + "a" * 130}, "password", "too_long"),
        ({"full_name": "   "}, "full_name", "required"),
        ({"full_name": "A"}, "full_name", "too_short"),
        ({"batch_year": 1200}, "batch_year", "out_of_range"),
        ({"batch_year": "twenty"}, "batch_year", "invalid_number"),
        ({"profession": "pilot"}, "profession", "invalid_choice"),
        ({"accept_terms": False}, "accept_terms", "required"),
    ],
)
async def test_each_bad_field_has_its_own_code(client, change, field, code):
    r = await client.post("/auth/register", json=await _body(**change))
    assert r.status_code == 422 and _code(r) == "validation_error", r.text
    assert _fields(r) == {field: code}, r.text


@pytest.mark.parametrize("phone", ["12345", "01212345678", "0191234567", "019123456789", "+15551234567", "0191234567a"])
async def test_each_bad_phone_is_invalid_phone(client, phone):
    r = await client.post("/auth/register", json=await _body(phone=phone))
    assert r.status_code == 400 and _code(r) == "invalid_phone", r.text


@pytest.mark.parametrize("password", ["alllowercase1", "ALLUPPERCASE1", "NoDigitsHereAtAll"])
async def test_each_weak_password_is_weak_password(client, password):
    r = await client.post("/auth/register", json=await _body(password=password))
    assert r.status_code == 400 and _code(r) == "weak_password", r.text


async def test_a_validation_answer_never_echoes_what_was_sent(client):
    r = await client.post("/auth/register", json=await _body(password="Sekrit1", phone=12345678901))
    assert r.status_code == 422 and "Sekrit1" not in r.text and "12345678901" not in r.text


@pytest.mark.parametrize("typed", ["০১৯১২৩৪৫৬৭৮", "019১২৩৪৫৬৭৮", "+880১৯১২৩৪৫৬৭৮", "019-1234 5678"])
def test_a_phone_is_one_phone_in_any_digits(typed):
    """One phone = one account: Bangla digits must not make a second blind index for the same number."""
    assert normalize_bd_phone(typed) == "+8801912345678"


# ------------------------------------------------------------ unexpected errors
async def test_every_response_has_a_request_id(client):
    a = await client.get("/auth/config")
    b = await client.post("/auth/register", json={})
    assert a.headers["x-request-id"] and b.headers["x-request-id"] and a.headers["x-request-id"] != b.headers["x-request-id"]


async def test_a_client_cannot_choose_the_request_id(client):
    r = await client.get("/auth/config", headers={"X-Request-ID": "forged\\nINFO fake"})
    assert r.headers["x-request-id"] != "forged\\nINFO fake"


async def test_unexpected_error_is_server_error_with_a_request_id_and_no_traceback(client, monkeypatch, caplog):
    from app.services import registration

    async def boom(db, body, request):
        raise RuntimeError("boom for secret.person@gmail.com phone +8801912345678")

    monkeypatch.setattr(registration, "start", boom)
    r = await client.post("/auth/register", json=await _body())
    assert r.status_code == 500
    rid = r.headers["x-request-id"]
    assert r.json() == {"detail": {"code": "server_error", "request_id": rid}}
    assert "boom" not in r.text and "Traceback" not in r.text
    logged = "\n".join(rec.getMessage() for rec in caplog.records)
    assert rid in logged and "RuntimeError: boom" in logged and "test_signup_errors.py" in logged  # diagnosable
    assert "secret.person" not in logged and "1912345678" not in logged  # and without PII
    assert r.headers["x-content-type-options"] == "nosniff"


async def test_a_failing_validation_inside_the_server_logs_no_input(client, monkeypatch, caplog):
    from app.schemas.api import LoginIn
    from app.services import registration

    secret = "".join(["Hunter2", "-Super-Secret"])  # joined, so the value is in no source line of the traceback

    async def bad(db, body, request):
        LoginIn(identifier="x", password=secret * 20)

    monkeypatch.setattr(registration, "start", bad)
    r = await client.post("/auth/register", json=await _body())
    assert r.status_code == 500 and _code(r) == "server_error"
    logged = "\n".join(rec.getMessage() for rec in caplog.records)
    assert "ValidationError" in logged and "Hunter2" not in logged


# ------------------------------------------------------------ startup: secrets
@pytest.mark.parametrize(
    "setting,value",
    [
        ("encryption_key", "not-a-fernet-key"),
        ("encryption_key", "c2hvcnQ="),
        ("encryption_keys", "Zm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyZm9vYmFyMTI=,broken"),
        ("secret_key", ""),
        ("secret_key", "too-short"),
        ("hmac_key", ""),
        ("hmac_key", "too-short"),
    ],
)
def test_startup_refuses_a_malformed_secret(settings, setting, value):
    settings(**{setting: value})
    with pytest.raises(RuntimeError) as e:
        run_startup_checks()
    message = str(e.value)
    assert setting.upper() in message and "make secrets" in message
    assert not value or value not in message  # never print a secret


def test_startup_accepts_real_secrets(settings):
    from cryptography.fernet import Fernet

    settings(encryption_key=Fernet.generate_key().decode(), secret_key="s" * 48, hmac_key="h" * 48)
    run_startup_checks()


def test_unset_secrets_are_fine_in_development_only():
    from app.core.config import Settings

    assert Settings(_env_file=None, secret_key=Settings.model_fields["secret_key"].default, hmac_key=Settings.model_fields["hmac_key"].default, encryption_key="").secret_problems() == []


# ------------------------------------------------------------ startup: database
async def test_ready_is_503_while_the_database_is_behind_the_code(client):
    await h.stamp("0010")
    r = await client.get("http://test/health/ready")
    assert r.status_code == 503 and r.json()["checks"]["migrations"] is False, r.text
    await h.stamp(readiness.head_revision())
    r = await client.get("http://test/health/ready")
    assert r.status_code == 200 and r.json()["checks"]["migrations"] is True, r.text


async def test_startup_warns_in_development_about_a_stale_database(caplog):
    await h.stamp("0010")
    await readiness.check_on_startup()
    msg = next(r.getMessage() for r in caplog.records if r.levelno >= logging.WARNING)
    assert "0010" in msg and readiness.head_revision() in msg and "make migrate" in msg


async def test_startup_exits_in_production_with_a_stale_database(settings):
    await h.stamp("0010")
    settings(env="production")
    with pytest.raises(RuntimeError, match="make migrate"):
        await readiness.check_on_startup()


async def test_startup_exits_in_production_without_a_database(settings, monkeypatch):
    async def down():
        raise OSError("password authentication failed for secret-host")

    monkeypatch.setattr(readiness, "current_revision", down)
    monkeypatch.setattr(db, "RETRY_DELAYS", (0, 0, 0, 0))
    settings(env="production")
    with pytest.raises(RuntimeError) as e:
        await readiness.check_on_startup()
    assert "DATABASE_URL" in str(e.value) and "secret-host" not in str(e.value)


async def test_startup_is_quiet_when_migrated(caplog):
    await h.stamp(readiness.head_revision())
    await readiness.check_on_startup()
    assert not [r for r in caplog.records if r.levelno >= logging.WARNING]


# ------------------------------------------------------------ doctor
async def test_doctor_reports_secrets_env_file_and_proxy_target(settings, monkeypatch):
    from app.scripts import doctor

    settings(encryption_key="not-a-fernet-key")
    monkeypatch.setenv("VITE_API_TARGET", "http://127.0.0.1:1")
    rows = await doctor.run("http://127.0.0.1:1")
    by = {what: (ok, detail) for ok, what, detail in rows}
    secrets = next(v for k, v in by.items() if k.startswith("secrets valid"))
    assert secrets[0] is False and "ENCRYPTION_KEY" in secrets[1] and "not-a-fernet-key" not in secrets[1]
    assert any(k.startswith(".env present") for k in by)
    assert next(v for k, v in by.items() if k.startswith("web proxy target"))[0] is False


async def test_doctor_checks_the_chat_keys_and_the_feedback_link(settings, monkeypatch):
    from cryptography.fernet import Fernet

    from app.scripts import doctor

    def row(name):
        return next(r for r in (doctor.check_chat_keys(), doctor.check_feedback_link()) if r[1].startswith(name))

    settings(env="development", message_master_keys="")
    assert row("chat encryption")[0] is True and "development key" in row("chat encryption")[2]
    settings(env="production", message_master_keys="")
    assert row("chat encryption")[0] is False and "make secrets" in row("chat encryption")[2]
    settings(env="development", message_master_keys="nonsense")
    assert row("chat encryption")[0] is False and "nonsense" not in row("chat encryption")[2]
    settings(env="production", message_master_keys=Fernet.generate_key().decode())
    assert row("chat encryption") == (True, "chat encryption keys (MESSAGE_MASTER_KEYS)", "")
    settings(feedback_form_url="")
    assert "no feedback link" in row("footer feedback")[2]


def test_doctor_prints_a_table_on_any_console(capsys, monkeypatch):
    from app.scripts import doctor

    async def run(api, web=None):
        return [(True, "one", ""), (False, "two", "do this")]

    monkeypatch.setattr(doctor, "run", run)
    assert doctor.main([]) == 1
    out = capsys.readouterr().out
    assert "✔" in out and "✘" in out and "do this" in out


# ------------------------------------------------------------ abandoned sign-ups
async def test_an_abandoned_sign_up_can_be_started_again(client, totp_clock):
    inst = await h.first_institution_id()
    first = await h.start_registration(client, "left@gmail.com", "01911111111", inst)
    old = await h.choose_totp(client, first)  # reached the QR code, then left

    again = await h.start_registration(client, "left@gmail.com", "01911111111", inst, full_name="Second Try")
    new = await h.choose_totp(client, again)
    assert again != first and new["totp_secret"] != old["totp_secret"]
    r = await client.post("/auth/register/totp/confirm", json={"registration_token": again, "code": h.next_code(totp_clock, new["totp_secret"])})
    assert r.status_code == 200, r.text
    r = await client.post("/auth/register/totp/confirm", json={"registration_token": first, "code": h.next_code(totp_clock, old["totp_secret"])})
    assert r.status_code == 409 and _code(r) == "identifier_in_use"
    assert await _count(User) == 1


async def _unfinished(email: str, phone: str, *, age: timedelta = timedelta(days=3), **kw) -> User:
    """A users row nobody ever verified, as the sign-up before 0011 left behind (status pending_2fa -> pending_verify)."""
    phone = normalize_bd_phone(phone)
    async with SessionLocal() as db:
        values = dict(
            email_enc=encrypt_str(email), email_idx=blind_index(normalize_email(email)), phone_enc=encrypt_str(phone), phone_idx=blind_index(phone),
            password_hash=hash_password(OLD_PASSWORD), full_name="Old Attempt", status=AccountStatus.PENDING_VERIFY,
            totp_secret_enc=encrypt_str(new_totp_secret()), created_at=utcnow() - age,
        ) | kw
        user = User(**values)
        user.profile = Profile(profession=Profession.TEACHER, language="en")
        db.add(user)
        await db.commit()
        return user


async def _sign_up(client, clock, email: str, phone: str):
    token = await h.start_registration(client, email, phone, full_name="New Attempt")
    setup = await h.choose_totp(client, token)
    return await client.post("/auth/register/totp/confirm", json={"registration_token": token, "code": h.next_code(clock, setup["totp_secret"])})


async def test_the_same_person_resumes_an_unfinished_account_at_once(client, totp_clock):
    old = await _unfinished("resume@gmail.com", "01922222222", age=timedelta(minutes=2))
    login = await client.post("/auth/login", json={"identifier": "resume@gmail.com", "password": OLD_PASSWORD})
    old_setup = login.json()
    assert old_setup["next"] == "totp_setup"

    r = await _sign_up(client, totp_clock, "resume@gmail.com", "01922222222")
    assert r.status_code == 200, r.text
    me = (await client.get("/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"})).json()
    assert me["id"] == str(old.id) and me["status"] == "active" and me["full_name"] == "New Attempt"
    assert me["profile"]["profession"] == "student" and me["profile"]["department"] == "CSE"
    assert await _count(User) == 1
    stale = await client.post("/auth/totp/confirm", json={"setup_token": old_setup["setup_token"], "code": "123456"})
    assert stale.status_code == 400 and _code(stale) == "totp_already_confirmed"
    gone = await client.post("/auth/login", json={"identifier": "resume@gmail.com", "password": OLD_PASSWORD})
    assert gone.status_code == 401
    assert (await client.post("/auth/login", json={"identifier": "resume@gmail.com", "password": h.PASSWORD})).json()["next"] == "verify"


async def test_resume_by_gmail_code_kills_the_old_authenticator_setup(client, email_otp_on):
    old = await _unfinished("mailer@gmail.com", "01922222223")
    old_setup = (await client.post("/auth/login", json={"identifier": "mailer@gmail.com", "password": OLD_PASSWORD})).json()
    token = await h.start_registration(client, "mailer@gmail.com", "01922222223")
    await client.post("/auth/register/method", json={"registration_token": token, "method": "email_otp"})
    r = await client.post("/auth/register/email-otp/verify", json={"registration_token": token, "code": h.email_code("mailer@gmail.com")})
    assert r.status_code == 200, r.text
    me = (await client.get("/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"})).json()
    assert me["id"] == str(old.id) and me["email_verified"] is True
    stale = await client.post("/auth/totp/confirm", json={"setup_token": old_setup["setup_token"], "code": "000000"})
    assert stale.status_code == 401 and _code(stale) == "invalid_setup_token", stale.text


@pytest.mark.parametrize("email,phone", [("half@gmail.com", "01933333330"), ("other@gmail.com", "01933333333")])
async def test_one_matching_identifier_takes_over_only_after_an_hour(client, totp_clock, email, phone):
    old = await _unfinished("half@gmail.com", "01933333333", age=timedelta(minutes=59))
    r = await _sign_up(client, totp_clock, email, phone)
    assert r.status_code == 409 and _code(r) == "identifier_in_use", r.text
    async with SessionLocal() as db:
        row = await db.get(User, old.id)
        row.created_at = utcnow() - timedelta(minutes=61)
        await db.commit()
    r = await _sign_up(client, totp_clock, email, phone)
    assert r.status_code == 200, r.text
    async with SessionLocal() as db:
        row = await db.get(User, old.id)
    assert row.email_idx == blind_index(normalize_email(email)) and row.phone_idx == blind_index(normalize_bd_phone(phone))
    assert await _count(User) == 1


@pytest.mark.parametrize(
    "why",
    ["confirmed", "kyc_stage", "reset_by_admin", "has_nid", "signed_in_before", "blocked_note", "mailbox_proven"],
)
async def test_an_account_that_ever_got_anywhere_is_never_touched(client, totp_clock, why):
    kw = {
        "confirmed": dict(totp_confirmed_at=utcnow(), status=AccountStatus.ACTIVE),
        "kyc_stage": dict(status=AccountStatus.PENDING_KYC),
        "reset_by_admin": dict(verified_via="totp"),
        "blocked_note": dict(blocked_reason="email_claimed"),
        "mailbox_proven": dict(email_verified_at=utcnow(), phone_verified_at=utcnow()),  # an authenticator proves neither
    }.get(why, {})
    old = await _unfinished("keep@gmail.com", "01944444444", **kw)
    async with SessionLocal() as db:
        if why == "has_nid":
            db.add(KycSubmission(user_id=old.id, account_type=AccountType.USER, nid_enc="x", nid_idx="x", name_on_nid="x", dob_enc="x", front_key="x", back_key="x"))
        if why == "signed_in_before":
            db.add(UserSession(user_id=old.id, last_seen_at=utcnow()))
        await db.commit()
    r = await _sign_up(client, totp_clock, "keep@gmail.com", "01944444444")
    assert r.status_code == 409 and _code(r) == "identifier_in_use", r.text
    async with SessionLocal() as db:
        row = await db.get(User, old.id)
    assert row.full_name == "Old Attempt" and row.password_hash == old.password_hash


async def test_an_unfinished_account_of_another_type_is_never_taken_over(client, totp_clock):
    """A user sign-up never touches an unfinished admin / delivery account with the same address: it is another
    account type, so a separate user account is made and the other row stays as it was."""
    old = await _unfinished("keep@gmail.com", "01944444444", account_type=AccountType.ADMIN)
    r = await _sign_up(client, totp_clock, "keep@gmail.com", "01944444444")
    assert r.status_code == 200, r.text
    async with SessionLocal() as db:
        row = await db.get(User, old.id)
        assert row.full_name == "Old Attempt" and row.password_hash == old.password_hash and row.account_type == AccountType.ADMIN
        assert await _count(User) == 2


async def test_a_proven_mailbox_may_be_resumed_by_proving_it_again(client, email_otp_on):
    old = await _unfinished("proven@gmail.com", "01944444445", email_verified_at=utcnow(), phone_verified_at=utcnow())
    token = await h.start_registration(client, "proven@gmail.com", "01944444445")
    await client.post("/auth/register/method", json={"registration_token": token, "method": "email_otp"})
    r = await client.post("/auth/register/email-otp/verify", json={"registration_token": token, "code": h.email_code("proven@gmail.com")})
    assert r.status_code == 200, r.text
    assert (await client.get("/me", headers={"Authorization": f"Bearer {r.json()['access_token']}"})).json()["id"] == str(old.id)


async def test_two_unfinished_accounts_are_not_merged(client, totp_clock):
    await _unfinished("one@gmail.com", "01955555551")
    await _unfinished("two@gmail.com", "01955555552")
    r = await _sign_up(client, totp_clock, "one@gmail.com", "01955555552")
    assert r.status_code == 409 and _code(r) == "identifier_in_use"
    assert await _count(User) == 2


async def test_register_answers_the_same_whether_or_not_an_unfinished_account_exists(client):
    await _unfinished("quiet@gmail.com", "01966666666")
    inst = await h.first_institution_id()
    a = await client.post("/auth/register", json=h.reg_body("quiet@gmail.com", "01966666666", inst))
    b = await client.post("/auth/register", json=h.reg_body("noone@gmail.com", "01966666667", inst))
    assert a.status_code == b.status_code == 202 and set(a.json()) == set(b.json())
    assert get_settings().env == "test"
