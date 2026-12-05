"""ENCRYPTION_KEY rotation with MultiFernet: re-encrypt everything, then the old key can go."""
from cryptography.fernet import Fernet
from sqlalchemy import select

from app.core.db import SessionLocal
from app.core.security import _DEV_KEY, decrypt_str, encrypt_str
from app.models import KycSubmission, User
from app.scripts import rotate_encryption_key as rot
from tests import helpers as h


async def test_rotation_reencrypts_every_column_and_is_idempotent(client, totp_clock, settings):
    admin = await h.make_admin(client, totp_clock)
    u = await h.register(client, totp_clock, account_type="delivery")
    await h.verify_user(client, totp_clock, admin, u, nid="1990123456789")  # NID + DOB encrypted too
    new = Fernet.generate_key().decode()
    settings(encryption_keys=f"{new},{_DEV_KEY}")

    dry = await rot.run(dry_run=True)
    assert dry["columns"]["users.email_enc"]["would_re_encrypt"] == 2
    async with SessionLocal() as db:
        before = (await db.execute(select(User.email_enc))).scalars().all()
    report = await rot.run(batch=1)  # tiny batches exercise the keyset pagination
    assert report["unreadable_after"] == 0
    assert report["columns"]["kyc_submissions.nid_enc"]["re_encrypted"] == 1
    async with SessionLocal() as db:
        after = (await db.execute(select(User.email_enc))).scalars().all()
    assert set(before).isdisjoint(after)  # dry run changed nothing, the real run changed everything
    again = await rot.run()
    assert all(v["re_encrypted"] == 0 for v in again["columns"].values())

    # old key removed: everything still reads, new writes use the new key
    settings(encryption_keys=new)
    me = await client.get("/me", headers=u["headers"])
    assert me.status_code == 200 and me.json()["email"] == u["email"]
    async with SessionLocal() as db:
        k = (await db.execute(select(KycSubmission))).scalar_one()
        assert decrypt_str(k.nid_enc) == "1990123456789"
    Fernet(new.encode()).decrypt(encrypt_str("x").encode())


def test_every_encrypted_column_is_covered():
    names = {f"{t.name}.{c}" for t, c in rot.encrypted_columns()}
    for expected in ("users.email_enc", "users.phone_enc", "users.totp_secret_enc", "users.totp_pending_secret_enc", "kyc_submissions.nid_enc",
                     "kyc_submissions.dob_enc", "profiles.student_id_enc", "shops.trade_license_enc", "pending_registrations.email_enc", "pending_registrations.phone_enc"):
        assert expected in names, expected
