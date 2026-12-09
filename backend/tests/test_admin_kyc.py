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
