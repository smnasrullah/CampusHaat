"""Manual provider: the Phase 4 flow. The buyer sends money to the platform's own wallet number and types the TrxID;
an admin checks the wallet statement and verifies (services/payments.py). There is no API to call, so every
API-shaped operation refuses with a stable code and the caller falls back to the admin-recorded path."""
from __future__ import annotations

from decimal import Decimal

from app.services.payment_providers.base import Checkout, GatewayResult, ProviderError, RefundResult


class ManualProvider:
    name = "manual"

    async def create_payment(self, *, invoice: str, amount: Decimal, payer_reference: str, callback_url: str) -> Checkout:
        raise ProviderError("gateway_disabled")

    async def execute(self, gateway_ref: str) -> GatewayResult:
        raise ProviderError("gateway_disabled")

    async def query(self, gateway_ref: str) -> GatewayResult:
        raise ProviderError("gateway_disabled")

    async def refund(self, *, gateway_ref: str, trx_id: str, amount: Decimal, reason: str, sku: str) -> RefundResult:
        raise ProviderError("refund_not_gateway")  # admin sends it by hand and records the TrxID

    async def refund_status(self, *, gateway_ref: str, trx_id: str) -> list[RefundResult]:
        raise ProviderError("refund_not_gateway")
