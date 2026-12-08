"""Reviews I wrote: only the caller's own, with enough to find what each one was about (Phase 23-1)."""
from tests import money_flow as m


async def test_reviews_i_wrote_name_the_person_and_the_order(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await m.completed(client, w)
    buyer, seller = w["buyer"], w["seller"]
    order_no = (await client.get(f"/orders/{oid}", headers=buyer["headers"])).json()["order_no"]
    body = {"context": "order", "context_id": oid, "rating": 4, "comment": "On time"}
    assert (await client.post("/reviews", headers=buyer["headers"], json=body)).status_code == 201

    r = await client.get("/reviews/mine", headers=buyer["headers"])
    assert r.status_code == 200, r.text
    [row] = r.json()
    assert (row["context"], row["context_id"], row["rating"], row["comment"], row["reviewee_role"]) == ("order", oid, 4, "On time", "seller")
    assert row["about"] == order_no
    assert row["reviewee_name"].startswith("Test User")
    assert (await client.get("/reviews/mine", headers=seller["headers"])).json() == []  # received, not written
    assert (await client.get("/reviews/mine")).status_code == 401


async def test_an_order_timeline_carries_no_internal_ids(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await m.awaiting_payment(client, w)
    events = (await client.get(f"/orders/{oid}", headers=w["buyer"]["headers"])).json()["events"]
    assert not [e["note"] for e in events if e["note"] and "offer " in e["note"]]
