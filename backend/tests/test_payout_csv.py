"""Payout batch CSV (no payout-to-wallet API from bKash/Nagad: the admin bulk-sends, then records each TrxID)."""
import csv
import io
import uuid
from decimal import Decimal

from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import AuditLog
from app.models.enums import PayeeKind, PaymentMethod
from app.services import payouts
from tests import money_flow as m


async def test_due_csv_export(client, totp_clock, settings):
    settings(payout_minimum=Decimal("50"))
    w = await m.world(client, totp_clock)
    await m.completed(client, w, fee="80")
    await m.set_wallet(client, totp_clock, w["courier"], number="01911223344")

    r = await client.get("/admin/payouts/due.csv", headers=w["admin"]["headers"])
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    assert r.headers["cache-control"] == "no-store" and "attachment" in r.headers["content-disposition"]
    rows = list(csv.DictReader(io.StringIO(r.text)))
    courier = [x for x in rows if x["payee_kind"] == "courier"]
    assert courier == [{"payee_kind": "courier", "payee_id": w["courier"]["id"], "payee_name": courier[0]["payee_name"],
                        "method": "bkash", "receiver_number": "01911223344", "amount": "80.00"}]
    assert all(x["receiver_number"] for x in rows)  # payees without a wallet are left out
    async with SessionLocal() as db:
        assert (await db.execute(select(AuditLog).where(AuditLog.action == "admin.payouts_csv_exported"))).scalar_one()

    for u in (w["courier"], w["buyer"], w["seller"]):
        assert (await client.get("/admin/payouts/due.csv", headers=u["headers"])).status_code == 403


def test_csv_cells_cannot_run_as_formulas():
    rows = [{"payee_kind": PayeeKind.SELLER, "payee_id": uuid.uuid4(), "payee_name": '=HYPERLINK("http://x","click")',
             "method": PaymentMethod.NAGAD, "receiver_number": "+8801711111111", "balance": Decimal("120")},
            {"payee_kind": PayeeKind.COURIER, "payee_id": uuid.uuid4(), "payee_name": "@SUM(A1)", "method": None, "receiver_number": None,
             "balance": Decimal("300")}]
    out = list(csv.reader(io.StringIO(payouts.due_csv(rows))))
    assert out[0] == list(payouts.CSV_COLUMNS) and len(out) == 2
    assert out[1][2].startswith("'=") and out[1][4] == "01711111111" and out[1][5] == "120.00"
