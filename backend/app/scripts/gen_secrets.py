"""Print fresh secrets for .env:   python -m app.scripts.gen_secrets"""
import base64
import secrets

from cryptography.fernet import Fernet
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec


def b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def vapid_keys() -> tuple[str, str]:
    """(public, private) for Web Push: P-256, base64url, as browsers and pywebpush expect them."""
    key = ec.generate_private_key(ec.SECP256R1())
    public = key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
    return b64(public), b64(key.private_numbers().private_value.to_bytes(32, "big"))


print(f"SECRET_KEY={secrets.token_urlsafe(48)}")
print(f"HMAC_KEY={secrets.token_urlsafe(48)}")
print(f"ENCRYPTION_KEY={Fernet.generate_key().decode()}")
print(f"MESSAGE_MASTER_KEYS={Fernet.generate_key().decode()}")
print(f"EDGE_SECRET={secrets.token_urlsafe(32)}  # hosted behind Vercel: the same value as ORIGIN_SECRET there")
public, private = vapid_keys()
print(f"VAPID_PUBLIC_KEY={public}")
print(f"VAPID_PRIVATE_KEY={private}")
print("# KEEP ENCRYPTION_KEY, MESSAGE_MASTER_KEYS and HMAC_KEY safe & backed up (apart from the database backups):")
print("# losing them makes encrypted PII, chat messages and lookups unrecoverable.")
