"""What a student may do to their own account: photo, university, deactivate, ask for deletion (Phase 23-1)."""
from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import AuditLog
from tests import helpers as h
from tests import money_flow as m
from tests.test_job_features import people, post
from tests.test_notification_places import notices


async def institutions(client) -> list[str]:
    return [(await client.get("/institutions", params={"q": q})).json()[0]["id"] for q in ("North South", "Brac University")]


def upload(data: bytes):
    return {"file": ("me.jpg", data, "image/jpeg")}


async def test_a_photo_is_reencoded_replaced_and_removed(client, totp_clock):
    user = await h.register(client, totp_clock)
    r = await client.put("/me/avatar", headers=user["headers"], files=upload(h.png(64, 64, exif=True)))
    assert r.status_code == 200, r.text
    first = r.json()["profile"]["avatar_url"]
    served = await client.get(first.removeprefix("/api/v1"))
    assert served.status_code == 200 and served.headers["content-type"] == "image/webp" and b"SecretCameraMaker" not in served.content
    assert user["id"].replace("-", "") not in first  # the address says nothing about whose it is

    second = (await client.put("/me/avatar", headers=user["headers"], files=upload(h.png(40, 40)))).json()["profile"]["avatar_url"]
    assert second != first and (await client.get(first.removeprefix("/api/v1"))).status_code == 404

    r = await client.delete("/me/avatar", headers=user["headers"])
    assert r.status_code == 200 and r.json()["profile"]["avatar_url"] is None
    assert (await client.get(second.removeprefix("/api/v1"))).status_code == 404


async def test_a_photo_needs_a_sign_in_and_a_real_image(client, totp_clock):
    user = await h.register(client, totp_clock)
    assert (await client.put("/me/avatar", files=upload(h.png()))).status_code == 401
    r = await client.put("/me/avatar", headers=user["headers"], files=upload(b"<svg onload=alert(1)>"))
    assert r.json()["detail"]["code"] == "invalid_image"
    for bad in ("avatars/..%2F..%2Fkyc/x.webp", "avatars/abc/def.webp"):
        assert (await client.get(f"/media/{bad}")).status_code in (404, 422), bad


async def test_the_university_changes_at_most_once_in_30_days(client, totp_clock):
    a, b = await institutions(client)
    user = await h.register(client, totp_clock, institution_id=a)

    async def change(to, **extra):
        return await client.patch("/me", headers=user["headers"], json={"institution_id": to, **extra})

    assert (await change(a)).status_code == 200  # the same one is not a change
    r = await change(b, department="Pharmacy")
    assert r.status_code == 200, r.text
    assert (r.json()["profile"]["institution_id"], r.json()["profile"]["department"]) == (b, "Pharmacy")
    r = await change(a)
    assert r.status_code == 400 and r.json()["detail"]["code"] == "institution_change_too_soon"
    assert (await change("00000000-0000-0000-0000-000000000000")).status_code in (400, 404)
    async with SessionLocal() as db:
        assert len((await db.execute(select(AuditLog).where(AuditLog.action == "profile.institution_change"))).all()) == 1


async def leave(client, clock, user, path: str = "/me/deactivate", **kw):
    body = {"password": h.PASSWORD, "code": h.next_code(clock, user["secret"]), **kw}
    return await client.post(path, headers=user["headers"], json=body)


async def listing(client, user) -> str:
    body = {"kind": "book", "title": "Gray's Anatomy", "description": "Second year, a few pencil notes.", "condition": "good", "price": "450", "quantity": 1}
    return (await client.post("/listings", headers=user["headers"], json=body)).json()["id"]


async def test_deactivating_hides_listings_signs_out_and_signing_in_brings_all_back(client, totp_clock):
    _, u = await people(client, totp_clock, leaver=0, other=0)
    leaver, other = u["leaver"], u["other"]
    on_sale, paused = await listing(client, leaver), await listing(client, leaver)
    assert (await client.post(f"/listings/{paused}/pause", headers=leaver["headers"])).status_code == 200

    assert (await leave(client, totp_clock, leaver, password="Wrong-password-1")).status_code == 403
    assert (await client.post("/me/deactivate", headers=leaver["headers"], json={"password": h.PASSWORD, "code": "000000"})).status_code == 403
    r = await leave(client, totp_clock, leaver)
    assert r.status_code == 204, r.text

    assert (await client.get("/me", headers=leaver["headers"])).status_code == 401
    assert (await client.get(f"/listings/{on_sale}")).status_code == 404
    assert (await client.get(f"/listings/{on_sale}", headers=other["headers"])).status_code == 404

    await h.login(client, totp_clock, leaver)
    assert (await client.get("/me", headers=leaver["headers"])).json()["status"] == "active"
    assert (await client.get(f"/listings/{on_sale}", headers=other["headers"])).status_code == 200
    mine = (await client.get("/listings/mine", headers=leaver["headers"])).json()["items"]
    assert {x["id"]: x["status"] for x in mine} == {on_sale: "active", paused: "paused"}  # what was paused stays paused


async def test_deactivating_waits_for_open_business(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w)
    for who in ("buyer", "seller"):
        r = await leave(client, totp_clock, w[who])
        assert r.status_code == 409 and r.json()["detail"]["code"] == "account_has_open_business", (who, r.text)
        assert "orders" in r.json()["detail"]["message"]
    assert (await client.get(f"/orders/{oid}", headers=w["buyer"]["headers"])).status_code == 200


async def test_deactivating_waits_for_open_posts(client, totp_clock):
    _, u = await people(client, totp_clock, poster=0)
    await post(client, u["poster"])
    r = await leave(client, totp_clock, u["poster"])
    assert r.status_code == 409 and "posts" in r.json()["detail"]["message"]


async def test_deactivating_waits_for_unpaid_earnings(client, totp_clock):

    w = await m.world(client, totp_clock)
    await m.completed(client, w, method="escrow")
    r = await leave(client, totp_clock, w["seller"])
    assert r.status_code == 409 and "money" in r.json()["detail"]["message"], r.text


async def test_asking_for_deletion_reaches_the_admins_and_changes_nothing_yet(client, totp_clock):
    admin, u = await people(client, totp_clock, leaver=0)
    leaver = u["leaver"]
    assert (await leave(client, totp_clock, leaver, "/me/delete-request", password="Wrong-password-1")).status_code == 403
    r = await leave(client, totp_clock, leaver, "/me/delete-request")
    assert r.status_code == 204, r.text
    [row] = (await client.get("/admin/support/reports", headers=admin["headers"])).json()
    assert (row["category"], row["account_id"]) == ("account", leaver["id"])
    assert (await client.get("/me", headers=leaver["headers"])).json()["status"] == "active"
    assert (await leave(client, totp_clock, leaver, "/me/delete-request")).status_code == 409  # not twice a day
    assert await notices(client, leaver) == []


async def test_only_student_accounts_leave_this_way(client, totp_clock):
    courier = await h.register(client, totp_clock, account_type="delivery")
    for path in ("/me/deactivate", "/me/delete-request"):
        assert (await leave(client, totp_clock, courier, path)).status_code == 403, path
