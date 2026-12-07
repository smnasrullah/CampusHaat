"""Chat messages and chat attachments are encrypted at rest. No custom cryptography: AES-256-GCM and Fernet from the
`cryptography` package. Design and threat model: docs/06-SECURITY.md, "Chat encryption".

- Every conversation has its own random 256-bit data key (DEK), stored only *wrapped* (conversation_keys.wrapped_dek).
- The wrapping key is MESSAGE_MASTER_KEYS: Fernet keys, comma-separated, NEWEST FIRST. Wrapping uses the first one,
  unwrapping tries all (MultiFernet), so a new key can be put in front and `scripts/rotate_message_keys.py` re-wraps
  the DEKs without touching a single message. `kek_id` (a fingerprint, never the key) says which key wrapped a DEK.
- Every message body is AES-256-GCM with a fresh random 96-bit nonce. The associated data binds the ciphertext to its
  conversation, message and sender, so it cannot be copied into another chat or attributed to someone else.
- `KeyWrapper` is the seam for a KMS later (wrap / unwrap / rewrap / kek_id).

Never log plaintext, DEKs or master keys.
"""
from __future__ import annotations

import base64
import hashlib
import os
import uuid
from typing import Literal, Protocol

from cryptography.exceptions import InvalidTag
from cryptography.fernet import Fernet, InvalidToken, MultiFernet
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import get_settings

CIPHER = "aes256gcm-v1"  # messages.cipher; an E2EE scheme would get its own value
NONCE_BYTES = 12
_ZERO = b"\x00" * 16  # system messages have no sender
_DEV_KEY = base64.urlsafe_b64encode(hashlib.sha256(b"campushaat-dev-message-key").digest()).decode()


class DecryptError(Exception):
    """Wrong key, wrong associated data or changed bytes. Deliberately carries no detail."""


# ------------------------------------------------------------------ AES-GCM
def new_dek() -> bytes:
    return AESGCM.generate_key(bit_length=256)


def _uid(value: uuid.UUID | None) -> bytes:
    return value.bytes if value is not None else _ZERO


def message_aad(conversation_id: uuid.UUID, message_id: uuid.UUID, sender_id: uuid.UUID | None) -> bytes:
    return b"ch:msg:v1|" + conversation_id.bytes + message_id.bytes + _uid(sender_id)


def attachment_aad(conversation_id: uuid.UUID, message_id: uuid.UUID, sender_id: uuid.UUID | None, index: int, variant: Literal["full", "thumb"]) -> bytes:
    return b"ch:att:v1|" + conversation_id.bytes + message_id.bytes + _uid(sender_id) + index.to_bytes(2, "big") + variant.encode()


def encrypt(dek: bytes, plaintext: bytes, aad: bytes) -> tuple[bytes, bytes]:
    """(nonce, ciphertext with the 16-byte tag at the end)."""
    nonce = os.urandom(NONCE_BYTES)
    return nonce, AESGCM(dek).encrypt(nonce, plaintext, aad)


def decrypt(dek: bytes, nonce: bytes, ciphertext: bytes, aad: bytes) -> bytes:
    try:
        return AESGCM(dek).decrypt(nonce, ciphertext, aad)
    except (InvalidTag, ValueError) as e:
        raise DecryptError from e


def seal(dek: bytes, plaintext: bytes, aad: bytes) -> bytes:
    """nonce || ciphertext, for files."""
    nonce, ct = encrypt(dek, plaintext, aad)
    return nonce + ct


def open_sealed(dek: bytes, blob: bytes, aad: bytes) -> bytes:
    return decrypt(dek, blob[:NONCE_BYTES], blob[NONCE_BYTES:], aad)


# ----------------------------------------------------------------- wrapping
def master_keys() -> list[str]:
    s = get_settings()
    keys = [k.strip() for k in s.message_master_keys.split(",") if k.strip()]
    if not keys:
        if s.env == "production":  # pragma: no cover - production_problems stops the start before this
            raise RuntimeError("MESSAGE_MASTER_KEYS must be set in production")
        keys = [_DEV_KEY]  # deterministic, so local chats survive a restart
    return keys


def kek_fingerprint(key: str) -> str:
    """Identifies a master key without revealing it."""
    return hashlib.sha256(b"ch:kek-id|" + key.encode()).hexdigest()[:16]


class KeyWrapper(Protocol):
    kek_id: str

    def wrap(self, dek: bytes) -> str: ...
    def unwrap(self, token: str) -> bytes: ...
    def rewrap(self, token: str) -> str: ...


class FernetWrapper:
    def __init__(self, keys: list[str]) -> None:
        self.kek_id = kek_fingerprint(keys[0])
        self._f = MultiFernet([Fernet(k.encode()) for k in keys])

    def wrap(self, dek: bytes) -> str:
        return self._f.encrypt(dek).decode()

    def unwrap(self, token: str) -> bytes:
        try:
            return self._f.decrypt(token.encode())
        except InvalidToken as e:
            raise DecryptError from e

    def rewrap(self, token: str) -> str:
        try:
            return self._f.rotate(token.encode()).decode()
        except InvalidToken as e:
            raise DecryptError from e


def wrapper() -> KeyWrapper:
    return FernetWrapper(master_keys())
