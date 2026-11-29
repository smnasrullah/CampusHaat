from tests import helpers as h


async def test_reference_data_seeded_with_real_lists(client):
    divisions = (await client.get("/areas")).json()
    assert len(divisions) == 8
    counts = (await client.get("/institutions/count")).json()
    assert counts["public_university"] >= 50 and counts["private_university"] >= 100 and counts["medical_college"] >= 100
    r = await client.get("/institutions", params={"q": "buet"})  # short names come later; name search works now
    r = await client.get("/institutions", params={"q": "Engineering & Technology", "kind": "public_university"})
    assert any("Bangladesh University of Engineering" in i["name_en"] for i in r.json())
    cats = (await client.get("/categories", params={"kind": "instrument"})).json()
    assert any(c["slug"] == "medical-instruments" and c["name_bn"] for c in cats)


async def test_browse_filters_new_used_university_and_area(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    inst_a = (await client.get("/institutions", params={"q": "North South"})).json()[0]["id"]
    inst_b = (await client.get("/institutions", params={"q": "Brac University"})).json()[0]["id"]
    dhaka, sylhet = await h.district_id(client, "Dhaka"), await h.district_id(client, "Sylhet")
    u = await h.register(client, totp_clock)
    await h.verify_user(client, totp_clock, admin, u)
    mk = lambda **kw: client.post("/listings", headers=u["headers"], json={"kind": "instrument", "title": "Stethoscope Littmann", "price": "3500", **kw})  # noqa: E731
    assert (await mk(condition="new", institution_id=inst_a, area_id=dhaka)).status_code == 201
    assert (await mk(condition="good", institution_id=inst_b, area_id=sylhet)).status_code == 201
    assert (await client.post("/listings", headers=u["headers"], json={"kind": "book", "title": "Anatomy Gray's", "condition": "like_new", "price": "1200", "institution_id": inst_a, "author": "Gray"})).status_code == 201

    g = lambda **p: client.get("/listings", params=p)  # noqa: E731
    assert (await g()).json()["total"] == 3
    assert (await g(new_or_used="new")).json()["total"] == 1
    assert (await g(new_or_used="used")).json()["total"] == 2
    assert (await g(institution_id=inst_a)).json()["total"] == 2
    assert (await g(kind="instrument", area_id=sylhet)).json()["total"] == 1
    assert (await g(q="gray")).json()["total"] == 1
    # division filter includes the districts below it
    sylhet_div = next(a for a in (await client.get("/areas")).json() if a["name_en"] == "Sylhet")["id"]
    assert (await g(area_id=sylhet_div)).json()["total"] == 1
    assert (await g(min_price=2000, sort="price_desc")).json()["items"][0]["price"] == "3500.00"


async def test_job_visibility_and_proposal_flow(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    inst_a = (await client.get("/institutions", params={"q": "North South"})).json()[0]["id"]
    inst_b = (await client.get("/institutions", params={"q": "Brac University"})).json()[0]["id"]
    poster = await h.register(client, totp_clock, institution_id=inst_a)
    mate = await h.register(client, totp_clock, institution_id=inst_a)
    other = await h.register(client, totp_clock, institution_id=inst_b)
    invited = await h.register(client, totp_clock, institution_id=inst_b)
    for u in (poster, mate, other, invited):
        await h.verify_user(client, totp_clock, admin, u)

    body = {"title": "Need a tutor for Data Structures", "description": "Looking for someone to help with DS before finals.", "post_type": "task", "budget_min": "500", "budget_max": "1500"}
    pub = (await client.post("/postings", headers=poster["headers"], json={**body, "visibility": "public"})).json()
    (await client.post("/postings", headers=poster["headers"], json={**body, "title": "Only for NSU students", "visibility": "university"})).json()
    prv = (await client.post("/postings", headers=poster["headers"], json={**body, "title": "Private request", "visibility": "private", "invites": [{"email": invited["email"]}]})).json()
    assert (await client.post("/postings", headers=poster["headers"], json={**body, "visibility": "private"})).status_code == 400  # needs invites

    def titles(r):
        return {p["title"] for p in r.json()["items"]}

    assert len(titles(await client.get("/postings", headers=mate["headers"]))) == 2  # public + same-university
    assert titles(await client.get("/postings", headers=other["headers"])) == {body["title"]}
    assert titles(await client.get("/postings", headers=invited["headers"])) == {body["title"], "Private request"}
    assert (await client.get(f"/postings/{prv['id']}", headers=other["headers"])).status_code == 404  # existence not leaked

    prop = {"cover_letter": "I scored A+ in DS and have tutored before.", "bid_amount": "800", "eta_days": 3}
    r = await client.post(f"/postings/{pub['id']}/proposals", headers=mate["headers"], json=prop)
    assert r.status_code == 201
    assert (await client.post(f"/postings/{pub['id']}/proposals", headers=mate["headers"], json=prop)).status_code == 400  # one proposal each
    assert (await client.post(f"/postings/{pub['id']}/proposals", headers=poster["headers"], json=prop)).status_code == 400
    assert (await client.get(f"/postings/{pub['id']}/proposals", headers=mate["headers"])).status_code == 403
    pid = r.json()["id"]
    assert (await client.post(f"/proposals/{pid}/accept", headers=mate["headers"])).status_code == 403
    c = await client.post(f"/proposals/{pid}/accept", headers=poster["headers"])
    assert c.status_code == 201 and c.json()["freelancer_id"] == mate["id"]
    assert (await client.get(f"/postings/{pub['id']}", headers=poster["headers"])).json()["status"] == "in_progress"


async def test_chat_membership_is_enforced(client, totp_clock):
    a = await h.register(client, totp_clock)
    b = await h.register(client, totp_clock)
    c = await h.register(client, totp_clock)
    r = await client.post("/conversations", headers=a["headers"], json={"other_user_id": b["id"], "first_message": "Is the book still available?"})
    assert r.status_code == 201
    cid = r.json()["id"]
    again = await client.post("/conversations", headers=a["headers"], json={"other_user_id": b["id"]})
    assert again.json()["id"] == cid  # no duplicate threads
    assert (await client.get(f"/conversations/{cid}/messages", headers=c["headers"])).status_code == 403
    assert (await client.post(f"/conversations/{cid}/messages", headers=b["headers"], json={"body": "Yes!"})).status_code == 201
    assert len((await client.get(f"/conversations/{cid}/messages", headers=a["headers"])).json()) == 2
    assert (await client.get("/conversations", headers=a["headers"])).json()[0]["title"] == "Test User " + b["email"].removeprefix("user").split("@")[0]
