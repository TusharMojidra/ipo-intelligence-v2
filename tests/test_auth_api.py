import time
from types import SimpleNamespace
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from api import app, initialize_models, STATE
from backend.db import Base, get_db
from backend.models import User
import backend.security as sec_mod

TEST_DB_URL = "sqlite:///:memory:"
engine = create_engine(TEST_DB_URL, connect_args={"check_same_thread": False}, poolclass=StaticPool)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def override_get_db():
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()


@pytest.fixture(scope="module", autouse=True)
def setup_test_suite():
    app.dependency_overrides[get_db] = override_get_db
    Base.metadata.create_all(bind=engine)
    if "clf" not in STATE:
        initialize_models()
    yield
    Base.metadata.drop_all(bind=engine)
    app.dependency_overrides.pop(get_db, None)


@pytest.fixture
def clerk_signer(monkeypatch):
    priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pub = priv.public_key()
    issuer = "https://measured-magpie-58.clerk.accounts.dev"
    monkeypatch.setenv("CLERK_ISSUER", issuer)
    monkeypatch.setattr(
        sec_mod,
        "_get_clerk_jwk_client",
        lambda _url: SimpleNamespace(get_signing_key_from_jwt=lambda _tok: SimpleNamespace(key=pub)),
    )

    def _mint(sub: str, email: str = None, verified: bool = True, name: str = None):
        claims = {"sub": sub, "iss": issuer, "exp": int(time.time()) + 600}
        if email is not None:
            claims["email"] = email
            claims["email_verified"] = verified
        if name is not None:
            claims["name"] = name
        return jwt.encode(claims, priv, algorithm="RS256", headers={"kid": "clerk-test-kid"})

    return _mint


@pytest.fixture
def client():
    return TestClient(app)


def test_clerk_me_and_account_linking(client, clerk_signer):
    # Anonymous returns null cleanly
    assert client.get("/api/auth/me").status_code == 200
    assert client.get("/api/auth/me").json() is None

    # Authenticated Clerk user is auto-provisioned into DB
    tok1 = clerk_signer("user_clerk_alpha", email="alpha@investor.in", verified=True, name="Alpha User")
    me = client.get("/api/auth/me", headers={"Authorization": f"Bearer {tok1}"})
    assert me.status_code == 200
    assert me.json()["email"] == "alpha@investor.in"
    assert me.json()["auth_provider"] == "clerk"
    assert me.json()["is_verified"] is True

    # Different Clerk ID with already-linked verified email is blocked (409 conflict)
    tok_conflict = clerk_signer("user_clerk_hijack", email="alpha@investor.in", verified=True)
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {tok_conflict}"}).status_code == 409

    # Disabled user is blocked with 403
    db = TestingSessionLocal()
    u = db.query(User).filter(User.clerk_id == "user_clerk_alpha").first()
    u.is_active = False
    db.commit()
    db.close()
    assert client.get("/api/user/watchlist", headers={"Authorization": f"Bearer {tok1}"}).status_code == 403


def test_user_watchlist_and_simulation_vault(client, clerk_signer):
    tok = clerk_signer("user_clerk_vault", email="vault@investor.in", verified=True, name="Vault User")
    headers = {"Authorization": f"Bearer {tok}"}

    # Unauthenticated blocked
    assert client.get("/api/user/watchlist").status_code == 401

    # Add & list watchlist
    add_res = client.post(
        "/api/user/watchlist",
        json={"company_name": "Bajaj Housing Finance", "symbol": "BAJAJHFL"},
        headers=headers,
    )
    assert add_res.status_code == 201
    wl = client.get("/api/user/watchlist", headers=headers).json()
    assert len(wl) == 1 and wl[0]["company_name"] == "Bajaj Housing Finance"

    # Save & delete simulation
    sim_res = client.post(
        "/api/user/simulations",
        json={"title": "Test Sim", "inputs": {"issue_size": 1000}, "results": {"expected_gain": 25.0}},
        headers=headers,
    )
    assert sim_res.status_code == 201
    sim_id = sim_res.json()["id"]

    del_sim = client.delete(f"/api/user/simulations/{sim_id}", headers=headers)
    assert del_sim.status_code == 200
    assert client.get("/api/user/simulations", headers=headers).json() == []


def test_delete_account_cascades_and_calls_clerk_when_configured(client, clerk_signer, monkeypatch):
    called = {}

    class DummyResp:
        status_code = 200

    class DummyClient:
        def __init__(self, *a, **kw):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def delete(self, url, headers=None):
            called["url"] = url
            called["auth"] = headers.get("Authorization")
            return DummyResp()

    monkeypatch.setenv("CLERK_SECRET_KEY", "sk_test_dummy_secret")
    monkeypatch.setattr("backend.routers.auth.httpx.Client", DummyClient)

    tok = clerk_signer("user_clerk_del_1", email="del@investor.in", verified=True)
    headers = {"Authorization": f"Bearer {tok}"}
    assert client.post("/api/user/watchlist", json={"company_name": "Tata Tech"}, headers=headers).status_code == 201

    res = client.delete("/api/auth/me", headers=headers)
    assert res.status_code == 200
    assert res.json()["success"] is True
    assert called["url"] == "https://api.clerk.com/v1/users/user_clerk_del_1"
    assert called["auth"] == "Bearer sk_test_dummy_secret"
