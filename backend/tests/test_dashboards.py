"""Console dashboards (Phase 19-4): read-only summaries per account type. Every number is the caller's own (admin: the
platform's, aggregated), money is a Decimal string, nothing personal is returned, an empty platform answers zeros."""
import json
import uuid
from datetime import timedelta

from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import AuditLog, Order
from app.models.base import utcnow
from app.models.enums import OrderStatus
from tests import helpers as h
from tests.test_order_flow import place, world

URLS = {"user": "/dashboard/user", "shop": "/dashboard/shop", "delivery": "/dashboard/delivery", "admin": "/admin/dashboard"}


async def people(client, clock):
    admin = await h.make_admin(client, clock)
    return {
        "admin": admin,
        "user": await h.register(client, clock),
        "shop": await h.make_shop(client, clock, admin),
        "delivery": await h.make_courier(client, clock, admin, 1, ["Dhaka"]),
    }


# ----------------------------------------------------------------- who may
async def test_anonymous_callers_get_401(client):
    for url in URLS.values():
        assert (await client.get(url)).status_code == 401, url


async def test_each_dashboard_belongs_to_one_account_type(client, totp_clock):
    who = await people(client, totp_clock)
    for owner, url in URLS.items():
        for kind, account in who.items():
            r = await client.get(url, headers=account["headers"])
            if kind == owner:
                assert r.status_code == 200, (url, kind, r.text)
            else:
                assert r.status_code == 403, (url, kind, r.status_code)
                assert r.json()["detail"]["code"] == "account_type_forbidden"


# ------------------------------------------------------------------- empty
async def test_a_new_platform_answers_zeros_and_empty_series(client, totp_clock):
    who = await people(client, totp_clock)
    user = (await client.get(URLS["user"], headers=who["user"]["headers"])).json()
    assert user["counts"] == {"active_orders": 0, "listings_active": 0, "posts_open": 0, "contracts_active": 0, "to_accept": 0, "to_pay": 0, "to_choose_courier": 0, "proposals_waiting": 0, "listings_attention": 0}
    assert user["active_orders"] == [] and user["recent"] == [] and user["selling"] == [] and user["jobs"] == []
    assert len(user["money_by_month"]) == 6 and all(m["bought"] == "0.00" and m["sold"] == "0.00" for m in user["money_by_month"])

    shop = (await client.get(URLS["shop"], headers=who["shop"]["headers"])).json()
    assert shop["orders_by_status"] == {} and shop["low_stock"] == [] and shop["top_listings"] == []
    assert len(shop["sales_by_day"]) == 30 and all(d["value"] == "0.00" for d in shop["sales_by_day"])

    courier = (await client.get(URLS["delivery"], headers=who["delivery"]["headers"])).json()
    assert courier["active_job"] is None and courier["earned"] == "0.00" and courier["paid"] == "0.00" and courier["pending"] == "0.00"
    assert len(courier["earnings_by_week"]) == 8

    admin = (await client.get(URLS["admin"], headers=who["admin"]["headers"])).json()
    assert admin["kyc_queue"] == {"count": 0, "oldest_hours": None, "median_hours": None}
    assert admin["orders_by_status"] == {} and admin["gmv_total"] == "0.00" and admin["fees"] == {"collected": "0.00", "paid_to_couriers": "0.00"}
    assert len(admin["signups_by_day"]) == 30 and admin["reports_open"] == 0 and admin["support_open"] == 0


# ----------------------------------------------------------- user numbers
async def test_the_user_summary_counts_only_their_own_orders(client, totp_clock):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    stranger = await h.register(client, totp_clock)
    oid = (await place(client, buyer, listing, dhaka)).json()["id"]

    mine_buying = (await client.get(URLS["user"], headers=buyer["headers"])).json()
    assert mine_buying["counts"]["active_orders"] == 1 and mine_buying["counts"]["to_accept"] == 0
    assert [o["id"] for o in mine_buying["active_orders"]] == [oid]
    assert mine_buying["active_orders"][0]["as"] == "buyer" and mine_buying["active_orders"][0]["status"] == "placed"

    mine_selling = (await client.get(URLS["user"], headers=seller["headers"])).json()
    assert mine_selling["counts"]["to_accept"] == 1 and mine_selling["counts"]["listings_active"] == 1
    assert mine_selling["active_orders"][0]["as"] == "seller"
    assert mine_selling["recent"][0]["order_id"] == oid

    other = (await client.get(URLS["user"], headers=stranger["headers"])).json()
    assert other["counts"]["active_orders"] == 0 and other["active_orders"] == [] and other["recent"] == []


async def test_completed_orders_fill_the_months_for_both_sides(client, totp_clock):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    oid = (await place(client, buyer, listing, dhaka, qty=2)).json()["id"]
    async with SessionLocal() as db:
        o = (await db.execute(select(Order).where(Order.id == uuid.UUID(oid)))).scalar_one()
        o.status, o.completed_at = OrderStatus.COMPLETED, utcnow()
        await db.commit()
    bought = (await client.get(URLS["user"], headers=buyer["headers"])).json()["money_by_month"][-1]
    sold = (await client.get(URLS["user"], headers=seller["headers"])).json()["money_by_month"][-1]
    assert bought["bought"] == "900.00" and bought["sold"] == "0.00"
    assert sold["sold"] == "900.00" and sold["bought"] == "0.00"
    # a finished order is no longer "active"
    assert (await client.get(URLS["user"], headers=buyer["headers"])).json()["counts"]["active_orders"] == 0
    # the platform sees it in GMV
    adm = (await client.get(URLS["admin"], headers=admin["headers"])).json()
    assert adm["gmv_total"] == "900.00" and adm["gmv_by_day"][-1]["value"] == "900.00" and adm["orders_by_status"] == {"completed": 1}


