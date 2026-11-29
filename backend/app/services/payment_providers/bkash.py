"""bKash Tokenized Checkout ("without agreement"), v2. Source: developer.bka.sh (read 2026-11-27):
  grant-token, refresh-token, create-payment-3, execute-payment-4, query-payment, refund (V2), refund-status.

  POST {base}/auth/grant-token       headers username, password      body app_key, app_secret
  POST {base}/auth/refresh-token     headers username, password      body app_key, app_secret, refresh_token
  POST {base}/payment/create         headers Authorization, X-App-Key  body payerReference, callbackURL, amount,
                                                                         currency=BDT, intent=sale, merchantInvoiceNumber
  POST {base}/payment/execute        body paymentId
  POST {base}/query/payment          body paymentId
  POST {base}/refund/payment/transaction  body paymentId, refundAmount, sku, reason, trxId
  POST {base}/refund/payment/status  body paymentId, trxId

Errors arrive as JSON with `externalCode` / `errorMessageEn` (token APIs: `statusCode` != "0000").
Token: valid 3600 s; refresh between minutes 50 and 55; grant/refresh at most twice per hour -> the token is
shared by all workers through the KV store (Redis in production), Fernet-encrypted, refreshed at 50 min.
Nothing here logs a body: only the provider's status/error code.
"""
from __future__ import annotations

import asyncio
import logging
from decimal import Decimal, InvalidOperation

import httpx

from app.core import kv
from app.core.config import get_settings
from app.core.security import decrypt_str, encrypt_str
from app.services.payment_providers.base import Checkout, GatewayResult, ProviderError, RefundResult

log = logging.getLogger("campushaat.payments.bkash")

# tests: httpx.MockTransport serving recorded responses. None = the real network.
TRANSPORT: httpx.AsyncBaseTransport | None = None

TOKEN_KEY, REFRESH_KEY, LOCK_KEY, CALLS_KEY = "bkash:id_token", "bkash:refresh_token", "bkash:token_lock", "bkash:token_calls"
COMPLETED = "Completed"
ALREADY_COMPLETED = "2062"  # execute: "The payment has already been completed"


def _money(v: Decimal) -> str:
    return f"{v.quantize(Decimal('0.01'))}"


def _dec(v) -> Decimal | None:
    if v in (None, ""):
        return None
    try:
        return Decimal(str(v))
    except InvalidOperation as e:
        raise ProviderError("gateway_bad_response") from e


def _result(data: dict, ref: str) -> GatewayResult:
    status = data.get("transactionStatus")
    return GatewayResult(
        gateway_ref=str(data.get("paymentId") or ref),
        state="completed" if status == COMPLETED else "pending",  # "failed" is decided by the caller from context
        provider_status=status,
        trx_id=data.get("trxId") or None,
        amount=_dec(data.get("amount")),
        currency=data.get("currency"),
        invoice=data.get("merchantInvoiceNumber") or data.get("merchantInvoice"),  # query names it merchantInvoice
        payer_account=data.get("payerAccount") or None,
        customer_authorized=data.get("verificationStatus") == "Complete",
    )


