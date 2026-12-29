"""End-to-end live self-test for Clerk auth + FastAPI backend without needing Expo Go."""
import os
import sys
import time
import httpx
from dotenv import load_dotenv

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
load_dotenv()

API_BASE = os.getenv("TEST_API_BASE", "http://127.0.0.1:8000")


def _clerk_fapi_base() -> str:
    from backend.security import _get_clerk_issuer_and_jwks
    issuer, _ = _get_clerk_issuer_and_jwks()
    if not issuer:
        raise RuntimeError("Missing CLERK_PUBLISHABLE_KEY or CLERK_ISSUER")
    return issuer


def main() -> int:
    fapi = _clerk_fapi_base()
    for _ in range(15):
        try:
            if httpx.get(f"{API_BASE}/api/health", timeout=2).status_code == 200:
                break
        except Exception:
            time.sleep(1)
    else:
        raise RuntimeError(f"FastAPI backend not reachable at {API_BASE}")

    with httpx.Client(base_url=fapi, params={"_is_native": "true"}, timeout=15.0) as clerk:
        # 1. Verify Google & Apple OAuth redirect creation works
        for strategy in ("oauth_google", "oauth_apple"):
            r_oauth = clerk.post(
                "/v1/client/sign_ins",
                data={"strategy": strategy, "redirect_url": "ipopredictor://sso-callback"},
            )
            assert r_oauth.status_code == 200, f"{strategy} failed: {r_oauth.text}"
            ext = r_oauth.json()["response"]["first_factor_verification"].get("external_verification_redirect_url")
            assert ext, f"{strategy} missing redirect URL"
            print(f"[PASS] {strategy} external_verification_redirect_url generated")

        # 2. Live Sign-Up + Email OTP (Clerk +clerk_test uses code 424242)
        email = f"clerk_self_test_{int(time.time())}+clerk_test@example.com"
        password = f"ClerkSelfTest#{int(time.time())}!"
        r1 = clerk.post(
            "/v1/client/sign_ups",
            data={"email_address": email, "password": password, "first_name": "Self", "last_name": "Tester"},
        )
        assert r1.status_code == 200, r1.text
        c_tok = r1.headers.get("authorization")
        su_id = r1.json()["response"]["id"]
        hdr = {"Authorization": c_tok}

        r2 = clerk.post(f"/v1/client/sign_ups/{su_id}/prepare_verification", headers=hdr, data={"strategy": "email_code"})
        assert r2.status_code == 200, r2.text

        r3 = clerk.post(
            f"/v1/client/sign_ups/{su_id}/attempt_verification",
            headers=hdr,
            data={"strategy": "email_code", "code": "424242"},
        )
        assert r3.status_code == 200, r3.text
        j3 = r3.json()
        assert j3["response"]["status"] == "complete", j3
        jwt_tok = j3["client"]["sessions"][0]["last_active_token"]["jwt"]
        print("[PASS] Clerk live sign-up + email code verification complete")

        # 3. Verify JWT accepted by FastAPI /api/auth/me + watchlist + delete
        api_hdr = {"Authorization": f"Bearer {jwt_tok}"}
        me = httpx.get(f"{API_BASE}/api/auth/me", headers=api_hdr, timeout=10)
        assert me.status_code == 200 and me.json() is not None, f"/api/auth/me failed: {me.status_code} {me.text}"
        print(f"[PASS] GET /api/auth/me -> {me.json().get('email')}")

        wl = httpx.post(
            f"{API_BASE}/api/user/watchlist",
            headers=api_hdr,
            json={"company_name": "Clerk Self Test IPO"},
            timeout=10,
        )
        assert wl.status_code == 201, f"Watchlist POST failed: {wl.status_code} {wl.text}"
        print("[PASS] POST /api/user/watchlist -> 201 Created")

        dl = httpx.delete(f"{API_BASE}/api/auth/me", headers=api_hdr, timeout=10)
        assert dl.status_code == 200 and dl.json().get("success") is True, f"Delete failed: {dl.status_code} {dl.text}"
        print("[PASS] DELETE /api/auth/me -> 200 OK")

    print("ALL LIVE CLERK E2E CHECKS PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
