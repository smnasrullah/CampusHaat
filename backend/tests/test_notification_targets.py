"""Notifications that navigate (Phase 23-0): the target registry, the paged list, read / open / delete, and that
nobody can touch another person's notifications (IDOR)."""
import uuid

import pytest
from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import Notification, NotificationDelivery
from app.models.enums import AccountType
from app.services import notification_targets as targets
from app.services import notifications
from tests import helpers as h
from tests.test_order_flow import place, world


# ---------------------------------------------------------------- registry
@pytest.mark.parametrize("kind", ["https://evil.example", "//evil.example", "javascript:alert(1)", "/admin", "", "ORDER", "unknown"])
def test_registry_refuses_anything_but_its_own_kinds(kind):
    with pytest.raises(ValueError):
        targets.check_target(kind, None)


def test_registry_wants_an_id_exactly_when_the_kind_needs_one():
    targets.check_target("order", uuid.uuid4())
    targets.check_target("wallet", None)
    with pytest.raises(ValueError):
        targets.check_target("order", None)
    with pytest.raises(ValueError):
        targets.check_target("wallet", uuid.uuid4())
    with pytest.raises(ValueError):
        targets.check_target("order", "../../admin")  # type: ignore[arg-type]


@pytest.mark.parametrize("kind", sorted(targets.REGISTRY))
@pytest.mark.parametrize("account_type", list(AccountType))
def test_every_route_is_a_path_of_this_site(kind, account_type):
    tid = uuid.uuid4() if targets.REGISTRY[kind].needs_id else None
    route = targets.route_of(kind, tid, account_type)
    assert route.startswith("/") and not route.startswith("//") and "://" not in route and "\\" not in route
    if tid:
        assert str(tid) in route


def test_security_notices_open_the_settings_security_tab():
    # Phase 23-0: security moved to its own Settings tab; stored rows follow because routes are made when read
    assert targets.route_of("security", None, AccountType.USER) == "/app/settings/security"
    assert targets.route_of("add_email_method", None, AccountType.SHOP) == "/app/settings/security?add=email_otp"


def test_an_unknown_stored_kind_leads_home():
    assert targets.route_of("gone-in-a-later-version", None, AccountType.SHOP) == "/shop"


def test_default_targets_from_type_and_payload():
    oid, cid = uuid.uuid4(), uuid.uuid4()
    assert targets.target_for("order_new", {"order_id": str(oid)}) == ("order", oid)
    assert targets.target_for("message", {"conversation_id": str(cid)}) == ("conversation", cid)
    assert targets.target_for("earning_released", {"order_id": str(oid)}) == ("wallet", None)
    assert targets.target_for("order_status", {"order_id": "javascript:alert(1)"}) == ("home", None)


async def test_notify_refuses_an_unregistered_target(client, totp_clock):
    u = await h.register(client, totp_clock)
    async with SessionLocal() as db:
        with pytest.raises(ValueError):
            await notifications.notify(db, uuid.UUID(u["id"]), "order_new", target=("https://evil.example", None))


# ------------------------------------------------------------------- API
async def _note(user_id: str, type_: str = "review_new", target: tuple[str, uuid.UUID | None] | None = None, **payload) -> str:
    async with SessionLocal() as db:
        await notifications.notify(db, uuid.UUID(user_id), type_, target=target, **payload)
        await db.commit()
        n = (await db.execute(select(Notification).where(Notification.user_id == uuid.UUID(user_id)).order_by(Notification.created_at.desc()))).scalars().first()
        return str(n.id)


async def test_an_order_notification_carries_its_target_and_opens_it(client, totp_clock):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    oid = (await place(client, buyer, listing, dhaka)).json()["id"]
    rows = (await client.get("/notifications", headers=seller["headers"])).json()
    note = next(n for n in rows if n["type"] == "order_new")
    assert note["target"] == {"kind": "order", "id": oid, "route": f"/app/orders/{oid}"}
    assert note["title_key"] == "notice.order_new" and note["read"] is False and note["read_at"] is None
    before = (await client.get("/notifications/unread-count", headers=seller["headers"])).json()["count"]
    r = await client.post(f"/notifications/{note['id']}/open", headers=seller["headers"])
    assert r.status_code == 200 and r.json() == {"route": f"/app/orders/{oid}"}
    assert (await client.get("/notifications/unread-count", headers=seller["headers"])).json()["count"] == before - 1


