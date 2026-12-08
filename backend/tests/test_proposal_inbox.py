"""The two sides of hiring: the poster's inbox (shortlist, decline, counts) and "Proposals I sent" (Phase 23-1)."""
from tests.test_job_features import apply, count, people, post


async def hiring(client, clock):
    _, u = await people(client, clock, poster=0, taker=0, other=0)
    p = await post(client, u["poster"])
    prop = (await apply(client, u["taker"], p)).json()
    return u, p, prop


async def decide(client, user: dict, prop: dict, verb: str, method: str = "post"):
    return await client.request(method.upper(), f"/proposals/{prop['id']}/{verb}", headers=user["headers"])


async def test_poster_shortlists_and_takes_it_back(client, totp_clock):
    u, p, prop = await hiring(client, totp_clock)
    assert (await decide(client, u["poster"], prop, "shortlist")).json()["status"] == "shortlisted"
    assert (await decide(client, u["poster"], prop, "shortlist")).json()["status"] == "shortlisted"  # twice is fine
    assert (await decide(client, u["poster"], prop, "shortlist", "delete")).json()["status"] == "submitted"


async def test_declining_tells_the_applicant_once_and_is_final(client, totp_clock):
    u, p, prop = await hiring(client, totp_clock)
    r = await decide(client, u["poster"], prop, "decline")
    assert r.status_code == 200 and r.json()["status"] == "rejected", r.text
    assert await count(client, u["taker"], "proposal_rejected") == 1
    for verb in ("decline", "shortlist", "accept"):
        assert (await decide(client, u["poster"], prop, verb)).status_code == 400, verb
    assert (await apply(client, u["taker"], p)).json()["detail"]["code"] == "already_applied"
    assert await count(client, u["taker"], "proposal_rejected") == 1


async def test_only_the_poster_decides(client, totp_clock):
    u, p, prop = await hiring(client, totp_clock)
    for who in ("taker", "other"):
        for verb, method in (("shortlist", "post"), ("shortlist", "delete"), ("decline", "post")):
            r = await decide(client, u[who], prop, verb, method)
            assert r.status_code == 403, (who, verb, method)
    assert (await client.post(f"/proposals/{prop['id']}/decline")).status_code == 401


async def test_proposals_on_a_hidden_post_do_not_exist_for_strangers(client, totp_clock):
    _, u = await people(client, totp_clock, poster=0, taker=0, far=1)
    p = await post(client, u["poster"], visibility="university")
    prop = (await apply(client, u["taker"], p)).json()
    assert (await decide(client, u["far"], prop, "decline")).status_code == 404


async def test_proposals_i_sent_show_the_post_and_where_they_stand(client, totp_clock):
    u, p, prop = await hiring(client, totp_clock)
    contract = (await decide(client, u["poster"], prop, "accept")).json()
    r = await client.get("/proposals/mine", headers=u["taker"]["headers"])
    assert r.status_code == 200, r.text
    [row] = r.json()
    assert (row["id"], row["status"], row["posting_title"], row["posting_status"], row["contract_id"], row["can_open"]) == (
        prop["id"], "accepted", p["title"], "in_progress", contract["id"], True)
    assert row["poster_name"].startswith("Test User")
    for who in ("poster", "other"):
        assert (await client.get("/proposals/mine", headers=u[who]["headers"])).json() == [], who
    assert (await client.get("/proposals/mine")).status_code == 401


async def test_my_posts_count_the_proposals_waiting(client, totp_clock):
    u, p, prop = await hiring(client, totp_clock)
    second = (await apply(client, u["other"], p)).json()
    await decide(client, u["poster"], prop, "shortlist")

    async def counts(user):
        [row] = (await client.get("/postings", headers=user["headers"], params={"mine": True})).json()["items"]
        return row["proposals"], row["new_proposals"]

    assert await counts(u["poster"]) == (2, 1)
    assert (await client.post(f"/proposals/{second['id']}/withdraw", headers=u["other"]["headers"])).status_code == 200
    assert await counts(u["poster"]) == (1, 0)
    # the public board never says how many applied
    assert "proposals" not in (await client.get("/postings", headers=u["other"]["headers"])).json()["items"][0]
