"""A stateful stand-in for the bKash Tokenized Checkout API, served through httpx.MockTransport.

Bodies come from tests/fixtures/bkash/responses.json (shapes of the developer.bka.sh samples); this module only
fills in per-call fields and keeps the state a real checkout has: Initiated -> (buyer authorizes) -> Completed by
Execute. It also checks what we send: credentials on token calls, the token + app key on every other call.
"""
from __future__ import annotations

import copy
import itertools
import json
from decimal import Decimal
from pathlib import Path

import httpx

FIX = json.loads((Path(__file__).parent / "fixtures" / "bkash" / "responses.json").read_text(encoding="utf-8"))
BASE = "/v2/tokenized-checkout"
CREDS = {"bkash_username": "sandbox-user", "bkash_password": "sandbox-pass", "bkash_app_key": "app-key-1", "bkash_app_secret": "app-secret-1"}
PAYER = "01712345678"
_ids = itertools.count(1)


class FakeBkash:
    def __init__(self) -> None:
        self.payments: dict[str, dict] = {}
        self.refunds: dict[str, list[dict]] = {}
        self.calls: list[str] = []
        self.tokens_issued = 0
        self.token = ""
        self.fail: dict[str, object] = {}  # path -> exception to raise / dict body to return, once
        self.lose_response: set[str] = set()  # path -> do the work, then time out (response lost on the way back)
        self.tamper: dict[str, dict] = {}  # path -> fields to overwrite in the next response

    # ------------------------------------------------------------- test controls
    @property
    def last(self) -> str:
        return list(self.payments)[-1]

    def authorize(self, pid: str) -> None:
        """The buyer entered wallet number, OTP and PIN on bKash's page."""
        self.payments[pid]["authorized"] = True

    def complete(self, pid: str) -> None:
        """Captured at bKash (as if our Execute went through but its response never reached us)."""
        p = self.payments[pid]
        p["authorized"], p["status"], p["trx"] = True, "Completed", p["trx"] or f"BKT{next(_ids):07d}"

    # ------------------------------------------------------------- transport
    def handler(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path.removeprefix(BASE)
        self.calls.append(path)
        if path in self.fail:
            f = self.fail.pop(path)
            if isinstance(f, Exception):
                raise f
            return httpx.Response(200, json=f)
        body = json.loads(request.content or b"{}")
        if path.startswith("/auth/"):
            assert request.headers["username"] == CREDS["bkash_username"] and request.headers["password"] == CREDS["bkash_password"]
            assert body["app_key"] == CREDS["bkash_app_key"] and body["app_secret"] == CREDS["bkash_app_secret"]
            self.tokens_issued += 1
            self.token = f"id-token-{self.tokens_issued}"
            return self._ok(path, FIX["grant_token"] | {"id_token": self.token, "refresh_token": f"refresh-{self.tokens_issued}"})
        assert request.headers["authorization"] == self.token, "stale or missing id_token"
        assert request.headers["x-app-key"] == CREDS["bkash_app_key"]
        resp = getattr(self, "_" + path.strip("/").replace("/", "_"))(body)
        if path in self.lose_response:
            self.lose_response.discard(path)
            raise httpx.ReadTimeout("response lost", request=request)
        return resp

    def _ok(self, path: str, data: dict) -> httpx.Response:
        return httpx.Response(200, json=data | self.tamper.pop(path, {}))

    def _err(self, key: str) -> httpx.Response:
        return httpx.Response(200, json=FIX[key])

    def _payment_create(self, b: dict) -> httpx.Response:
        assert b["currency"] == "BDT" and b["intent"] == "sale" and b["callbackURL"].startswith("http")
        pid = f"TR0011{next(_ids):010d}"
        self.payments[pid] = {"amount": b["amount"], "invoice": b["merchantInvoiceNumber"], "ref": b["payerReference"],
                              "status": "Initiated", "authorized": False, "trx": None}
        return self._ok("/payment/create", copy.deepcopy(FIX["create_payment"]) | {
            "paymentId": pid, "amount": b["amount"], "merchantInvoiceNumber": b["merchantInvoiceNumber"],
            "bkashURL": f"https://sandbox.payment.bkash.com/?paymentId={pid}", "callbackURL": b["callbackURL"],
        })

    def _payment_execute(self, b: dict) -> httpx.Response:
        p = self.payments.get(b["paymentId"])
        if p is None:
            return self._err("error_invalid_payment_id")
        if p["status"] == "Completed":
            return self._err("error_already_completed")
        if not p["authorized"]:
            return httpx.Response(200, json={"externalCode": "FAKE_NOT_AUTHORIZED", "errorMessageEn": "fake: buyer did not authorize"})
        self.complete(b["paymentId"])
        return self._ok("/payment/execute", copy.deepcopy(FIX["execute_payment"]) | {
            "paymentId": b["paymentId"], "trxId": p["trx"], "amount": p["amount"], "merchantInvoiceNumber": p["invoice"],
            "payerReference": p["ref"], "payerAccount": PAYER, "maxRefundableAmount": p["amount"],
        })

    def _query_payment(self, b: dict) -> httpx.Response:
        p = self.payments.get(b["paymentId"])
        if p is None:
            return self._err("error_invalid_payment_id")
        return self._ok("/query/payment", copy.deepcopy(FIX["query_payment"]) | {
            "paymentId": b["paymentId"], "trxId": p["trx"] or "", "transactionStatus": p["status"], "amount": p["amount"],
            "merchantInvoice": p["invoice"], "payerReference": p["ref"], "payerAccount": PAYER if p["trx"] else "",
            "verificationStatus": "Complete" if p["authorized"] else "Incomplete",
        })

    def _refund_payment_transaction(self, b: dict) -> httpx.Response:
        p = self.payments[b["paymentId"]]
        assert p["trx"] == b["trxId"] and p["status"] == "Completed"
        done = sum(Decimal(r["refundAmount"]) for r in self.refunds.get(b["paymentId"], []))
        assert done + Decimal(b["refundAmount"]) <= Decimal(p["amount"]), "refunded more than was paid"
        r = {"refundTrxId": f"RFD{next(_ids):07d}", "refundTransactionStatus": "Completed", "refundAmount": b["refundAmount"]}
        self.refunds.setdefault(b["paymentId"], []).append(r)
        return self._ok("/refund/payment/transaction", copy.deepcopy(FIX["refund"]) | r | {"originalTrxId": b["trxId"], "sku": b["sku"], "reason": b["reason"]})

    def _refund_payment_status(self, b: dict) -> httpx.Response:
        rows = self.refunds.get(b["paymentId"], [])
        if not rows:
            return httpx.Response(200, json={"externalCode": "FAKE_NO_REFUND", "errorMessageEn": "fake: no refund for this payment"})
        return self._ok("/refund/payment/status", copy.deepcopy(FIX["refund_status"]) | {"originalTrxId": b["trxId"], "refundTransactions": rows})