async def test_a_target_that_is_gone_or_not_mine_any_more_says_so_and_is_still_marked_read(client, totp_clock):
    u = await h.register(client, totp_clock)
    gone = await _note(u["id"], "order_status", order_id=uuid.uuid4(), status="placed")  # no such order
    r = await client.post(f"/notifications/{gone}/open", headers=u["headers"])
    assert r.status_code == 200 and r.json() == {"route": None}
    rows = (await client.get("/notifications", headers=u["headers"])).json()
    assert next(n for n in rows if n["id"] == gone)["read"] is True

    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    oid = (await place(client, buyer, listing, dhaka)).json()["id"]
    foreign = await _note(u["id"], "order_status", order_id=oid, status="placed")  # an order u has no part in
    r = await client.post(f"/notifications/{foreign}/open", headers=u["headers"])
    assert r.json() == {"route": None}  # no hint whether it exists

    admin_only = await _note(u["id"], "recovery_pending", recovery_id=uuid.uuid4())
    assert (await client.post(f"/notifications/{admin_only}/open", headers=u["headers"])).json() == {"route": None}


async def test_pages_newest_first_without_gaps_or_repeats(client, totp_clock):
    u = await h.register(client, totp_clock)
    made = [await _note(u["id"], rating=i) for i in range(7)]
    seen, before = [], None
    while True:
        params = {"limit": 3, **({"before": before} if before else {})}
        page = (await client.get("/notifications", headers=u["headers"], params=params)).json()
        if not page:
            break
        seen += [n["id"] for n in page]
        before = f"{page[-1]['created_at']}|{page[-1]['id']}"
    assert sorted(seen) == sorted(made) and len(seen) == len(set(seen))
    stamps = [n["created_at"] for n in (await client.get("/notifications", headers=u["headers"], params={"limit": 100})).json()]
    assert stamps == sorted(stamps, reverse=True)
    assert (await client.get("/notifications", headers=u["headers"], params={"before": "nonsense"})).status_code == 400


async def test_mark_read_unread_filter_delete_and_clear(client, totp_clock):
    u = await h.register(client, totp_clock)
    a, b, c = [await _note(u["id"]) for _ in range(3)]
    assert (await client.patch(f"/notifications/{a}/read", headers=u["headers"])).status_code == 204
    assert (await client.patch(f"/notifications/{a}/read", headers=u["headers"])).status_code == 204  # twice is fine
    unread = {n["id"] for n in (await client.get("/notifications", headers=u["headers"], params={"unread": True})).json()}
    assert a not in unread and {b, c} <= unread
    assert (await client.delete(f"/notifications/{b}", headers=u["headers"])).status_code == 204
    left = {n["id"] for n in (await client.get("/notifications", headers=u["headers"])).json()}
    assert b not in left and {a, c} <= left
    assert (await client.delete("/notifications", headers=u["headers"])).status_code == 204
    assert (await client.get("/notifications", headers=u["headers"])).json() == []
    assert (await client.get("/notifications/unread-count", headers=u["headers"])).json() == {"count": 0}


async def test_clearing_does_not_cancel_a_queued_email(client, totp_clock):
    u = await h.register(client, totp_clock)
    nid = await _note(u["id"], "kyc_approved")
    async with SessionLocal() as db:
        queued = (await db.execute(select(NotificationDelivery).where(NotificationDelivery.notification_id == uuid.UUID(nid)))).scalars().all()
    assert queued
    assert (await client.delete(f"/notifications/{nid}", headers=u["headers"])).status_code == 204
    async with SessionLocal() as db:
        still = (await db.execute(select(NotificationDelivery).where(NotificationDelivery.id.in_([d.id for d in queued])))).scalars().all()
    assert len(still) == len(queued) and all(d.notification_id is None for d in still)


async def test_nobody_reads_opens_or_deletes_another_persons_notification(client, totp_clock):
    owner, other = await h.register(client, totp_clock), await h.register(client, totp_clock)
    nid = await _note(owner["id"])
    for call in (
        client.patch(f"/notifications/{nid}/read", headers=other["headers"]),
        client.post(f"/notifications/{nid}/open", headers=other["headers"]),
        client.delete(f"/notifications/{nid}", headers=other["headers"]),
    ):
        r = await call
        assert r.status_code == 404 and r.json()["detail"]["code"] == "notification_not_found"  # same as an id that does not exist
    unknown = await client.patch(f"/notifications/{uuid.uuid4()}/read", headers=other["headers"])
    assert unknown.status_code == 404 and unknown.json()["detail"]["code"] == "notification_not_found"
    await client.delete("/notifications", headers=other["headers"])  # clearing mine leaves theirs
    rows = (await client.get("/notifications", headers=owner["headers"])).json()
    assert [n["id"] for n in rows if n["id"] == nid] == [nid] and rows[0]["read"] is False
    assert all(n["id"] != nid for n in (await client.get("/notifications", headers=other["headers"])).json())


async def test_every_notification_route_needs_a_login(client):
    nid = uuid.uuid4()
    for method, path in (("get", "/notifications"), ("get", "/notifications/unread-count"), ("patch", f"/notifications/{nid}/read"),
                         ("post", f"/notifications/{nid}/open"), ("delete", f"/notifications/{nid}"), ("delete", "/notifications")):
        assert (await getattr(client, method)(path)).status_code == 401
