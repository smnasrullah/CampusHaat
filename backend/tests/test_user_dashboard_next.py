"""The student's dashboard points at the next thing: waiting proposals, listings to look at, jobs (Phase 23-1)."""
from tests.test_job_features import apply, people, post


async def test_dashboard_counts_what_is_waiting(client, totp_clock):
    _, u = await people(client, totp_clock, poster=0, taker=0)
    p = await post(client, u["poster"])
    await apply(client, u["taker"], p)
    body = {"kind": "book", "title": "Gray's Anatomy", "description": "Second year, a few pencil notes.", "condition": "good", "price": "450", "quantity": 1}
    made = await client.post("/listings", headers=u["poster"]["headers"], json=body)
    assert made.status_code == 201, made.text

    d = (await client.get("/dashboard/user", headers=u["poster"]["headers"])).json()
    assert d["counts"]["proposals_waiting"] == 1
    assert d["counts"]["listings_attention"] == 1  # no photo yet
    assert [(x["title"], x["views"]) for x in d["selling"]] == [("Gray's Anatomy", 0)]
    assert [(x["id"], x["proposals"], x["new_proposals"]) for x in d["jobs"]] == [(p["id"], 1, 1)]

    other = (await client.get("/dashboard/user", headers=u["taker"]["headers"])).json()
    assert (other["counts"]["proposals_waiting"], other["selling"], other["jobs"]) == (0, [], [])
