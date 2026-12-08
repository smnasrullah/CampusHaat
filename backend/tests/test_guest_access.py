"""What someone without an account may see. Every field in a guest answer is a decision: the key sets are exact."""
import uuid
from decimal import Decimal

import pytest

from app.core.config import get_settings
from app.core.db import SessionLocal
from app.models import Listing, Posting, User
from app.models.enums import ListingStatus, PostStatus
from tests import helpers as h

CARD_KEYS = {"id", "post_type", "title", "description_excerpt", "skills", "budget_min", "budget_max", "institution_name", "created_at", "proposal_count"}
DETAIL_KEYS = CARD_KEYS | {"requires_login"}
LISTING_KEYS = {
    "id", "kind", "category_id", "title", "description", "condition", "price", "quantity", "status", "institution_id", "department",
    "course_code", "author", "isbn", "edition", "publisher", "brand", "images", "rating", "rating_count", "created_at", "institution", "district",
}
LISTING_DETAIL_KEYS = LISTING_KEYS | {"seller", "shop_slug"}  # the shop's public page; ids stay private
SELLER_KEYS = {"first_name", "rating", "rating_count"}

LONG = "Typeset a forty page thesis in LaTeX before the submission date. " * 4 + "SECRET-TAIL only members may read this."
BODY = {"post_type": "task", "title": "Thesis typesetting help", "description": LONG, "budget_min": "500", "budget_max": "900", "skills": [f"skill {i}" for i in range(9)]}


async def world(client, clock) -> dict:
    admin = await h.make_admin(client, clock)
    inst = (await client.get("/institutions", params={"q": "North South"})).json()[0]["id"]
    users = {}
    for name in ("poster", "invitee"):
        users[name] = await h.register(client, clock, institution_id=inst, full_name=f"Md. {name.title()} Chowdhury")
        await h.verify_user(client, clock, admin, users[name])
    return {"admin": admin, "inst": inst, **users}


async def post(client, poster: dict, **kw) -> dict:
    r = await client.post("/postings", headers=poster["headers"], json={**BODY, **kw})
    assert r.status_code == 201, r.text
    return r.json()


async def set_status(model, row_id: str, status) -> None:
    async with SessionLocal() as db:
        row = await db.get(model, uuid.UUID(row_id))
        row.status = status
        await db.commit()


# ------------------------------------------------------------ job board
async def test_guest_sees_only_public_open_posts_and_exactly_these_fields(client, totp_clock):
    w = await world(client, totp_clock)
    pub = await post(client, w["poster"], visibility="public")
    uni = await post(client, w["poster"], visibility="university", title="Only for my university")
    prv = await post(client, w["poster"], visibility="private", title="Private request", invites=[{"email": w["invitee"]["email"]}])
    closed = []
    for status in (PostStatus.IN_PROGRESS, PostStatus.COMPLETED, PostStatus.CANCELLED, PostStatus.CLOSED):
        p = await post(client, w["poster"], visibility="public", title=f"Not open {status.value}")
        await set_status(Posting, p["id"], status)
        closed.append(p)

    r = await client.get("/public/postings")
    assert r.status_code == 200, r.text
    assert set(r.json()) == {"items", "total", "page", "page_size"}
    assert [x["id"] for x in r.json()["items"]] == [pub["id"]] and r.json()["total"] == 1
    card = r.json()["items"][0]
    assert set(card) == CARD_KEYS

    detail = await client.get(f"/public/postings/{pub['id']}")
    assert detail.status_code == 200 and set(detail.json()) == DETAIL_KEYS and detail.json()["requires_login"] is True
    assert set(detail.json()["institution_name"]) == {"name_en", "name_bn"}
    assert len(card["description_excerpt"]) <= 141 and card["skills"] == [f"skill {i}" for i in range(6)]
    for body in (r.text, detail.text):
        for secret in ("SECRET-TAIL", "Chowdhury", w["poster"]["id"], w["poster"]["email"], "poster_id", "invites"):
            assert secret not in body, secret

    for hidden in (uni, prv, *closed):
        got = await client.get(f"/public/postings/{hidden['id']}")
        assert got.status_code == 404 and got.json()["detail"]["code"] == "posting_not_found", hidden["title"]
    missing = await client.get(f"/public/postings/{uuid.uuid4()}")
    assert missing.json() == (await client.get(f"/public/postings/{prv['id']}")).json()  # a hidden post looks like no post


