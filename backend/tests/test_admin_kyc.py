"""Phase 23-4 part 3: the admin's NID review and role approvals."""
from tests import helpers as h


async def _pending(client, clock, account_type: str, nid: str) -> tuple[dict, str]:
    u = await h.register(client, clock, account_type=account_type)
    r = await h.submit_kyc(client, u, nid)
    assert r.status_code == 201, r.text
    return u, r.json()["id"]


async def _queue(client, admin, **params) -> list[dict]:
    r = await client.get("/admin/kyc", headers=admin["headers"], params=params)
    assert r.status_code == 200, r.text
    return r.json()


async def test_kyc_queue_filters_by_type_and_view(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    _, first = await _pending(client, totp_clock, "delivery", "1990123456701")
    _, second = await _pending(client, totp_clock, "shop", "1990123456702")
    _, third = await _pending(client, totp_clock, "delivery", "1990123456703")
    assert [r["id"] for r in await _queue(client, admin)] == [first, second, third]  # oldest first
    assert [r["id"] for r in await _queue(client, admin, account_type="shop")] == [second]
    assert (await client.post(f"/admin/kyc/{first}/approve", headers=admin["headers"])).status_code == 200
    assert (await client.post(f"/admin/kyc/{third}/reject", headers=admin["headers"], json={"reason": "photo unreadable"})).status_code == 200
    decided = await _queue(client, admin, view="decided")
    assert [r["id"] for r in decided] == [third, first]  # newest decision first
    assert [r["status"] for r in decided] == ["rejected", "approved"] and all(r["reviewed_at"] for r in decided)
    assert [r["id"] for r in await _queue(client, admin)] == [second]


async def test_kyc_queue_costs_the_same_queries_for_one_or_three(client, totp_clock, count_queries):
    admin = await h.make_admin(client, totp_clock)
    await _pending(client, totp_clock, "delivery", "1990123456711")
    with count_queries() as one:
        assert len(await _queue(client, admin)) == 1
    await _pending(client, totp_clock, "shop", "1990123456712")
    await _pending(client, totp_clock, "delivery", "1990123456713")
    with count_queries() as three:
        assert len(await _queue(client, admin)) == 3
    assert len(one) == len(three)


# ------------------------------------------------------------------ what the account typed, duplicate NIDs
async def _submit(client, u: dict, nid: str, name: str) -> str:
    files = {"front": ("f.png", h.PNG, "image/png"), "back": ("b.png", h.PNG, "image/png")}
    r = await client.post("/kyc", headers=u["headers"], data={"nid_number": nid, "name_on_nid": name, "date_of_birth": "2001-05-17"}, files=files)
    assert r.status_code == 201, r.text
    return r.json()["id"]


async def _detail(client, admin, kyc_id: str) -> dict:
    r = await client.get(f"/admin/kyc/{kyc_id}", headers=admin["headers"])
    assert r.status_code == 200, r.text
    return r.json()


async def test_kyc_detail_shows_what_the_account_typed(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    courier = await h.register(client, totp_clock, account_type="delivery", full_name="Rahim  uddin")
    d = await _detail(client, admin, await _submit(client, courier, "1990123456721", "RAHIM UDDIN"))
    assert d["name_matches"] is True
    assert d["account"]["vehicle"] and d["account"]["address"] and d["account"]["base_area"]["name_en"]
    assert d["warnings"] == []
    shop = await h.register(client, totp_clock, account_type="shop", full_name="Karim Store")
    d = await _detail(client, admin, await _submit(client, shop, "1990123456722", "Karim Hossain"))
    assert d["name_matches"] is False
    assert d["account"]["shop_name"] and d["account"]["address"]


async def test_kyc_detail_warns_about_the_same_nid_elsewhere(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    nid = "1990123456731"
    courier = await h.register(client, totp_clock, account_type="delivery")
    first = await _submit(client, courier, nid, "Rahim Uddin")
    assert (await client.post(f"/admin/kyc/{first}/approve", headers=admin["headers"])).status_code == 200
    r = await client.post(f"/admin/users/{courier['id']}/block", headers=admin["headers"], json={"reason": "fraud reports"})
    assert r.status_code == 200, r.text
    shop = await h.register(client, totp_clock, account_type="shop")
    d = await _detail(client, admin, await _submit(client, shop, nid, "Rahim Uddin"))
    assert [(w["kind"], w["account_type"], w["status"], w["user_id"]) for w in d["warnings"]] == [("other_type", "delivery", "approved", courier["id"])]
    # what the admin needs to judge, never the other account's NID data or photos
    assert set(d["warnings"][0]) == {"kind", "account_type", "status", "submitted_at", "user_id", "account_status"}
    assert d["warnings"][0]["account_status"] == "blocked"

    # a rejected submission of the same NID warns the next one, whoever sends it
    nid2 = "1990123456732"
    early = await h.register(client, totp_clock, account_type="delivery")
    rejected = await _submit(client, early, nid2, "Someone")
    assert (await client.post(f"/admin/kyc/{rejected}/reject", headers=admin["headers"], json={"reason": "photo of a photo"})).status_code == 200
    later = await h.register(client, totp_clock, account_type="delivery")
    d = await _detail(client, admin, await _submit(client, later, nid2, "Someone"))
    assert [(w["kind"], w["account_type"], w["status"]) for w in d["warnings"]] == [("rejected_before", "delivery", "rejected")]
