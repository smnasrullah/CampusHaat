"""Job visibility matrix, invitations, proposals, team hiring, saved searches, skill suggestions, usernames."""
import pytest
from sqlalchemy import select

from app.core import messaging
from app.core.db import SessionLocal
from app.models import Notification, NotificationDelivery, Posting
from app.services import notifications
from tests import helpers as h

BODY = {"post_type": "task", "title": "Need a tutor for Data Structures", "description": "Looking for someone to help with DS before finals.", "budget_min": "500"}
PROPOSAL = {"cover_letter": "I scored A+ in DS and have tutored before.", "bid_amount": "800", "eta_days": 3}


async def people(client, clock, /, **institutions) -> tuple[dict, dict]:
    """Verified users by name, each at the given institution (0 or 1)."""
    admin = await h.make_admin(client, clock)
    inst = [
        (await client.get("/institutions", params={"q": q})).json()[0]["id"] for q in ("North South", "Brac University")
    ]
    users = {}
    for name, i in institutions.items():
        users[name] = await h.register(client, clock, institution_id=inst[i])
        await h.verify_user(client, clock, admin, users[name])
    return admin, users


async def set_username(client, u: dict, name: str):
    return await client.patch("/me", headers=u["headers"], json={"username": name})


async def post(client, poster: dict, **kw) -> dict:
    r = await client.post("/postings", headers=poster["headers"], json={**BODY, **kw})
    assert r.status_code == 201, r.text
    return r.json()


async def apply(client, u: dict, posting: dict, **kw):
    return await client.post(f"/postings/{posting['id']}/proposals", headers=u["headers"], json={**PROPOSAL, **kw})


async def count(client, u: dict, kind: str) -> int:
    return sum(n["type"] == kind for n in (await client.get("/notifications", headers=u["headers"])).json())


# ------------------------------------------------------------ visibility matrix
@pytest.mark.parametrize(
    ("visibility", "sees"),
    [
        ("public", {"poster", "mate", "by_name", "by_email", "outsider"}),
        ("university", {"poster", "mate"}),
        ("private", {"poster", "by_name", "by_email"}),
    ],
)
async def test_visibility_matrix(client, totp_clock, visibility, sees):
    _, u = await people(client, totp_clock, poster=0, mate=0, by_name=1, by_email=1, outsider=1)
    assert (await set_username(client, u["by_name"], "invitee_one")).status_code == 200
    p = await post(client, u["poster"], visibility=visibility, invites=[{"username": "invitee_one"}, {"email": u["by_email"]["email"].upper()}])

    for name, user in u.items():
        expected = name in sees
        listed = p["id"] in [x["id"] for x in (await client.get("/postings", headers=user["headers"])).json()["items"]]
        assert listed == expected, f"{visibility}: list for {name}"
        detail = await client.get(f"/postings/{p['id']}", headers=user["headers"])
        assert detail.status_code == (200 if expected else 404), f"{visibility}: detail for {name}"
        if name == "poster":
            continue
        assert (await apply(client, user, p)).status_code == (201 if expected else 404), f"{visibility}: apply by {name}"
        chat = await client.post("/conversations", headers=user["headers"], json={"other_user_id": u["poster"]["id"], "kind": "posting", "context_id": p["id"]})
        assert chat.status_code == (201 if expected else 404), f"{visibility}: chat by {name}"
        # an invitation tells only people who can actually open the post
        assert await count(client, user, "job_invite") == (1 if expected and name.startswith("by_") else 0), f"{visibility}: notice for {name}"


async def test_signed_out_and_unverified_users_see_no_posts(client, totp_clock):
    _, u = await people(client, totp_clock, poster=0)
    p = await post(client, u["poster"])
    assert (await client.get(f"/postings/{p['id']}")).status_code == 401
    fresh = await h.register(client, totp_clock)
    assert (await client.get(f"/postings/{p['id']}", headers=fresh["headers"])).status_code == 403