async def test_guest_search_reads_titles_and_skills_never_the_rest_of_the_description(client, totp_clock):
    w = await world(client, totp_clock)
    pub = await post(client, w["poster"], visibility="public")

    async def found(**params) -> list[str]:
        return [x["id"] for x in (await client.get("/public/postings", params=params)).json()["items"]]

    assert await found(q="thesis") == [pub["id"]]
    assert await found(q="skill 8") == [pub["id"]]
    assert await found(q="SECRET-TAIL") == []  # otherwise the hidden text could be guessed letter by letter
    assert await found(institution_id=w["inst"], post_type="task", min_budget=800, max_budget=600, sort="budget_high") == [pub["id"]]
    assert await found(post_type="job") == []


@pytest.mark.parametrize(("applicants", "bucket"), [(0, "0"), (1, "1–5"), (5, "1–5"), (6, "5+")])
async def test_proposal_count_is_only_a_bucket(client, totp_clock, applicants, bucket):
    from app.models import Proposal

    w = await world(client, totp_clock)
    pub = await post(client, w["poster"], visibility="public")
    async with SessionLocal() as db:
        for i in range(applicants):
            uid = await h.quick_user(f"Applicant {i}", i + 1)
            db.add(Proposal(posting_id=uuid.UUID(pub["id"]), freelancer_id=uuid.UUID(uid), cover_letter="x" * 30, bid_amount=Decimal("10"), eta_days=1))
        await db.commit()
    assert (await client.get(f"/public/postings/{pub['id']}")).json()["proposal_count"] == bucket
    assert (await client.get("/public/postings")).json()["items"][0]["proposal_count"] == bucket


async def test_contact_details_typed_into_text_are_hidden_from_guests(client, totp_clock):
    w = await world(client, totp_clock)
    leak = "Call 01712-345678 or +880 1812 345678, ০১৯১২৩৪৫৬৭৮, mail rahim.k@gmail.com now."
    pub = await post(client, w["poster"], visibility="public", title="Tutor, ring 01712345678", description=leak, skills=["a@b.com"])
    text = (await client.get(f"/public/postings/{pub['id']}")).text
    for secret in ("01712", "345678", "1812", "০১৯১২", "rahim.k", "a@b.com"):
        assert secret not in text, secret
    # members still read what was written
    assert (await client.get(f"/postings/{pub['id']}", headers=w["invitee"]["headers"])).json()["description"] == leak


# ------------------------------------------------------------ signed in
async def test_students_read_their_university_and_invited_posts_other_account_types_public_ones_only(client, totp_clock):
    w = await world(client, totp_clock)
    pub = await post(client, w["poster"], visibility="public")
    uni = await post(client, w["poster"], visibility="university", title="Only for my university")
    # a new student account is ACTIVE at once (no NID): the declared university and the invited address open posts
    fresh = await h.register(client, totp_clock, institution_id=w["inst"])
    prv = await post(client, w["poster"], visibility="private", title="Private request", invites=[{"email": fresh["email"]}])
    listed = {x["id"] for x in (await client.get("/postings", headers=fresh["headers"])).json()["items"]}
    assert listed == {pub["id"], uni["id"], prv["id"]}
    applied = await client.post(f"/postings/{pub['id']}/proposals", headers=fresh["headers"], json={"cover_letter": "x" * 30, "bid_amount": "5", "eta_days": 1})
    assert applied.status_code == 201, applied.text
    # a delivery account holding the invited address reads public posts only and cannot apply
    courier = await h.register(client, totp_clock, email=fresh["email"], phone=fresh["phone"], account_type="delivery")
    assert [x["id"] for x in (await client.get("/postings", headers=courier["headers"])).json()["items"]] == [pub["id"]]
    assert (await client.get("/postings", headers=courier["headers"], params={"invited": True})).json()["items"] == []
    full = await client.get(f"/postings/{pub['id']}", headers=courier["headers"])
    assert full.status_code == 200 and full.json()["description"] == LONG and full.json()["poster_name"]
    for hidden in (uni, prv):
        assert (await client.get(f"/postings/{hidden['id']}", headers=courier["headers"])).status_code == 404
    applied = await client.post(f"/postings/{pub['id']}/proposals", headers=courier["headers"], json={"cover_letter": "x" * 30, "bid_amount": "5", "eta_days": 1})
    assert applied.status_code == 403 and applied.json()["detail"]["code"] == "account_type_forbidden"


