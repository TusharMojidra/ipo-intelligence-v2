import time
from types import SimpleNamespace
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import HTTPException

import backend.security as sec_mod
from backend.security import _decode_clerk_frontend_api, get_real_client_ip, verify_clerk_token


@pytest.fixture
def clerk_keys(monkeypatch):
    priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pub = priv.public_key()
    issuer = "https://measured-magpie-58.clerk.accounts.dev"
    monkeypatch.setenv("CLERK_ISSUER", issuer)
    monkeypatch.delenv("CLERK_AUTHORIZED_PARTIES", raising=False)
    monkeypatch.setattr(
        sec_mod,
        "_get_clerk_jwk_client",
        lambda _url: SimpleNamespace(get_signing_key_from_jwt=lambda _tok: SimpleNamespace(key=pub)),
    )
    return priv, issuer


def test_decode_clerk_frontend_api():
    pk = "pk_test_bWVhc3VyZWQtbWFncGllLTU4LmNsZXJrLmFjY291bnRzLmRldiQ"
    assert _decode_clerk_frontend_api(pk) == "https://measured-magpie-58.clerk.accounts.dev"
    assert _decode_clerk_frontend_api("invalid_key") is None


def test_clerk_jwt_valid_and_azp(clerk_keys, monkeypatch):
    priv, issuer = clerk_keys
    tok = jwt.encode(
        {"sub": "user_123", "iss": issuer, "azp": "https://ipo-intelligence-terminal.onrender.com", "exp": int(time.time()) + 300},
        priv,
        algorithm="RS256",
    )
    claims = verify_clerk_token(tok)
    assert claims["sub"] == "user_123"

    monkeypatch.setenv("CLERK_AUTHORIZED_PARTIES", "https://ipo-intelligence-terminal.onrender.com")
    assert verify_clerk_token(tok)["sub"] == "user_123"

    bad_azp = jwt.encode(
        {"sub": "user_123", "iss": issuer, "azp": "https://evil.com", "exp": int(time.time()) + 300},
        priv,
        algorithm="RS256",
    )
    with pytest.raises(HTTPException) as exc:
        verify_clerk_token(bad_azp)
    assert exc.value.status_code == 401


def test_clerk_jwt_expired_wrong_issuer_and_tampered(clerk_keys):
    priv, issuer = clerk_keys
    other_priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    expired = jwt.encode({"sub": "user_1", "iss": issuer, "exp": int(time.time()) - 300}, priv, algorithm="RS256")
    wrong_iss = jwt.encode({"sub": "user_1", "iss": "https://evil.example.com", "exp": int(time.time()) + 300}, priv, algorithm="RS256")
    forged = jwt.encode({"sub": "user_1", "iss": issuer, "exp": int(time.time()) + 300}, other_priv, algorithm="RS256")

    for bad_tok in (expired, wrong_iss, forged, "not-a-jwt"):
        with pytest.raises(HTTPException) as exc:
            verify_clerk_token(bad_tok)
        assert exc.value.status_code == 401


def test_get_real_client_ip_anti_spoofing(monkeypatch):
    monkeypatch.setenv("FORWARDED_ALLOW_IPS", "127.0.0.1")
    direct_req = SimpleNamespace(
        client=SimpleNamespace(host="198.51.100.77"),
        headers={"x-forwarded-for": "1.2.3.4"},
    )
    assert get_real_client_ip(direct_req) == "198.51.100.77"

    proxied_req = SimpleNamespace(
        client=SimpleNamespace(host="127.0.0.1"),
        headers={"x-forwarded-for": "9.9.9.9, 203.0.113.5, 10.0.0.5"},
    )
    assert get_real_client_ip(proxied_req) == "203.0.113.5"