# ------------------------------------------------------------------ invitations
async def test_email_invite_never_says_whether_the_address_has_an_account(client, totp_clock):
    admin, u = await people(client, totp_clock, poster=0, known=1)
    known = await client.post("/postings", headers=u["poster"]["headers"], json={**BODY, "visibility": "private", "invites": [{"email": u["known"]["email"]}]})
    unknown = await client.post("/postings", headers=u["poster"]["headers"], json={**BODY, "visibility": "private", "invites": [{"email": "later.person@gmail.com"}]})
    assert known.status_code == unknown.status_code == 201
    for r, shown in ((known, u["known"]["email"]), (unknown, "later.person@gmail.com")):
        rows = (await client.get(f"/postings/{r.json()['id']}/invites", headers=u["poster"]["headers"])).json()
        assert [set(x) for x in rows] == [{"id", "kind", "label", "name"}]
        assert rows[0]["kind"] == "email" and rows[0]["name"] is None and "***@" in rows[0]["label"] and shown not in str(rows)
    # the address is stored as a blind index and an encrypted mask only
    async with SessionLocal() as db:
        stored = (await db.execute(select(Posting).where(Posting.id.is_not(None)))).scalars().all()
        assert all("@" not in (i.email_idx or "") + (i.email_hint_enc or "") for p in stored for i in p.invites)

    # whoever signs up with that (canonically equal) address later finds the post
    late = await h.start_registration(client, "laterperson+x@gmail.com", "01799999999", full_name="Later Person")
    info = await h.verify_registration(client, late, "laterperson+x@gmail.com", "01799999999")
    r = await client.post("/auth/totp/confirm", json={"setup_token": info["setup_token"], "code": h.next_code(totp_clock, info["totp_secret"])})
    me = {"email": "laterperson+x@gmail.com", "headers": {"Authorization": f"Bearer {r.json()['access_token']}"}}
    await h.verify_user(client, totp_clock, admin, me)
    invited = (await client.get("/postings", headers=me["headers"], params={"invited": True})).json()["items"]
    assert [x["id"] for x in invited] == [unknown.json()["id"]]


async def test_invites_belong_to_the_poster(client, totp_clock):
    _, u = await people(client, totp_clock, poster=0, a=0, b=1)
    await set_username(client, u["a"], "user_a")
    p = await post(client, u["poster"], visibility="private", invites=[{"username": "@user_a"}])
    base = f"/postings/{p['id']}/invites"
    invite_id = (await client.get(base, headers=u["poster"]["headers"])).json()[0]["id"]
    # an invitee sees the post but not the guest list; an outsider does not learn the post exists
    for who, code in (("a", 403), ("b", 404)):
        assert (await client.get(base, headers=u[who]["headers"])).status_code == code
        assert (await client.post(base, headers=u[who]["headers"], json={"email": "x@gmail.com"})).status_code == code
        assert (await client.delete(f"{base}/{invite_id}", headers=u[who]["headers"])).status_code == code
    # another post's invite id is not reachable through my own post
    mine = await post(client, u["b"], visibility="private", invites=[{"email": "someone@gmail.com"}])
    assert (await client.delete(f"/postings/{mine['id']}/invites/{invite_id}", headers=u["b"]["headers"])).status_code == 404
    assert (await client.delete(f"{base}/{invite_id}", headers=u["poster"]["headers"])).json()["detail"]["code"] == "private_needs_invites"
    assert (await client.post(base, headers=u["poster"]["headers"], json={"email": "second@gmail.com"})).status_code == 201
    assert (await client.delete(f"{base}/{invite_id}", headers=u["poster"]["headers"])).status_code == 204
    assert (await client.get(f"/postings/{p['id']}", headers=u["a"]["headers"])).status_code == 404  # invitation withdrawn
    assert (await client.post(base, headers=u["poster"]["headers"], json={"username": "user_a", "email": "x@gmail.com"})).status_code == 422


async def test_username_lookup_and_rules(client, totp_clock):
    _, u = await people(client, totp_clock, a=0, b=0)
    assert (await set_username(client, u["a"], "rahim_cse")).json()["username"] == "rahim_cse"
    assert (await set_username(client, u["b"], "rahim_cse")).json()["detail"]["code"] == "username_taken"
    assert (await set_username(client, u["b"], "admin")).json()["detail"]["code"] == "username_taken"
    for bad in ("ab", "Has Space", "1abc", "x" * 31):
        assert (await set_username(client, u["b"], bad)).status_code == 422, bad
    found = await client.get("/user-lookup", headers=u["b"]["headers"], params={"username": "@Rahim_CSE"})
    assert found.json() == {"username": "rahim_cse", "name": found.json()["name"]}  # no id, no contact detail
    await client.post("/blocks", headers=u["a"]["headers"], json={"user_id": u["b"]["id"]})
    assert (await client.get("/user-lookup", headers=u["b"]["headers"], params={"username": "rahim_cse"})).status_code == 404
    r = await client.post("/postings", headers=u["b"]["headers"], json={**BODY, "visibility": "private", "invites": [{"username": "rahim_cse"}]})
    assert r.status_code == 404
    assert (await client.patch("/me", headers=u["a"]["headers"], json={"username": None})).json()["username"] is None


