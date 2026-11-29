"""Nagad Payment Gateway: NOT integrated yet.

Nagad does not publish its merchant API; the spec (endpoints, RSA request signing, callback format) is handed out
with merchant onboarding. We do not build against unofficial copies. Until the official document is in hand
(docs/09 open decision), PAYMENT_MODE_NAGAD must stay "manual" (startup refuses "api") and every call here refuses.
"""
from __future__ import annotations

from decimal import Decimal

from app.services.payment_providers.base import Checkout, GatewayResult, ProviderError, RefundResult


class NagadProvider:
    name = "nagad"

    async def create_payment(self, *, invoice: str, amount: Decimal, payer_reference: str, callback_url: str) -> Checkout:
        raise ProviderError("provider_not_available")

    async def execute(self, gateway_ref: str) -> GatewayResult:
        raise ProviderError("provider_not_available")

    async def query(self, gateway_ref: str) -> GatewayResult:
        raise ProviderError("provider_not_available")

    async def refund(self, *, gateway_ref: str, trx_id: str, amount: Decimal, reason: str, sku: str) -> RefundResult:
        raise ProviderError("provider_not_available")

    async def refund_status(self, *, gateway_ref: str, trx_id: str) -> list[RefundResult]:
        raise ProviderError("provider_not_available")