async def test_guests_are_refused_everywhere_an_account_is_needed(client, totp_clock):
    some = uuid.uuid4()
    calls = [
        ("get", "/postings"), ("get", f"/postings/{some}"), ("post", "/postings"), ("get", f"/postings/{some}/proposals"),
        ("post", f"/postings/{some}/proposals"), ("get", f"/postings/{some}/contracts"), ("get", f"/postings/{some}/invites"),
        ("get", "/saved-searches"), ("get", "/skills"), ("get", "/orders"), ("post", "/orders"), ("get", "/cart"),
        ("put", f"/cart/{some}"), ("get", "/wishlist"), ("put", f"/wishlist/{some}"), ("get", "/conversations"),
        ("post", "/conversations"), ("post", "/listings"), ("post", "/reviews"), ("post", "/reports"),
        ("get", f"/users/{some}"), ("get", f"/users/{some}/reviews"),
    ]
    for method, url in calls:
        r = await client.request(method.upper(), url, json={} if method in ("post", "put") else None)
        assert r.status_code == 401, f"{method} {url}: {r.status_code} {r.text}"


async def test_a_bad_token_is_refused_not_treated_as_a_guest(client):
    for url in ("/listings", f"/listings/{uuid.uuid4()}", "/listings/by-category"):
        r = await client.get(url, headers={"Authorization": "Bearer nonsense"})
        assert r.status_code == 401, url  # the web app then refreshes the session instead of showing the guest page


# ------------------------------------------------------------ listings
async def listing(client, owner: dict, **kw) -> str:
    dhaka = await h.district_id(client, "Dhaka")
    body = {
        "kind": "book", "title": "Anatomy atlas", "condition": "good", "price": "900", "area_id": dhaka, "attributes": {"phone": "01712345678"},
        "description": "Clean copy. Call 01712-345678 or write rahim@gmail.com", **kw,
    }
    r = await client.post("/listings", headers=owner["headers"], json=body)
    assert r.status_code == 201, r.text
    return r.json()["id"]


async def test_guest_listing_answers_hold_only_public_fields(client, totp_clock):
    w = await world(client, totp_clock)
    lid = await listing(client, w["poster"])

    page = await client.get("/listings")
    sections = await client.get("/listings/by-category")
    detail = await client.get(f"/listings/{lid}")
    assert set(page.json()["items"][0]) == LISTING_KEYS
    assert set(detail.json()) == LISTING_DETAIL_KEYS
    assert set(detail.json()["seller"]) == SELLER_KEYS and detail.json()["seller"]["first_name"] == "Poster"
    assert detail.json()["district"]["name_en"] == "Dhaka"
    for r in (page, sections, detail):
        assert r.status_code == 200
        for secret in (w["poster"]["id"], "Chowdhury", "seller_id", "shop_id", "area_id", "attributes", "01712", "rahim@"):
            assert secret not in r.text, secret

    member = (await client.get(f"/listings/{lid}", headers=w["invitee"]["headers"])).json()
    assert member["seller_id"] == w["poster"]["id"] and "01712-345678" in member["description"]
    assert (await client.get("/listings", headers=w["invitee"]["headers"])).json()["items"][0]["seller_id"] == w["poster"]["id"]


async def test_guest_by_category_items_use_the_public_shape(client, totp_clock):
    w = await world(client, totp_clock)
    category = (await client.get("/categories", params={"kind": "book"})).json()[0]["id"]
    await listing(client, w["poster"], category_id=category)
    items = [i for s in (await client.get("/listings/by-category")).json() for i in s["items"]]
    assert items and all(set(i) == LISTING_KEYS for i in items)


async def test_guests_open_only_listings_that_are_on_show(client, totp_clock):
    w = await world(client, totp_clock)
    lid = await listing(client, w["poster"])
    for status, code in ((ListingStatus.ACTIVE, 200), (ListingStatus.SOLD, 200), (ListingStatus.DRAFT, 404), (ListingStatus.ARCHIVED, 404), (ListingStatus.REMOVED, 404)):
        await set_status(Listing, lid, status)
        assert (await client.get(f"/listings/{lid}")).status_code == code, status
    await set_status(Listing, lid, ListingStatus.ARCHIVED)
    assert (await client.get(f"/listings/{lid}", headers=w["poster"]["headers"])).status_code == 200


