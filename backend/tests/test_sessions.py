"""Sessions/devices: list, revoke one/all (immediately effective), IDOR, new-device and security emails."""
import httpx
import pytest_asyncio

from app.core import messaging
from app.main import app
from tests import helpers as h


@pytest_asyncio.fixture
async def other_device():
    """A second browser: its own cookie jar, hence its own ch_device and refresh cookies."""
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test/api/v1") as c:
        yield c


def _mails(template: str, to: str) -> int:
    return len([m for m in messaging.outbox if m.kind == "email" and m.template == template and m.to == to])


async def test_list_and_revoke_one_session_takes_effect_immediately(client, other_device, totp_clock):
    u = await h.register(client, totp_clock)
    second = await h.login(other_device, totp_clock, dict(u))
    rows = (await client.get("/me/sessions", headers=u["headers"])).json()
    assert len(rows) == 2 and sum(r["current"] for r in rows) == 1
    other = next(r for r in rows if not r["current"])
    assert (await client.delete(f"/me/sessions/{other['id']}", headers=u["headers"])).status_code == 204
    # the other device's access token AND refresh cookie are dead now, not in 15 minutes
    r = await other_device.get("/me", headers=second["headers"])
    assert r.status_code == 401 and r.json()["detail"]["code"] == "session_revoked"
    assert (await other_device.post("/auth/refresh")).status_code == 401
    assert (await client.get("/me", headers=u["headers"])).status_code == 200


async def test_cannot_list_or_revoke_someone_elses_session(client, other_device, totp_clock):
    a = await h.register(client, totp_clock)
    b = await h.register(other_device, totp_clock)
    a_sessions = (await client.get("/me/sessions", headers=a["headers"])).json()
    b_sessions = (await other_device.get("/me/sessions", headers=b["headers"])).json()
    assert {s["id"] for s in a_sessions}.isdisjoint({s["id"] for s in b_sessions})
    r = await other_device.delete(f"/me/sessions/{a_sessions[0]['id']}", headers=b["headers"])
    assert r.status_code == 404 and r.json()["detail"]["code"] == "session_not_found"
    assert (await client.get("/me", headers=a["headers"])).status_code == 200
    assert (await client.delete(f"/me/sessions/{a_sessions[0]['id']}")).status_code == 401  # no auth at all


async def test_revoke_all_keeps_current_only_when_asked(client, other_device, totp_clock):
    u = await h.register(client, totp_clock)
    second = await h.login(other_device, totp_clock, dict(u))
    assert (await client.post("/me/sessions/revoke-all", headers=u["headers"], json={"keep_current": True})).status_code == 204
    assert (await client.get("/me", headers=u["headers"])).status_code == 200
    assert (await other_device.get("/me", headers=second["headers"])).status_code == 401
    assert (await client.post("/me/sessions/revoke-all", headers=u["headers"], json={"keep_current": False})).status_code == 204
    assert (await client.get("/me", headers=u["headers"])).status_code == 401


async def test_logout_ends_the_session_now(client, totp_clock):
    u = await h.register(client, totp_clock)
    assert (await client.post("/auth/logout")).status_code == 204
    assert (await client.get("/me", headers=u["headers"])).json()["detail"]["code"] == "session_revoked"


async def test_new_device_email_once_per_device_and_not_for_the_signup_device(client, other_device, totp_clock):
    u = await h.register(client, totp_clock)
    await h.login(client, totp_clock, dict(u))  # same browser as sign-up
    assert _mails("new_device", u["email"]) == 0
    await h.login(other_device, totp_clock, dict(u))
    assert _mails("new_device", u["email"]) == 1
    body = h.sent("email", "new_device", u["email"]).body
    assert "/app/settings/sessions" in body and u["phone"] not in body
    await h.login(other_device, totp_clock, dict(u))  # known now
    assert _mails("new_device", u["email"]) == 1


async def test_password_change_emails_and_logs_out_everywhere(client, other_device, totp_clock):
    u = await h.register(client, totp_clock)
    second = await h.login(other_device, totp_clock, dict(u))
    r = await client.post("/auth/password/change", headers=u["headers"], json={"current_password": h.PASSWORD, "new_password": "Another-Pass-77"})
    assert r.status_code == 204
    assert _mails("password_changed", u["email"]) == 1
    for c, user in ((client, u), (other_device, second)):
        assert (await c.get("/me", headers=user["headers"])).status_code == 401


async def test_refresh_reuse_kills_only_that_session(client, other_device, totp_clock):
    u = await h.register(client, totp_clock)
    second = await h.login(other_device, totp_clock, dict(u))
    first = client.cookies.get("ch_refresh")
    assert (await client.post("/auth/refresh")).status_code == 200
    client.cookies.set("ch_refresh", first, path="/api/v1/auth")
    assert (await client.post("/auth/refresh")).json()["detail"]["code"] == "refresh_token_reuse"
    assert (await other_device.get("/me", headers=second["headers"])).status_code == 200  # other device unaffected


async def test_access_token_without_session_is_rejected(client, totp_clock):
    from app.core.security import create_jwt

    u = await h.register(client, totp_clock)
    forged = create_jwt(u["id"], "access", 15)  # validly signed but not bound to a session (pre-Phase-3 shape)
    r = await client.get("/me", headers={"Authorization": f"Bearer {forged}"})
    assert r.status_code == 401 and r.json()["detail"]["code"] == "invalid_token"
