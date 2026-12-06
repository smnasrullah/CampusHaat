"""Report to admin (footer button, Phase 19-3): the report is an encrypted message in the account's one `support` chat
plus a queue row (category / status / assignee) that never holds text. Limits, validation, who may report."""
import uuid

import pytest
from sqlalchemy import select, text

from app.core.db import SessionLocal
from app.models import AuditLog, Message, SupportReport
from tests import helpers as h
from tests.test_chat import code, messages

TEXT = "I paid with bKash but the order still says unpaid."


async def report(client, user, body: str = TEXT, category: str = "payment", **extra):
    return await client.post("/support/reports", headers=user["headers"], json={"category": category, "text": body, **extra})


async def admin_view(client, admin, conv: str) -> list[dict]:
    return (await client.get(f"/admin/support/{conv}/messages", headers=admin["headers"])).json()


# ------------------------------------------------------------------ who may
async def test_a_guest_cannot_report(client):
    r = await client.post("/support/reports", json={"category": "bug", "text": TEXT})
    assert r.status_code == 401


async def test_user_delivery_and_shop_accounts_can_report_and_admins_cannot(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    people = {
        "user": await h.register(client, totp_clock),
        "delivery": await h.make_courier(client, totp_clock, admin, 1, ["Dhaka"]),
        "shop": await h.make_shop(client, totp_clock, admin),
    }
    for kind, who in people.items():
        r = await report(client, who)
        assert r.status_code == 201, (kind, r.text)
        body = r.json()
        assert body["status"] == "open" and body["category"] == "payment" and uuid.UUID(body["conversation_id"])
    assert (await report(client, admin, TEXT + " (admin)")).status_code == 400  # admins have no support chat of their own


# --------------------------------------------------------------- the message
async def test_it_lands_in_the_accounts_one_support_chat_and_admins_read_it(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock)
    first = (await report(client, u, "The checkout page froze on my phone.", "bug")).json()
    second = (await report(client, u, "Also my courier never called me back.", "delivery")).json()
    chat = (await client.post("/support/conversation", headers=u["headers"])).json()
    assert first["conversation_id"] == second["conversation_id"] == chat["id"]  # reused, never a second chat
    assert first["id"] != second["id"]  # each report is its own ticket

    seen = await admin_view(client, admin, chat["id"])
    assert len(seen) == 2 and "froze on my phone" in seen[0]["body"] and "Bug" in seen[0]["body"] and "Delivery" in seen[1]["body"]
    inbox = (await client.get("/admin/support", headers=admin["headers"])).json()
    assert [(i["id"], i["waiting"]) for i in inbox] == [(chat["id"], True)]
    mine = (await messages(client, u, chat["id"])).json()
    assert len(mine) == 2  # the sender sees her reports in her own chat


async def test_the_database_holds_the_text_only_as_ciphertext(client, totp_clock):
    u = await h.register(client, totp_clock)
    await report(client, u, "my secret complaint about the courier named Rahim", "abuse", screenshot_url="https://example.org/shot.png")
    async with SessionLocal() as db:
        rows = (await db.execute(text("SELECT * FROM support_reports"))).all()
        assert len(rows) == 1 and "Rahim" not in " ".join(str(v) for v in rows[0]) and "example.org" not in " ".join(str(v) for v in rows[0])
        msg = (await db.execute(select(Message))).scalars().one()
        assert b"Rahim" not in msg.body_ct and b"example.org" not in msg.body_ct
        dump = " ".join(str(v) for v in (await db.execute(text("SELECT * FROM messages"))).first())
        assert "Rahim" not in dump
        ticket = (await db.execute(select(SupportReport))).scalar_one()
        assert ticket.message_id == msg.id and ticket.account_id == uuid.UUID(u["id"]) and ticket.assignee_id is None


async def test_the_screenshot_link_travels_inside_the_message(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock)
    r = await report(client, u, TEXT, "bug", screenshot_url="https://example.org/shot.png")
    seen = await admin_view(client, admin, r.json()["conversation_id"])
    assert "https://example.org/shot.png" in seen[0]["body"] and TEXT in seen[0]["body"]


async def test_html_is_stored_as_typed_and_control_characters_are_dropped(client, totp_clock):
    """Escaping happens where text is shown (React text nodes), not in storage: no &lt; in the data, and no way to
    smuggle terminal / bidi tricks to the admin who reads it."""
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock)
    r = await report(client, u, "<script>alert(1)</script> <b>help</b>\x00\x07 abc‮evil", "other")
    assert r.status_code == 201
    body = (await admin_view(client, admin, r.json()["conversation_id"]))[0]["body"]
    assert "<script>alert(1)</script> <b>help</b> abc" in body and "&lt;" not in body
    assert "\x00" not in body and "\x07" not in body and "‮" not in body


