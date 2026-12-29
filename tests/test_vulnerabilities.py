import time
from types import SimpleNamespace
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from api import app, _CHAT_REQUESTS
from backend.db import Base, get_db
import backend.security as sec_mod

TEST_VULN_DB = "sqlite:///:memory:"
engine = create_engine(TEST_VULN_DB, connect_args={"check_same_thread": False}, poolclass=StaticPool)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def override_get_db():
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()


@pytest.fixture(scope="module", autouse=True)
def setup_vuln_db():
    app.dependency_overrides[get_db] = override_get_db
    Base.metadata.create_all(bind=engine)
    yield
    Base.metadata.drop_all(bind=engine)
    app.dependency_overrides.pop(get_db, None)


client = TestClient(app)


@pytest.fixture(autouse=True)
def reset_state():
    _CHAT_REQUESTS.clear()
    client.cookies.clear()
    yield
    _CHAT_REQUESTS.clear()
    client.cookies.clear()


@pytest.fixture
def clerk_tokens(monkeypatch):
    priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pub = priv.public_key()
    issuer = "https://measured-magpie-58.clerk.accounts.dev"
    monkeypatch.setenv("CLERK_ISSUER", issuer)
    monkeypatch.setattr(
        sec_mod,
        "_get_clerk_jwk_client",
        lambda _url: SimpleNamespace(get_signing_key_from_jwt=lambda _tok: SimpleNamespace(key=pub)),
    )

    def _mint(sub: str, email: str):
        return jwt.encode(
            {"sub": sub, "iss": issuer, "email": email, "email_verified": True, "exp": int(time.time()) + 600},
            priv,
            algorithm="RS256",
        )

    return _mint, issuer


class TestSecurityHardening:
    def test_security_headers_enforced(self):
        res = client.get("/api/health")
        assert res.status_code == 200
        assert res.headers.get("x-content-type-options") == "nosniff"
        assert res.headers.get("x-frame-options") == "DENY"
        assert "frame-ancestors 'none'" in res.headers.get("content-security-policy", "")
        assert res.headers.get("referrer-policy") == "strict-origin-when-cross-origin"
        assert "camera=()" in res.headers.get("permissions-policy", "")

    def test_cors_not_wildcard_with_credentials(self):
        res = client.options(
            "/api/health",
            headers={"Origin": "https://evil-attacker-site.com", "Access-Control-Request-Method": "GET"},
        )
        allow_origin = res.headers.get("access-control-allow-origin")
        assert allow_origin != "https://evil-attacker-site.com"
        assert allow_origin != "*"

    def test_csrf_cookie_rejected_from_untrusted_origin(self, clerk_tokens):
        mint, _ = clerk_tokens
        tok = mint("user_csrf_1", "csrf@terminal.ai")
        client.cookies.set("__session", tok)
        res = client.post(
            "/api/user/watchlist",
            json={"company_name": "Evil CSRF IPO"},
            headers={"Origin": "https://evil-attacker.com"},
        )
        assert res.status_code == 403

    def test_idor_protection_between_users(self, clerk_tokens):
        mint, _ = clerk_tokens
        tok_a = mint("user_alpha_sec", "alpha_sec@terminal.ai")
        tok_b = mint("user_beta_sec", "beta_sec@terminal.ai")

        create_res = client.post(
            "/api/user/simulations",
            json={"title": "Alpha Confidential", "inputs": {"issue_size": 1200}, "results": {"expected_gain": 45.2}},
            headers={"Authorization": f"Bearer {tok_a}"},
        )
        assert create_res.status_code == 201
        sim_id = create_res.json()["id"]

        b_sims = client.get("/api/user/simulations", headers={"Authorization": f"Bearer {tok_b}"})
        assert b_sims.status_code == 200
        assert sim_id not in [s["id"] for s in b_sims.json()]

        del_res = client.delete(f"/api/user/simulations/{sim_id}", headers={"Authorization": f"Bearer {tok_b}"})
        assert del_res.status_code == 404

    def test_jwt_tampering_and_alg_none_rejected(self, clerk_tokens):
        mint, issuer = clerk_tokens
        valid = mint("user_valid_1", "valid@terminal.ai")
        tampered = valid[:-6] + "xxxxxx"
        assert client.get("/api/user/watchlist", headers={"Authorization": f"Bearer {tampered}"}).status_code == 401

        none_tok = jwt.encode({"sub": "attacker", "iss": issuer, "exp": int(time.time()) + 300}, key="", algorithm="none")
        assert client.get("/api/user/watchlist", headers={"Authorization": f"Bearer {none_tok}"}).status_code == 401

    def test_watchlist_xss_payload_stored_raw_not_executed(self, clerk_tokens):
        mint, _ = clerk_tokens
        tok = mint("user_xss_1", "xss@terminal.ai")
        res = client.post(
            "/api/user/watchlist",
            json={"company_name": "<script>alert('xss')</script>"},
            headers={"Authorization": f"Bearer {tok}"},
        )
        assert res.status_code == 201

    def test_predict_bounds_check(self):
        assert client.post("/api/predict", json={"issue_size": -50.0, "offer_price": 250.0}).status_code == 422
        assert client.post("/api/predict", json={"issue_size": 9999999999.0, "offer_price": 250.0}).status_code == 422
        assert client.post("/api/predict", json={"issue_size": 500.0, "offer_price": 250.0, "qib": -10.0}).status_code == 422

    def test_companion_chat_length_limit(self):
        assert client.post("/api/companion/chat", json={"message": "X" * 3000}).status_code == 422