async def test_invite_email_and_push_carry_no_user_text(client, totp_clock):
    _, u = await people(client, totp_clock, poster=0, friend=0)
    p = await post(client, u["poster"], title="Secret title with 01712345678", invites=[{"email": u["friend"]["email"]}])
    async with SessionLocal() as db:
        rows = (await db.execute(select(NotificationDelivery).where(NotificationDelivery.kind == "job_invite"))).scalars().all()
        assert {r.channel.value for r in rows} == {"email", "push"}
        assert all(r.params == {"posting_id": p["id"]} for r in rows)
        note = (await db.execute(select(Notification).where(Notification.type == "job_invite"))).scalar_one()
        assert note.payload["title"].startswith("Secret title")  # in the app only
    await notifications.deliver_due(SessionLocal)
    mail = next(m for m in messaging.outbox if m.template == "job_invite")
    assert f"/jobs/{p['id']}" in mail.body and "Secret" not in mail.body


# -------------------------------------------------------------------- proposals
async def test_proposal_edit_withdraw_and_apply_again(client, totp_clock):
    _, u = await people(client, totp_clock, poster=0, a=0, b=0)
    p = await post(client, u["poster"])
    prop = (await apply(client, u["a"], p)).json()
    edit = {**PROPOSAL, "bid_amount": "700.50"}
    url = f"/proposals/{prop['id']}"
    for who in ("b", "poster"):  # not yours to change
        assert (await client.patch(url, headers=u[who]["headers"], json=edit)).status_code == 404
        assert (await client.post(f"{url}/withdraw", headers=u[who]["headers"])).status_code == 404
    assert (await client.patch(url, headers=u["a"]["headers"], json=edit)).json()["bid_amount"] == "700.50"
    assert (await client.get(f"/postings/{p['id']}", headers=u["a"]["headers"])).json()["my_proposal"]["bid_amount"] == "700.50"
    assert (await client.post(f"{url}/withdraw", headers=u["a"]["headers"])).json()["status"] == "withdrawn"
    assert (await client.get(f"/postings/{p['id']}/proposals", headers=u["poster"]["headers"])).json() == []
    assert (await client.post(f"{url}/accept", headers=u["poster"]["headers"])).json()["detail"]["code"] == "proposal_not_acceptable"
    assert (await client.patch(url, headers=u["a"]["headers"], json=edit)).json()["detail"]["code"] == "proposal_locked"
    again = await apply(client, u["a"], p)
    assert again.status_code == 201 and again.json()["id"] == prop["id"] and again.json()["status"] == "submitted"
    row = (await client.get(f"/postings/{p['id']}/proposals", headers=u["poster"]["headers"])).json()[0]
    assert row["freelancer_name"] and row["contract_id"] is None
    assert (await client.post(f"{url}/accept", headers=u["poster"]["headers"])).status_code == 201
    for r in (await client.patch(url, headers=u["a"]["headers"], json=edit), await client.post(f"{url}/withdraw", headers=u["a"]["headers"])):
        assert r.json()["detail"]["code"] == "proposal_locked"


