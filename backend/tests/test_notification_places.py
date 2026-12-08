"""Each notification opens the exact thing it is about (Phase 23-1)."""
from tests import money_flow as m
from tests.test_job_features import apply, people, post


async def notices(client, user: dict) -> list[dict]:
    return (await client.get("/notifications", headers=user["headers"])).json()


async def last(client, user: dict, kind: str) -> dict:
    return next(n for n in await notices(client, user) if n["type"] == kind)


async def opens(client, user: dict, kind: str) -> str:
    note = await last(client, user, kind)
    r = await client.post(f"/notifications/{note['id']}/open", headers=user["headers"])
    assert r.status_code == 200, r.text
    return r.json()["route"]


async def test_a_new_proposal_opens_the_inbox_and_a_declined_one_the_sent_list(client, totp_clock):
    _, u = await people(client, totp_clock, poster=0, taker=0)
    p = await post(client, u["poster"])
    prop = (await apply(client, u["taker"], p)).json()
    assert await opens(client, u["poster"], "proposal_new") == f"/jobs/{p['id']}#proposals"
    assert (await client.post(f"/proposals/{prop['id']}/decline", headers=u["poster"]["headers"])).status_code == 200
    assert await opens(client, u["taker"], "proposal_rejected") == f"/app/proposals?item={p['id']}"
    assert (await last(client, u["taker"], "proposal_rejected"))["target"]["id"] == p["id"]  # the row to point at


async def test_a_courier_offer_opens_the_offers(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await m.open_for_offers(client, w)
    await m.offer(client, w, oid, "60")
    assert await opens(client, w["buyer"], "delivery_offer") == f"/app/orders/{oid}#offers"


async def test_a_review_opens_the_review_itself(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await m.completed(client, w)
    body = {"context": "order", "context_id": oid, "rating": 5, "comment": "Smooth"}
    review = (await client.post("/reviews", headers=w["buyer"]["headers"], json=body)).json()
    note = await last(client, w["seller"], "review_new")
    assert note["target"]["id"] == review["id"]
    assert await opens(client, w["seller"], "review_new") == f"/app/reviews?tab=received&item={review['id']}"

    r = await client.get("/reviews/mine", headers=w["seller"]["headers"], params={"received": True})
    [row] = r.json()
    assert (row["id"], row["comment"]) == (review["id"], "Smooth") and row["other_name"].startswith("Test User")


async def test_a_courier_is_taken_to_the_order_they_were_reviewed_for(client, totp_clock):
    w = await m.world(client, totp_clock)
    oid = await m.completed(client, w)
    await client.post("/reviews", headers=w["buyer"]["headers"], json={"context": "delivery", "context_id": oid, "rating": 4})
    assert await opens(client, w["courier"], "review_new") == f"/delivery/jobs/{oid}"


async def test_the_outcome_of_a_report_reaches_the_reporter_once(client, totp_clock):
    admin, u = await people(client, totp_clock, poster=0, taker=0)
    report = (await client.post("/reports", headers=u["taker"]["headers"], json={"target_type": "user", "target_id": u["poster"]["id"], "reason": "spam"})).json()
    url = f"/admin/reports/{report['id']}/resolve"
    for status in ("investigating", "resolved", "resolved"):
        r = await client.post(url, headers=admin["headers"], json={"status": status, "admin_note": "internal only"})
        assert r.status_code == 200, r.text
    mine = [n for n in await notices(client, u["taker"]) if n["type"].startswith("report_")]
    assert [n["type"] for n in mine] == ["report_resolved"]
    assert "internal only" not in str(mine)
    assert not [n for n in await notices(client, u["poster"]) if n["type"].startswith("report_")]  # the reported person is not told


async def test_a_support_reply_and_a_resolved_report_open_the_support_chat(client, totp_clock):
    admin, u = await people(client, totp_clock, taker=0)
    user = u["taker"]
    sent = await client.post("/support/reports", headers=user["headers"], json={"category": "bug", "text": "The cart page shows nothing at all."})
    assert sent.status_code == 201, sent.text
    [row] = (await client.get("/admin/support/reports", headers=admin["headers"])).json()
    reply = await client.post(f"/admin/support/{row['conversation_id']}/messages", headers=admin["headers"], json={"body": "Looking into it."})
    assert reply.status_code == 201, reply.text
    chat = f"/app/messages?c={row['conversation_id']}"
    assert await opens(client, user, "message") == chat
    for _ in range(2):
        r = await client.patch(f"/admin/support/reports/{row['id']}", headers=admin["headers"], json={"status": "resolved"})
        assert r.status_code == 200, r.text
    assert [n["type"] for n in await notices(client, user)].count("support_resolved") == 1
    assert await opens(client, user, "support_resolved") == chat


async def test_a_contract_message_opens_that_chat(client, totp_clock):
    _, u = await people(client, totp_clock, poster=0, taker=0)
    p = await post(client, u["poster"])
    prop = (await apply(client, u["taker"], p)).json()
    contract = (await client.post(f"/proposals/{prop['id']}/accept", headers=u["poster"]["headers"])).json()
    conversations = (await client.get("/conversations", headers=u["poster"]["headers"])).json()
    items = conversations["items"] if isinstance(conversations, dict) else conversations
    conv = next(c for c in items if c["kind"] == "contract")
    r = await client.post(f"/conversations/{conv['id']}/messages", headers=u["poster"]["headers"], json={"body": "Welcome aboard."})
    assert r.status_code == 201, r.text
    assert await opens(client, u["taker"], "message") == f"/app/messages?c={conv['id']}"
    assert await opens(client, u["taker"], "proposal_accepted") == f"/app/contracts/{contract['id']}"
