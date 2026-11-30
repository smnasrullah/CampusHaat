"""CAPTCHA hook and account-enumeration resistance across every public identity endpoint."""
import pytest
from sqlalchemy import func, select

from app.core import captcha
from app.core.db import SessionLocal
from app.models import PendingRegistration
from tests import helpers as h


@pytest.fixture
def turnstile(settings, monkeypatch):
    settings(captcha_backend="turnstile", turnstile_secret="s", turnstile_site_key="site-key")
    calls = []

    async def fake(token, ip):
        calls.append(token)
        return token == "good"

    monkeypatch.setattr(captcha, "_turnstile_verify", fake)
    return calls


async def test_register_needs_a_valid_captcha(client, turnstile):
    body = h.reg_body("c@example.com", "01711111111", await h.first_institution_id())
    assert (await client.post("/auth/register", json=body)).json()["detail"]["code"] == "captcha_required"
    assert (await client.post("/auth/register", json=body, headers={"X-Captcha-Token": "bad"})).json()["detail"]["code"] == "captcha_failed"
    assert (await client.post("/auth/register", json=body, headers={"X-Captcha-Token": "good"})).status_code == 202
    async with SessionLocal() as db:  # only the good one started a sign-up
        assert (await db.execute(select(func.count()).select_from(PendingRegistration))).scalar_one() == 1


async def test_recovery_start_needs_a_captcha(client, turnstile):
    r = await client.post("/auth/recovery/start", json={"identifier": "a@example.com"})
    assert r.json()["detail"]["code"] == "captcha_required"


async def test_login_asks_for_captcha_after_three_failures_for_known_and_unknown_alike(client, totp_clock, settings, monkeypatch):
    u = await h.register(client, totp_clock)
    settings(captcha_backend="turnstile")
    monkeypatch.setattr(captcha, "_turnstile_verify", lambda t, ip: _true())
    for ident in (u["email"], "ghost@example.com"):
        codes = []
        for _ in range(4):
            r = await client.post("/auth/login", json={"identifier": ident, "password": "Wrong-Pass-1"})
            codes.append(r.json()["detail"]["code"])
        assert codes == ["invalid_credentials"] * 3 + ["captcha_required"], ident
        h.messaging.outbox.clear()
        from app.core.ratelimit import reset_rate_limits

        reset_rate_limits()  # forget the per-IP counter before trying the next identifier


async def _true():
    return True


async def test_auth_config_exposes_only_public_captcha_settings(client, turnstile):
    r = (await client.get("/auth/config")).json()
    assert r["captcha"] == "turnstile" and r["turnstile_site_key"] == "site-key" and "s" not in r.values()


async def test_login_reset_and_recovery_look_identical_for_known_and_unknown(client, totp_clock):
    u = await h.register(client, totp_clock)
    pairs = [
        ("/auth/login", {"identifier": u["email"], "password": "Wrong-Pass-1"}, {"identifier": "ghost@example.com", "password": "Wrong-Pass-1"}),
        ("/auth/password/reset", {"identifier": u["email"], "code": "123456", "new_password": "Brand-New-Pass-9"}, {"identifier": "ghost@example.com", "code": "123456", "new_password": "Brand-New-Pass-9"}),
        ("/auth/recovery/start", {"identifier": u["email"]}, {"identifier": "ghost@example.com"}),
    ]
    for path, known, unknown in pairs:
        a, b = await client.post(path, json=known), await client.post(path, json=unknown)
        if path == "/auth/recovery/start":  # each answer carries its own (real or decoy) recovery token of the same length
            a_body, b_body = ({k: len(v) if k == "recovery_token" else v for k, v in r.json().items()} for r in (a, b))
            assert (a.status_code, a_body) == (b.status_code, b_body), path
            continue
        assert (a.status_code, a.json()) == (b.status_code, b.json()), path
    # a locked account answers exactly like an unknown one
    for _ in range(5):
        await client.post("/auth/login", json={"identifier": u["phone"], "password": "Wrong-Pass-1"})
    a = await client.post("/auth/login", json={"identifier": u["phone"], "password": h.PASSWORD})
    b = await client.post("/auth/login", json={"identifier": "01999999999", "password": h.PASSWORD})
    assert (a.status_code, a.json()) == (b.status_code, b.json())