class BkashProvider:
    name = "bkash"

    def __init__(self) -> None:
        self.s = get_settings()

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(base_url=self.s.bkash_base_url.rstrip("/"), timeout=self.s.bkash_timeout_seconds, transport=TRANSPORT)

    async def _post(self, path: str, body: dict, headers: dict) -> dict:
        try:
            async with self._client() as c:
                r = await c.post(path, json=body, headers={"Content-Type": "application/json", "Accept": "application/json", **headers})
        except httpx.TimeoutException as e:
            log.warning("bkash %s timeout", path)
            raise ProviderError("gateway_timeout", transient=True) from e
        except httpx.HTTPError as e:
            log.warning("bkash %s unreachable: %s", path, type(e).__name__)
            raise ProviderError("gateway_unreachable", transient=True) from e
        if r.status_code == 401:
            await kv.get_kv().delete(TOKEN_KEY)  # token rejected: fetch a new one next time
        if r.status_code >= 500 or r.status_code == 401:
            log.warning("bkash %s http %s", path, r.status_code)
            raise ProviderError("gateway_unreachable", str(r.status_code), transient=True)
        try:
            data = r.json()
        except ValueError as e:
            raise ProviderError("gateway_bad_response", transient=True) from e
        if not isinstance(data, dict):
            raise ProviderError("gateway_bad_response", transient=True)
        code = data.get("externalCode") or data.get("errorCode")
        if code:
            log.info("bkash %s refused: code %s", path, code)
            raise ProviderError("gateway_refused", str(code), transient=str(code) == "503")
        status = data.get("statusCode")
        if status is not None and str(status) != "0000":
            log.info("bkash %s refused: status %s", path, status)
            raise ProviderError("gateway_refused", str(status))
        if r.status_code >= 400:
            raise ProviderError("gateway_refused", str(r.status_code))
        return data

    # ------------------------------------------------------------------ token
    async def _fetch_token(self) -> str:
        store = kv.get_kv()
        allowed, _ = await store.hit(CALLS_KEY, 2, 3600)  # bKash: grant + refresh at most twice per hour
        if not allowed:
            raise ProviderError("gateway_token_limit", transient=True)
        creds = {"username": self.s.bkash_username, "password": self.s.bkash_password}
        keys = {"app_key": self.s.bkash_app_key, "app_secret": self.s.bkash_app_secret}
        refresh = await store.get(REFRESH_KEY)
        if refresh:
            data = await self._post("/auth/refresh-token", keys | {"refresh_token": decrypt_str(refresh)}, creds)
        else:
            data = await self._post("/auth/grant-token", keys, creds)
        token = data.get("id_token")
        if not token:
            raise ProviderError("gateway_bad_response")
        ttl = int(data.get("expires_in") or 3600)
        await store.set(TOKEN_KEY, encrypt_str(token), max(60, ttl - 600))  # renew at ~50 min of 60
        if data.get("refresh_token"):
            await store.set(REFRESH_KEY, encrypt_str(data["refresh_token"]), 29 * 24 * 3600)  # valid 30 days
        return token

    async def _token(self) -> str:
        store = kv.get_kv()
        for _ in range(50):
            if cached := await store.get(TOKEN_KEY):
                return decrypt_str(cached)
            if await store.set_nx(LOCK_KEY, "1", 30):  # one worker talks to bKash, the others wait for its token
                try:
                    return await self._fetch_token()
                finally:
                    await store.delete(LOCK_KEY)
            await asyncio.sleep(0.1)
        raise ProviderError("gateway_busy", transient=True)

    async def _call(self, path: str, body: dict) -> dict:
        # developer.bka.sh samples send the bare id_token in Authorization (no "Bearer " prefix)
        return await self._post(path, body, {"Authorization": await self._token(), "X-App-Key": self.s.bkash_app_key})

    # --------------------------------------------------------------- payments
    async def create_payment(self, *, invoice: str, amount: Decimal, payer_reference: str, callback_url: str) -> Checkout:
        data = await self._call("/payment/create", {  # fields exactly as listed on create-payment-3
            "payerReference": payer_reference,
            "callbackURL": callback_url,
            "amount": _money(amount),
            "currency": "BDT",
            "intent": "sale",
            "merchantInvoiceNumber": invoice,
        })
        ref, url = data.get("paymentId") or data.get("paymentID"), data.get("bkashURL") or data.get("bKashURL")
        if not ref or not url or not str(url).startswith("https://"):
            raise ProviderError("gateway_bad_response")
        return Checkout(gateway_ref=str(ref), redirect_url=str(url))

    async def execute(self, gateway_ref: str) -> GatewayResult:
        try:
            return _result(await self._call("/payment/execute", {"paymentId": gateway_ref}), gateway_ref)
        except ProviderError as e:
            if e.provider_code == ALREADY_COMPLETED:
                return await self.query(gateway_ref)
            raise

    async def query(self, gateway_ref: str) -> GatewayResult:
        return _result(await self._call("/query/payment", {"paymentId": gateway_ref}), gateway_ref)

    async def refund(self, *, gateway_ref: str, trx_id: str, amount: Decimal, reason: str, sku: str) -> RefundResult:
        data = await self._call("/refund/payment/transaction", {
            "paymentId": gateway_ref, "trxId": trx_id, "refundAmount": _money(amount), "sku": sku[:255], "reason": reason[:255],
        })
        if not data.get("refundTrxId"):
            raise ProviderError("gateway_bad_response")
        return RefundResult(
            refund_trx_id=str(data["refundTrxId"]),
            state="completed" if data.get("refundTransactionStatus") == COMPLETED else "pending",
            amount=_dec(data.get("refundAmount")) or amount,
        )

    async def refund_status(self, *, gateway_ref: str, trx_id: str) -> list[RefundResult]:
        data = await self._call("/refund/payment/status", {"paymentId": gateway_ref, "trxId": trx_id})
        return [
            RefundResult(refund_trx_id=str(t["refundTrxId"]), state="completed" if t.get("refundTransactionStatus") == COMPLETED else "pending",
                         amount=_dec(t.get("refundAmount")) or Decimal("0"))
            for t in data.get("refundTransactions") or [] if t.get("refundTrxId")
        ]