async def test_team_project_hires_up_to_its_size(client, totp_clock):
    _, u = await people(client, totp_clock, poster=0, a=0, b=0, c=0)
    p = await post(client, u["poster"], post_type="project", team_size=2)
    ids = {n: (await apply(client, u[n], p)).json()["id"] for n in ("a", "b", "c")}
    accept = lambda n: client.post(f"/proposals/{ids[n]}/accept", headers=u["poster"]["headers"])  # noqa: E731
    first = await accept("a")
    assert first.status_code == 201
    assert (await accept("a")).status_code == 400
    detail = (await client.get(f"/postings/{p['id']}", headers=u["poster"]["headers"])).json()
    assert (detail["status"], detail["hired"]) == ("open", 1)
    assert (await accept("b")).status_code == 201
    assert (await accept("c")).status_code == 400  # team full
    assert (await client.get(f"/postings/{p['id']}", headers=u["poster"]["headers"])).json()["status"] == "in_progress"
    assert await count(client, u["c"], "proposal_rejected") == 1
    team = (await client.get(f"/postings/{p['id']}/contracts", headers=u["poster"]["headers"])).json()
    assert sorted(t["freelancer_id"] for t in team) == sorted([u["a"]["id"], u["b"]["id"]])
    assert (await client.get(f"/postings/{p['id']}/contracts", headers=u["a"]["headers"])).status_code == 403
    # each member has their own contract and cannot open the other's
    other = team[1] if team[0]["freelancer_id"] == u["a"]["id"] else team[0]
    assert (await client.get(f"/contracts/{other['id']}", headers=u["a"]["headers"])).status_code == 404


async def test_close_hiring_early(client, totp_clock):
    _, u = await people(client, totp_clock, poster=0, a=0, b=0)
    p = await post(client, u["poster"], post_type="project", team_size=3)
    pa = (await apply(client, u["a"], p)).json()
    await apply(client, u["b"], p)
    await client.post(f"/proposals/{pa['id']}/accept", headers=u["poster"]["headers"])
    assert (await client.post(f"/postings/{p['id']}/close-hiring", headers=u["a"]["headers"])).status_code == 403
    r = await client.post(f"/postings/{p['id']}/close-hiring", headers=u["poster"]["headers"])
    assert r.json()["status"] == "in_progress"
    assert (await client.get(f"/postings/{p['id']}", headers=u["b"]["headers"])).json()["my_proposal"]["status"] == "rejected"
    empty = await post(client, u["poster"])
    assert (await client.post(f"/postings/{empty['id']}/close-hiring", headers=u["poster"]["headers"])).json()["status"] == "cancelled"


# ------------------------------------------------------- saved searches, skills
async def test_saved_searches_are_private(client, totp_clock):
    _, u = await people(client, totp_clock, a=0, b=0)
    body = {"name": "Design tasks", "filters": {"q": "design", "post_type": "task", "min_budget": "100"}}
    s = await client.post("/saved-searches", headers=u["a"]["headers"], json=body)
    assert s.status_code == 201
    again = await client.post("/saved-searches", headers=u["a"]["headers"], json={**body, "filters": {"q": "logo"}})
    rows = (await client.get("/saved-searches", headers=u["a"]["headers"])).json()
    assert again.json()["id"] == s.json()["id"] and [r["filters"]["q"] for r in rows] == ["logo"]
    assert (await client.get("/saved-searches", headers=u["b"]["headers"])).json() == []
    assert (await client.delete(f"/saved-searches/{s.json()['id']}", headers=u["b"]["headers"])).status_code == 404
    for i in range(19):
        assert (await client.post("/saved-searches", headers=u["a"]["headers"], json={"name": f"s{i}", "filters": {}})).status_code == 201
    r = await client.post("/saved-searches", headers=u["a"]["headers"], json={"name": "one too many", "filters": {}})
    assert r.json()["detail"]["code"] == "too_many_saved_searches"
    assert (await client.delete(f"/saved-searches/{s.json()['id']}", headers=u["a"]["headers"])).status_code == 204


async def test_skill_suggestions_come_from_public_posts_only(client, totp_clock):
    _, u = await people(client, totp_clock, a=0, b=1)
    first = await post(client, u["a"], skills=[" Python ", "python", "PyTorch"])
    assert first["skills"] == ["Python", "PyTorch"]  # trimmed, no case-only duplicates
    await post(client, u["a"], skills=["Python"])
    await post(client, u["a"], visibility="university", skills=["Pyongyang-secret"])
    await post(client, u["a"], visibility="private", invites=[{"email": "x@gmail.com"}], skills=["Pylon-secret"])
    get = lambda q: client.get("/skills", headers=u["b"]["headers"], params={"q": q})  # noqa: E731
    assert (await get("py")).json() == ["Python", "PyTorch"]
    assert (await get("secret")).json() == []
