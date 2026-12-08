"""Phase 23-1 security pass on the student / teacher account (docs/SECURITY-AUDIT-USER.md). One test per finding."""
import uuid

from tests import helpers as h
from tests.test_account_self import leave
from tests.test_my_listings import act, photo
from tests.test_my_listings import world as world  # noqa: F401 (the fixture)

NOWHERE = str(uuid.uuid4())


# U1: an admin's takedown keeps its evidence; a deleted listing keeps the photos it is restored with
async def test_photos_of_a_removed_or_deleted_listing_stay_as_they_are(client, world):
    seller, admin, lid = world["seller"], world["admin"], world["id"]
    first, second = await photo(client, seller, lid), await photo(client, seller, lid)
    r = await client.post(f"/admin/listings/{lid}/remove", headers=admin["headers"], json={"reason": "Pirated copy of a textbook"})
    assert r.status_code == 204, r.text
    for state in ("removed", "deleted"):
        if state == "deleted":
            assert (await client.post(f"/admin/listings/{lid}/restore", headers=admin["headers"])).status_code == 204
            assert (await client.delete(f"/listings/{lid}", headers=seller["headers"])).status_code == 204
        r = await client.delete(f"/listings/{lid}/images/{first['id']}", headers=seller["headers"])
        assert r.status_code == 400 and r.json()["detail"]["code"] == "listing_unavailable", (state, r.text)
        r = await client.patch(f"/listings/{lid}/images/order", headers=seller["headers"], json={"image_ids": [second["id"], first["id"]]})
        assert r.status_code == 400 and r.json()["detail"]["code"] == "listing_unavailable", (state, r.text)


# U2: deactivating hides every listing that names the seller, sold-out ones too
async def test_deactivating_hides_sold_out_listings_too(client, totp_clock, world):
    seller, buyer, lid = world["seller"], world["buyer"], world["id"]
    assert (await act(client, seller, lid, "mark-sold")).status_code == 200
    assert (await client.get(f"/listings/{lid}")).status_code == 200  # sold items stay on show while the seller is here
    assert (await leave(client, totp_clock, seller)).status_code == 204
    assert (await client.get(f"/listings/{lid}")).status_code == 404
    assert (await client.get(f"/listings/{lid}", headers=buyer["headers"])).status_code == 404
    await h.login(client, totp_clock, seller)
    mine = (await client.get("/listings/mine", headers=seller["headers"])).json()["items"]
    assert [(x["id"], x["status"]) for x in mine] == [(lid, "sold")]


# U3: one account cannot fill the storage with listings and copies of their photos
async def test_new_listings_and_copies_are_limited_per_account(client, totp_clock, settings, world):
    seller, lid = world["seller"], world["id"]
    settings(rate_limit_enabled=True)
    body = {"kind": "book", "title": "Lecture notes", "condition": "good", "price": "50", "quantity": 1}
    codes = [(await client.post("/listings", headers=seller["headers"], json=body)).status_code for _ in range(29)]
    assert set(codes) == {201}
    assert (await act(client, seller, lid, "duplicate")).status_code == 201  # the 30th
    assert (await client.post("/listings", headers=seller["headers"], json=body)).status_code == 429
    assert (await act(client, seller, lid, "duplicate")).status_code == 429


# U4: a made-up category, university or district is refused, not a server error (PostgreSQL) or a dangling id (SQLite)
async def test_listings_refuse_unknown_reference_ids(client, world):
    seller, lid = world["seller"], world["id"]
    body = {"kind": "book", "title": "Lecture notes", "condition": "good", "price": "50", "quantity": 1}
    for field, code in (("category_id", "unknown_category"), ("institution_id", "unknown_institution"), ("area_id", "unknown_area")):
        r = await client.post("/listings", headers=seller["headers"], json={**body, field: NOWHERE})
        assert r.status_code == 400 and r.json()["detail"]["code"] == code, (field, r.text)
        r = await client.patch(f"/listings/{lid}", headers=seller["headers"], json={field: NOWHERE})
        assert r.status_code == 400 and r.json()["detail"]["code"] == code, (field, r.text)
        assert (await client.patch(f"/listings/{lid}", headers=seller["headers"], json={field: None})).status_code == 200


# U5: an account without a profile (admins) gets a refusal, not a crash
async def test_an_admin_has_no_profile_photo(client, world):
    admin = world["admin"]
    r = await client.put("/me/avatar", headers=admin["headers"], files={"file": ("a.png", h.png(), "image/png")})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "account_type_forbidden", r.text
    assert (await client.delete("/me/avatar", headers=admin["headers"])).status_code == 403


# U6: someone else's hidden listing answers exactly like one that does not exist
async def test_a_hidden_listing_of_someone_else_looks_like_no_listing(client, world):
    seller, buyer, lid = world["seller"], world["buyer"], world["id"]
    assert (await act(client, seller, lid, "pause")).status_code == 200
    for path in (f"/listings/{lid}/resume", f"/listings/{NOWHERE}/resume"):
        r = await client.post(path, headers=buyer["headers"])
        assert (r.status_code, r.json()["detail"]["code"]) == (404, "listing_not_found"), path
    r = await client.post(f"/listings/{lid}/images", headers=buyer["headers"], files={"file": ("p.png", h.png(), "image/png")})
    assert r.status_code == 404
    r = await client.post("/listings/bulk", headers=buyer["headers"], json={"ids": [lid], "action": "delete"})
    assert r.json()["results"][0]["code"] == "listing_not_found"


# U7: the refresh cookie is used only by this site's own pages
async def test_cookie_endpoints_refuse_requests_from_other_sites(client, totp_clock):
    user = await h.register(client, totp_clock)
    evil = {"Origin": "https://campushaat-login.example"}
    for path in ("/auth/refresh", "/auth/logout"):
        r = await client.post(path, headers=evil)
        assert (r.status_code, r.json()["detail"]["code"]) == (403, "cross_site_request"), path
    assert (await client.get("/me", headers=user["headers"])).status_code == 200  # the logout above did nothing
    assert (await client.post("/auth/refresh", headers={"Origin": "http://localhost:5173"})).status_code == 200
    assert (await client.post("/auth/refresh")).status_code == 200  # no Origin: not a browser form
    # the dev server's proxy, opened as 127.0.0.1 or from a phone on the LAN: the browser itself says same-origin
    lan = {"Origin": "http://192.168.0.5:5173", "Sec-Fetch-Site": "same-origin"}
    assert (await client.post("/auth/refresh", headers=lan)).status_code == 200
    r = await client.post("/auth/logout", headers={**evil, "Sec-Fetch-Site": "same-site"})  # a sibling subdomain
    assert r.status_code == 403
