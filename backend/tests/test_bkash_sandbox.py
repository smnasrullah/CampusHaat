"""Against the REAL bKash sandbox. Run on purpose only:

    BKASH_SANDBOX_USERNAME=... BKASH_SANDBOX_PASSWORD=... BKASH_SANDBOX_APP_KEY=... BKASH_SANDBOX_APP_SECRET=... \
        pytest -m sandbox -q

Skipped without credentials (CI). Uses the provider directly, not the app's database: grant token, create a
checkout, query it (still Initiated: authorizing needs a person on bKash's page), and check our error mapping.
The full browser run (pay with a sandbox wallet, land back on the order) is in docs/06 "bKash sandbox checklist".
Prints nothing: tokens and the checkout URL stay in memory.
"""
import os
import uuid
from decimal import Decimal

import pytest

from app.core.config import get_settings
from app.services.payment_providers.base import ProviderError
from app.services.payment_providers.bkash import BkashProvider

ENV = {k: os.environ.get(f"BKASH_SANDBOX_{k.upper()}", "") for k in ("username", "password", "app_key", "app_secret")}

pytestmark = [
    pytest.mark.sandbox,
    pytest.mark.skipif(not all(ENV.values()), reason="BKASH_SANDBOX_* credentials not set"),
]


@pytest.fixture
def sandbox(settings):
    settings(bkash_base_url="https://tokenized.sandbox.bka.sh/v2/tokenized-checkout", **{f"bkash_{k}": v for k, v in ENV.items()})
    assert "sandbox" in get_settings().bkash_base_url
    return BkashProvider()


async def test_create_and_query_checkout(sandbox):
    invoice = str(uuid.uuid4())
    co = await sandbox.create_payment(invoice=invoice, amount=Decimal("10.00"), payer_reference="CH-SANDBOX",
                                      callback_url="https://example.invalid/app/orders/x/pay/bkash")
    assert co.redirect_url and co.redirect_url.startswith("https://") and co.gateway_ref
    q = await sandbox.query(co.gateway_ref)
    assert q.state == "pending" and q.invoice == invoice and q.amount == Decimal("10.00") and q.currency == "BDT"


async def test_execute_unauthorized_checkout_is_refused(sandbox):
    co = await sandbox.create_payment(invoice=str(uuid.uuid4()), amount=Decimal("10.00"), payer_reference="CH-SANDBOX",
                                      callback_url="https://example.invalid/app/orders/x/pay/bkash")
    with pytest.raises(ProviderError) as e:
        await sandbox.execute(co.gateway_ref)
    assert e.value.code == "gateway_refused" and not e.value.transient


async def test_unknown_payment_id_is_refused(sandbox):
    with pytest.raises(ProviderError) as e:
        await sandbox.query("TR0011DOESNOTEXIST")
    assert e.value.code == "gateway_refused"