async def test_first_name_skips_honorifics(client, totp_clock):
    w = await world(client, totp_clock)
    lid = await listing(client, w["poster"])
    for full, shown in (("Mst. Nusrat Jahan", "Nusrat"), ("Dr Karim Uddin", "Karim"), ("Tanvir", "Tanvir"), ("Md.", "Md.")):
        async with SessionLocal() as db:
            (await db.get(User, uuid.UUID(w["poster"]["id"]))).full_name = full
            await db.commit()
        assert (await client.get(f"/listings/{lid}")).json()["seller"]["first_name"] == shown, full


# ------------------------------------------------------------ against scraping
async def test_guest_pages_are_capped(client, totp_clock):
    w = await world(client, totp_clock)
    await listing(client, w["poster"])
    assert (await client.get("/public/postings", params={"page_size": 25})).status_code == 422
    deep = await client.get("/public/postings", params={"page_size": 24, "page": 21})
    assert deep.status_code == 400 and deep.json()["detail"]["code"] == "guest_page_limit"
    assert (await client.get("/public/postings", params={"page_size": 24, "page": 20})).status_code == 200
    assert (await client.get("/listings", params={"page_size": 100})).json()["page_size"] == 24
    deep = await client.get("/listings", params={"page_size": 24, "page": 21})
    assert deep.status_code == 400 and deep.json()["detail"]["code"] == "guest_page_limit"
    member = await client.get("/listings", headers=w["poster"]["headers"], params={"page_size": 100, "page": 21})
    assert member.status_code == 200 and member.json()["page_size"] == 100


async def test_guest_lists_are_cached_briefly_and_members_never(client, totp_clock):
    w = await world(client, totp_clock)
    lid = await listing(client, w["poster"])
    for url in ("/public/postings", "/listings", "/listings/by-category"):
        r = await client.get(url)
        assert r.headers["cache-control"] == "public, max-age=30", url
        assert "Authorization" in r.headers["vary"], url
    for url in ("/listings", "/listings/by-category", f"/listings/{lid}"):
        r = await client.get(url, headers=w["poster"]["headers"])
        assert r.headers["cache-control"] == "no-store", url
    assert (await client.get(f"/listings/{lid}")).headers["cache-control"] == "no-store"


@pytest.mark.parametrize(("url", "limit"), [("/public/postings", 120), (f"/public/postings/{uuid.uuid4()}", 120), ("/listings", 240), (f"/listings/{uuid.uuid4()}", 240)])
async def test_guest_endpoints_are_rate_limited(client, monkeypatch, url, limit):
    monkeypatch.setattr(get_settings(), "rate_limit_enabled", True)
    codes = {(await client.get(url)).status_code for _ in range(limit)}
    assert 429 not in codes
    r = await client.get(url)
    assert r.status_code == 429 and r.json()["detail"]["code"] == "rate_limited"


# ------------------------------------------------------------ search engines
async def test_sitemap_lists_public_product_pages_and_nothing_private(client, totp_clock):
    w = await world(client, totp_clock)
    shown = await listing(client, w["poster"])
    gone = await listing(client, w["poster"], title="Taken down")
    await set_status(Listing, gone, ListingStatus.REMOVED)
    job = await post(client, w["poster"], visibility="public")
    r = await client.get("/public/sitemap.xml")
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/xml")
    assert f"<loc>http://web.test/listing/{shown}</loc>" in r.text
    for page in ("/how-it-works", "/help", "/terms", "/privacy", "/community", "/refunds"):
        assert f"<loc>http://web.test{page}</loc>" in r.text, page
    assert gone not in r.text and job["id"] not in r.text and w["poster"]["id"] not in r.text and "/jobs/" not in r.text
    robots = await client.get("/public/robots.txt")
    assert "Sitemap: http://web.test/sitemap.xml" in robots.text and "Disallow: /jobs/" in robots.text and "Disallow: /app" in robots.text


def test_masking_stays_quick_on_hostile_text():
    """Anyone can write 8000 characters into a description, and every guest page masks it."""
    import time

    from app.services.public_view import scrub

    start = time.perf_counter()
    for text in ("a" * 100_000, "." * 100_000, "(" * 100_000, "0 1 " * 25_000, "+" + " " * 100_000, "a@" * 50_000):
        scrub(text)
    assert time.perf_counter() - start < 3
