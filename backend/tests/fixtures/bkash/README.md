Response bodies in the shape of the samples on developer.bka.sh (grant-token, create-payment-3, execute-payment-4,
query-payment, refund, refund-status, error-codes), read 2026-11-27. `tests/fake_bkash.py` fills in the per-call
fields (paymentId, amount, invoice, trxId). Replace them with real sandbox recordings once sandbox credentials exist
(`pytest -m sandbox` prints nothing sensitive; record by hand and strip tokens and wallet numbers before committing).