# -------------------------------------------------------------- validation
@pytest.mark.parametrize("body", ["short", "         \n\t   too  ", ""])
async def test_a_report_needs_real_words(client, totp_clock, body):
    u = await h.register(client, totp_clock)
    r = await report(client, u, body)
    assert r.status_code in (400, 422)
    if r.status_code == 400:
        assert code(r) == "report_too_short"


async def test_too_long_and_unknown_category_are_refused(client, totp_clock):
    u = await h.register(client, totp_clock)
    assert (await report(client, u, "x" * 1501)).status_code == 422
    assert (await report(client, u, TEXT, "gossip")).status_code == 422
    assert (await report(client, u, "y" * 1500, "bug")).status_code == 201  # the limit itself is allowed (with the link, still under the chat limit)


@pytest.mark.parametrize("link", ["http://example.org/a.png", "javascript:alert(1)", "data:text/html,hi", "example.org/a.png", "https://", "https://exa mple.org/a", "https://" + "a" * 300 + ".org"])
async def test_the_link_must_be_a_plain_https_address(client, totp_clock, link):
    u = await h.register(client, totp_clock)
    r = await report(client, u, TEXT, "bug", screenshot_url=link)
    assert r.status_code in (400, 422)
    if r.status_code == 400:
        assert code(r) == "report_link_invalid"
    async with SessionLocal() as db:
        assert (await db.execute(select(SupportReport))).first() is None  # nothing half-written


async def test_an_empty_link_is_the_same_as_none(client, totp_clock):
    u = await h.register(client, totp_clock)
    assert (await report(client, u, TEXT, "bug", screenshot_url="")).status_code == 201


# ------------------------------------------------------------------ guards
async def test_five_reports_an_hour_per_account(client, totp_clock, settings):
    settings(rate_limit_enabled=True)
    a, b = await h.register(client, totp_clock), await h.register(client, totp_clock)
    for i in range(5):
        assert (await report(client, a, f"Problem number {i} with my order, please look.")).status_code == 201
    r = await report(client, a, "Problem number 6 with my order, please look.")
    assert r.status_code == 429 and code(r) == "rate_limited"
    assert (await report(client, b, "Another account is not affected by that.")).status_code == 201
    async with SessionLocal() as db:
        assert len((await db.execute(select(SupportReport).where(SupportReport.account_id == uuid.UUID(a["id"])))).scalars().all()) == 5


async def test_the_limit_is_a_setting(client, totp_clock, settings):
    settings(rate_limit_enabled=True, support_reports_per_hour=1)
    u = await h.register(client, totp_clock)
    assert (await report(client, u, "The first problem is described here.")).status_code == 201
    assert (await report(client, u, "The second problem is described here.")).status_code == 429


async def test_the_same_report_twice_is_refused_as_a_duplicate(client, totp_clock):
    u = await h.register(client, totp_clock)
    assert (await report(client, u)).status_code == 201
    r = await report(client, u, "  " + TEXT.upper() + "  ")  # case and spacing do not make it new
    assert r.status_code == 409 and code(r) == "report_duplicate"
    async with SessionLocal() as db:
        assert len((await db.execute(select(SupportReport))).scalars().all()) == 1


async def test_a_retry_with_the_same_client_id_returns_the_same_report(client, totp_clock):
    u = await h.register(client, totp_clock)
    a = await report(client, u, client_msg_id="retry-0001")
    b = await report(client, u, client_msg_id="retry-0001")
    assert a.status_code == 201 and b.status_code == 201 and a.json()["id"] == b.json()["id"]
    async with SessionLocal() as db:
        assert len((await db.execute(select(SupportReport))).scalars().all()) == 1
        assert len((await db.execute(select(Message))).scalars().all()) == 1


# ---------------------------------------------------------- audit + replies
async def test_the_audit_log_names_the_category_and_never_the_text(client, totp_clock):
    u = await h.register(client, totp_clock)
    r = await report(client, u, "private words about my NID number 1234567890", "account")
    async with SessionLocal() as db:
        row = (await db.execute(select(AuditLog).where(AuditLog.action == "support.report"))).scalar_one()
        assert row.actor_id == uuid.UUID(u["id"]) and row.target_id == r.json()["id"]
        assert row.meta == {"category": "account"} and "1234567890" not in str(row.meta)


async def test_an_admin_reply_notifies_the_sender(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock)
    conv = (await report(client, u)).json()["conversation_id"]
    await client.get("/notifications", headers=u["headers"])
    assert (await client.get("/notifications", headers=u["headers"], params={"unread": True})).json() == []  # her own message tells her nothing
    r = await client.post(f"/admin/support/{conv}/messages", headers=admin["headers"], json={"body": "Thanks, we are checking."})
    assert r.status_code == 201
    notes = (await client.get("/notifications", headers=u["headers"], params={"unread": True})).json()
    assert [n["type"] for n in notes] == ["message"] and notes[0]["payload"]["conversation_id"] == conv