# ---------------------------------------------------------- shop numbers
async def test_shop_low_stock_and_queue_are_the_shops_own(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    inst = await h.first_institution_id()
    shop, other_shop = await h.make_shop(client, totp_clock, admin), await h.make_shop(client, totp_clock, admin)
    mine = await h.make_listing(client, shop, inst)  # quantity 2: low
    await h.make_listing(client, other_shop, inst)
    buyer = await h.register(client, totp_clock)
    r = await client.post("/orders", headers=buyer["headers"], json={"items": [{"listing_id": mine["id"], "quantity": 1}], "fulfillment": "pickup", "item_payment_method": "cash_at_pickup"})
    assert r.status_code == 201, r.text

    data = (await client.get(URLS["shop"], headers=shop["headers"])).json()
    assert data["orders_by_status"] == {"placed": 1}
    assert [(x["id"], x["quantity"]) for x in data["low_stock"]] == [(mine["id"], 1)]  # one is now reserved
    assert data["low_stock_limit"] == 3
    assert (await client.get(URLS["shop"], headers=other_shop["headers"])).json()["orders_by_status"] == {}


# ------------------------------------------------------- delivery numbers
async def test_courier_summary_shows_profile_rules_and_the_active_job(client, totp_clock):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    before = (await client.get(URLS["delivery"], headers=courier["headers"])).json()
    assert before["available"] is False and before["rules_current"] == 0 and before["rules_acknowledged"] is True  # nothing published yet
    assert before["steps"] == {"identity": "approved", "approval": "approved"}
    rules = {"title_en": "Delivery rules", "title_bn": "ডেলিভারি নিয়ম", "body_en": "Be on time.", "body_bn": "সময়মতো পৌঁছান।"}
    assert (await client.post("/admin/delivery-rules", headers=admin["headers"], json=rules)).status_code == 201
    after = (await client.get(URLS["delivery"], headers=courier["headers"])).json()
    assert after["rules_current"] == 1 and after["rules_acknowledged"] is False
    other = await h.make_courier(client, totp_clock, admin, 2, ["Dhaka"])
    assert (await client.get(URLS["delivery"], headers=other["headers"])).json()["active_job"] is None


# --------------------------------------------------------------- admin
async def test_admin_kyc_queue_age_and_signups(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    c = await h.register(client, totp_clock, account_type="delivery")
    assert (await h.submit_kyc(client, c, "1999999999991")).status_code == 201
    data = (await client.get(URLS["admin"], headers=admin["headers"])).json()
    assert data["kyc_queue"]["count"] == 1 and data["kyc_queue"]["oldest_hours"] >= 0 and data["kyc_queue"]["median_hours"] >= 0
    today = data["signups_by_day"][-1]
    assert today["delivery"] == 1 and today["user"] == 0 and "date" in today


# ------------------------------------------------- no personal data, ever
async def test_no_summary_carries_contact_details_or_nid(client, totp_clock):
    admin, inst, dhaka, seller, buyer, courier, listing = await world(client, totp_clock)
    await place(client, buyer, listing, dhaka)
    shop = await h.make_shop(client, totp_clock, admin)
    for url, who in ((URLS["user"], buyer), (URLS["shop"], shop), (URLS["delivery"], courier), (URLS["admin"], admin)):
        text = json.dumps((await client.get(url, headers=who["headers"])).json()).lower()
        for secret in (buyer["email"], buyer["phone"], seller["email"], courier["phone"], "nid", "totp", "password", "front_key", "dob"):
            assert secret.lower() not in text, (url, secret)


async def test_a_summary_costs_a_bounded_number_of_queries(client, totp_clock, count_queries):
    who = await people(client, totp_clock)
    for kind, url in URLS.items():
        with count_queries() as q:
            assert (await client.get(url, headers=who[kind]["headers"])).status_code == 200
        assert len(q) <= 40, (kind, len(q))


# ----------------------------------------------------------- audit filters
async def test_audit_logs_filter_by_actor_target_type_and_dates_and_page(client, totp_clock):
    admin = await h.make_admin(client, totp_clock)
    async with SessionLocal() as db:
        now = utcnow()
        for i in range(5):
            db.add(AuditLog(actor_id=uuid.UUID(admin["id"]) if i < 3 else None, action=f"t.x{i}", target_type="user" if i % 2 == 0 else "order", target_id=str(i), created_at=now - timedelta(days=i * 10)))
        await db.commit()
    get = lambda **p: client.get("/admin/audit-logs", headers=admin["headers"], params=p)  # noqa: E731
    rows = lambda r: [x["action"] for x in r.json() if x["action"].startswith("t.x")]  # noqa: E731

    assert rows(await get(target_type="order")) == ["t.x1", "t.x3"]
    assert rows(await get(actor_id=admin["id"])) == ["t.x0", "t.x1", "t.x2"]
    assert rows(await get(since=(utcnow() - timedelta(days=25)).isoformat())) == ["t.x0", "t.x1", "t.x2"]
    assert rows(await get(until=(utcnow() - timedelta(days=15)).isoformat())) == ["t.x2", "t.x3", "t.x4"]
    page2 = await get(limit=2, offset=2)
    assert len(page2.json()) == 2 and page2.json() != (await get(limit=2)).json()
    assert (await get(since="not-a-date")).status_code == 422
    assert (await client.get("/admin/audit-logs", headers=(await h.register(client, totp_clock))["headers"])).status_code == 403
