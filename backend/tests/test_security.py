import pyotp

from app.core import security as sec


def test_gmail_aliases_collapse_to_one_identity():
    assert sec.normalize_email("A.b+shop@Gmail.com") == "ab@gmail.com"
    assert sec.normalize_email("ab@googlemail.com") == "ab@gmail.com"
    assert sec.normalize_email("First.Last@university.edu.bd") == "first.last@university.edu.bd"  # dots matter elsewhere


def test_bd_phone_normalisation():
    for raw in ("01712345678", "+8801712345678", "8801712345678", "017-1234 5678"):
        assert sec.normalize_bd_phone(raw) == "+8801712345678"
    assert sec.normalize_bd_phone("01212345678") is None  # 012 is not a mobile prefix
    assert sec.normalize_bd_phone("12345") is None


def test_password_policy():
    assert sec.validate_password_strength("Str0ngPassw0rd!") == []
    assert sec.validate_password_strength("short1A")
    assert sec.validate_password_strength("alllowercase123")


def test_hash_and_encrypt_roundtrip():
    h = sec.hash_password("Str0ngPassw0rd!")
    assert h.startswith("$argon2id$") and sec.verify_password("Str0ngPassw0rd!", h)
    assert not sec.verify_password("wrong", h)
    token = sec.encrypt_str("01712345678")
    assert token != "01712345678" and sec.decrypt_str(token) == "01712345678"
    assert sec.blind_index("a") == sec.blind_index("a") != sec.blind_index("b")


def test_totp_replay_is_rejected(totp_clock):
    secret = sec.new_totp_secret()
    code = pyotp.TOTP(secret).at(totp_clock["t"])
    step = sec.verify_totp(secret, code)
    assert step is not None
    assert sec.verify_totp(secret, code, last_used_step=step) is None  # same code cannot be used twice
    assert sec.verify_totp(secret, "000000") is None
    assert sec.verify_totp(secret, "abc123") is None


def test_nid_validation():
    assert sec.normalize_nid("1990 1234 5678 9") == "1990123456789"
    assert sec.normalize_nid("123") is None
