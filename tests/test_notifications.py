import datetime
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
from backend.models import PushDevice, SentNotificationLog, User, UserWatchlist
from backend.notifications import dispatch_ipo_notifications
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


@pytest.fixture(autouse=True)
def setup_notif_db():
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

    def _mint(sub: str, email: str):
        return jwt.encode(
            {"sub": sub, "iss": issuer, "exp": int(time.time()) + 600, "email": email, "email_verified": True},
            priv,
            algorithm="RS256",
            headers={"kid": "clerk-test-kid"},
        )

    return _mint


def test_push_token_lifecycle_and_validation(clerk_signer):
    client = TestClient(app)
    tok = clerk_signer("user_notif_1", "notif1@example.com")
    hdr = {"Authorization": f"Bearer {tok}"}

    # Rejects invalid token format
    bad = client.post(
        "/api/user/push-token",
        headers=hdr,
        json={"expo_push_token": "not-an-expo-token", "platform": "android"},
    )
    assert bad.status_code == 422

    # Registers valid ExpoPushToken and saves preferences
    valid_token = "ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]"
    r = client.post(
        "/api/user/push-token",
        headers=hdr,
        json={
            "expo_push_token": valid_token,
            "platform": "android",
            "notify_open": True,
            "notify_gain": False,
            "notify_listing": True,
            "scope": "mainboard",
        },
    )
    assert r.status_code == 200
    body = r.json()
    assert body["expo_push_token"] == valid_token
    assert body["notify_gain"] is False
    assert body["scope"] == "mainboard"

    # Lists registered token
    listed = client.get("/api/user/push-token", headers=hdr)
    assert listed.status_code == 200 and len(listed.json()) == 1

    # Unregisters cleanly on sign out
    d = client.delete(f"/api/user/push-token?token={valid_token}", headers=hdr)
    assert d.status_code == 200
    assert client.get("/api/user/push-token", headers=hdr).json() == []


def test_dispatch_filters_scope_deduplicates_and_prunes_stale_tokens(monkeypatch):
    db = TestingSessionLocal()
    try:
        u1 = User(email="u1@example.com", clerk_id="u1", is_verified=True)
        u2 = User(email="u2@example.com", clerk_id="u2", is_verified=True)
        db.add_all([u1, u2])
        db.commit()
        db.refresh(u1)
        db.refresh(u2)

        # u1 only wants Watchlist Open/Gain alerts (has Oswal Cables in watchlist)
        db.add(UserWatchlist(user_id=u1.id, company_name="Oswal Cables", symbol="OSWAL"))
        db.add(PushDevice(
            user_id=u1.id,
            expo_push_token="ExponentPushToken[watchlistUser1111111]",
            platform="android",
            notify_open=True,
            notify_gain=True,
            notify_listing=False,
            scope="watchlist",
        ))
        # u2 wants all Mainboard events, token will simulate DeviceNotRegistered
        db.add(PushDevice(
            user_id=u2.id,
            expo_push_token="ExponentPushToken[deadToken2222222222]",
            platform="ios",
            notify_open=True,
            notify_gain=True,
            notify_listing=True,
            scope="mainboard",
        ))
        db.commit()

        today = datetime.date.today().isoformat()
        upcoming = [
            {
                "id": "oswal-cables",
                "company_name": "Oswal Cables",
                "category": "Mainboard",
                "status": "Bidding Open",
                "issue_size": 435,
                "price_band": "₹100 to ₹106",
            },
            {
                "id": "conceptia-tech",
                "company_name": "Conceptia Technologies",
                "category": "SME",
                "status": "Bidding Open",
                "issue_size": 21,
                "price_band": "₹77 to ₹81",
            },
            {
                "id": "supreet-chem",
                "company_name": "Supreet Chemicals",
                "category": "Mainboard",
                "status": "Bidding Closed",
                "is_phase2_available": True,
                "predicted_gain": 28.5,
                "predicted_range": "+8.5% to +48.5%",
                "total": 42.14,
            },
        ]
        history = [{"Date": today, "IPO_Name": "Carlsberg India", "Actual_Gain": 19.8}]

        sent_batches = []

        def fake_post(url, json=None, headers=None, timeout=10.0):
            sent_batches.extend(json)
            tickets = [
                {"status": "error", "details": {"error": "DeviceNotRegistered"}}
                if m["to"].endswith("2222222222]")
                else {"status": "ok"}
                for m in json
            ]
            return SimpleNamespace(status_code=200, json=lambda: {"data": tickets})

        monkeypatch.setattr("backend.notifications.httpx.post", fake_post)
        res = dispatch_ipo_notifications(db, upcoming, history)

        # u1 gets only Oswal Cables open; u2 gets Oswal open + Supreet gain + Carlsberg listed (skips SME Conceptia)
        assert res["events_new"] == 4
        assert res["messages_queued"] == 4
        assert res["pruned_tokens"] == 1
        u1_titles = [m["title"] for m in sent_batches if "watchlistUser" in m["to"]]
        assert u1_titles == ["IPO Open: Oswal Cables"]

        # Dead token was pruned automatically
        remaining = [d.expo_push_token for d in db.query(PushDevice).all()]
        assert remaining == ["ExponentPushToken[watchlistUser1111111]"]

        # Second run deduplicates all 4 events cleanly
        res2 = dispatch_ipo_notifications(db, upcoming, history)
        assert res2["events_new"] == 0 and res2["messages_queued"] == 0
    finally:
        db.close()


def test_internal_dispatch_requires_cron_secret(monkeypatch):
    client = TestClient(app)
    monkeypatch.delenv("INTERNAL_CRON_SECRET", raising=False)
    assert client.post("/api/internal/dispatch-alerts").status_code == 503

    monkeypatch.setenv("INTERNAL_CRON_SECRET", "super-cron-secret")
    assert client.post("/api/internal/dispatch-alerts", headers={"X-Cron-Secret": "wrong"}).status_code == 403
