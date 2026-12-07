"""Message encryption at rest (core/msgcrypto.py): AES-256-GCM with a per-conversation data key wrapped by
MESSAGE_MASTER_KEYS. Pure unit tests, no database."""
import uuid

import pytest
from cryptography.fernet import Fernet

from app.core import msgcrypto
from app.core.config import Settings, get_settings


@pytest.fixture
def ids():
    return uuid.uuid4(), uuid.uuid4(), uuid.uuid4()  # conversation, message, sender


def test_round_trip(ids):
    dek = msgcrypto.new_dek()
    aad = msgcrypto.message_aad(*ids)
    nonce, ct = msgcrypto.encrypt(dek, "হ্যালো, hello".encode(), aad)
    assert len(dek) == 32 and len(nonce) == 12
    assert b"hello" not in ct
    assert msgcrypto.decrypt(dek, nonce, ct, aad) == "হ্যালো, hello".encode()


def test_fresh_nonce_every_time(ids):
    dek, aad = msgcrypto.new_dek(), msgcrypto.message_aad(*ids)
    nonces = {msgcrypto.encrypt(dek, b"same", aad)[0] for _ in range(200)}
    assert len(nonces) == 200


@pytest.mark.parametrize("part", ["ct", "nonce", "tag"])
def test_tampering_fails(ids, part):
    dek, aad = msgcrypto.new_dek(), msgcrypto.message_aad(*ids)
    nonce, ct = msgcrypto.encrypt(dek, b"pay 500 to 017...", aad)
    if part == "ct":
        ct = bytes([ct[0] ^ 1]) + ct[1:]
    elif part == "nonce":
        nonce = bytes([nonce[0] ^ 1]) + nonce[1:]
    else:  # the GCM tag is the last 16 bytes
        ct = ct[:-1] + bytes([ct[-1] ^ 1])
    with pytest.raises(msgcrypto.DecryptError):
        msgcrypto.decrypt(dek, nonce, ct, aad)


def test_ciphertext_cannot_move_to_another_chat_message_or_sender(ids):
    conv, msg, sender = ids
    dek = msgcrypto.new_dek()
    nonce, ct = msgcrypto.encrypt(dek, b"secret", msgcrypto.message_aad(conv, msg, sender))
    for other in (
        msgcrypto.message_aad(uuid.uuid4(), msg, sender),
        msgcrypto.message_aad(conv, uuid.uuid4(), sender),
        msgcrypto.message_aad(conv, msg, uuid.uuid4()),
        msgcrypto.message_aad(conv, msg, None),
        msgcrypto.attachment_aad(conv, msg, sender, 0, "full"),
    ):
        with pytest.raises(msgcrypto.DecryptError):
            msgcrypto.decrypt(dek, nonce, ct, other)


def test_wrong_key_fails(ids):
    aad = msgcrypto.message_aad(*ids)
    nonce, ct = msgcrypto.encrypt(msgcrypto.new_dek(), b"x", aad)
    with pytest.raises(msgcrypto.DecryptError):
        msgcrypto.decrypt(msgcrypto.new_dek(), nonce, ct, aad)


def test_attachment_aad_separates_index_and_variant(ids):
    dek = msgcrypto.new_dek()
    blob = msgcrypto.seal(dek, b"\x00webp", msgcrypto.attachment_aad(*ids, 0, "full"))
    assert msgcrypto.open_sealed(dek, blob, msgcrypto.attachment_aad(*ids, 0, "full")) == b"\x00webp"
    for index, variant in ((1, "full"), (0, "thumb")):
        with pytest.raises(msgcrypto.DecryptError):
            msgcrypto.open_sealed(dek, blob, msgcrypto.attachment_aad(*ids, index, variant))


def test_wrap_unwrap_and_key_id(monkeypatch):
    k1 = Fernet.generate_key().decode()
    monkeypatch.setattr(get_settings(), "message_master_keys", k1)
    w = msgcrypto.wrapper()
    dek = msgcrypto.new_dek()
    token = w.wrap(dek)
    assert dek.hex() not in token
    assert w.unwrap(token) == dek
    assert w.kek_id == msgcrypto.kek_fingerprint(k1)
    assert len(w.kek_id) == 16 and k1 not in w.kek_id


def test_rotation_rewraps_and_keeps_old_messages_readable(monkeypatch, ids):
    """New master key first, old one still listed -> rewrap -> old key removed -> everything still decrypts."""
    s = get_settings()
    old, new = Fernet.generate_key().decode(), Fernet.generate_key().decode()
    monkeypatch.setattr(s, "message_master_keys", old)
    dek = msgcrypto.new_dek()
    wrapped = msgcrypto.wrapper().wrap(dek)
    aad = msgcrypto.message_aad(*ids)
    nonce, ct = msgcrypto.encrypt(dek, b"before rotation", aad)

    monkeypatch.setattr(s, "message_master_keys", f"{new},{old}")
    w = msgcrypto.wrapper()
    assert w.unwrap(wrapped) == dek  # still readable during rotation
    rewrapped = w.rewrap(wrapped)
    assert w.kek_id == msgcrypto.kek_fingerprint(new)

    monkeypatch.setattr(s, "message_master_keys", new)  # the old key is retired
    with pytest.raises(msgcrypto.DecryptError):
        msgcrypto.wrapper().unwrap(wrapped)
    assert msgcrypto.decrypt(msgcrypto.wrapper().unwrap(rewrapped), nonce, ct, aad) == b"before rotation"


def test_dev_default_key_outside_production(monkeypatch):
    monkeypatch.setattr(get_settings(), "message_master_keys", "")
    assert msgcrypto.wrapper().unwrap(msgcrypto.wrapper().wrap(b"k" * 32)) == b"k" * 32


def _prod(**kw) -> Settings:
    return Settings(_env_file=None, env="production", **kw)


def test_production_refuses_missing_invalid_or_shared_message_keys():
    assert any("MESSAGE_MASTER_KEYS" in p for p in _prod(message_master_keys="").production_problems())
    assert any("MESSAGE_MASTER_KEYS" in p for p in _prod(message_master_keys="not-a-key").production_problems())
    shared = Fernet.generate_key().decode()
    assert any("MESSAGE_MASTER_KEYS" in p for p in _prod(message_master_keys=shared, encryption_key=shared).production_problems())
    ok = _prod(message_master_keys=f"{Fernet.generate_key().decode()},{Fernet.generate_key().decode()}", encryption_key=Fernet.generate_key().decode())
    assert not any("MESSAGE_MASTER_KEYS" in p for p in ok.production_problems())


def test_invalid_message_keys_are_a_startup_problem_everywhere():
    assert any("MESSAGE_MASTER_KEYS" in p for p in Settings(_env_file=None, message_master_keys="abc").secret_problems())
