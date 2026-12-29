import os
import re
import base64
import ipaddress
import logging
from datetime import datetime, timezone
from typing import Optional, Dict, Any, Tuple

import httpx
import jwt
from dotenv import load_dotenv
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError

from backend.db import get_db
from backend.models import User

load_dotenv()

logger = logging.getLogger("security")

ENV_MODE = os.getenv("ENVIRONMENT", "development").lower()
security_bearer = HTTPBearer(auto_error=False)

RFC_PRIVATE_NETWORKS = (
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("fc00::/7"),
)

_CLERK_JWK_CLIENTS: Dict[str, jwt.PyJWKClient] = {}


def _is_internal_ip(ip_str: str, trusted_proxies: set) -> bool:
    if ip_str in trusted_proxies:
        return True
    try:
        ip = ipaddress.ip_address(ip_str)
        return any(ip in net for net in RFC_PRIVATE_NETWORKS)
    except ValueError:
        return False


def get_real_client_ip(request: Request) -> str:
    """Resolve client IP from X-Forwarded-For only when arriving via a trusted proxy."""
    trusted_raw = os.getenv("FORWARDED_ALLOW_IPS", "127.0.0.1,::1,localhost")
    trusted_proxies = set(ip.strip() for ip in trusted_raw.split(",") if ip.strip())
    raw_host = getattr(getattr(request, "client", None), "host", None)
    client_host = raw_host if isinstance(raw_host, str) else None

    if client_host and client_host not in trusted_proxies and not _is_internal_ip(client_host, trusted_proxies) and client_host != "testclient":
        return client_host

    forwarded = request.headers.get("x-forwarded-for") if (request and hasattr(request, "headers")) else None
    if forwarded:
        parts = [p.strip() for p in forwarded.split(",") if p.strip()]
        for p in reversed(parts):
            if re.match(r"^[\da-fA-F.:]+$", p) and not _is_internal_ip(p, trusted_proxies):
                return p
        for p in reversed(parts):
            if re.match(r"^[\da-fA-F.:]+$", p):
                return p

    return client_host or "127.0.0.1"


def get_clerk_publishable_key() -> str:
    return (
        os.getenv("CLERK_PUBLISHABLE_KEY")
        or os.getenv("EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY")
        or os.getenv("VITE_CLERK_PUBLISHABLE_KEY")
        or ""
    ).strip()


def _decode_clerk_frontend_api(publishable_key: str) -> Optional[str]:
    parts = publishable_key.split("_", 2)
    if len(parts) != 3 or not parts[2]:
        return None
    b64 = parts[2] + "=" * (-len(parts[2]) % 4)
    try:
        decoded = base64.b64decode(b64).decode("utf-8").rstrip("$").strip()
        if decoded:
            return decoded if decoded.startswith("https://") else f"https://{decoded}"
    except Exception:
        return None
    return None


def _get_clerk_issuer_and_jwks() -> Tuple[Optional[str], Optional[str]]:
    issuer = os.getenv("CLERK_ISSUER", "").strip().rstrip("/") or None
    jwks_url = os.getenv("CLERK_JWKS_URL", "").strip() or None
    if not issuer:
        pk = get_clerk_publishable_key()
        if pk:
            issuer = _decode_clerk_frontend_api(pk)
    if not jwks_url and issuer:
        jwks_url = f"{issuer}/.well-known/jwks.json"
    return issuer, jwks_url


def _get_clerk_jwk_client(jwks_url: str) -> jwt.PyJWKClient:
    client = _CLERK_JWK_CLIENTS.get(jwks_url)
    if client is None:
        client = jwt.PyJWKClient(jwks_url, cache_keys=True, lifespan=3600)
        _CLERK_JWK_CLIENTS[jwks_url] = client
    return client


def verify_clerk_token(token: str) -> Dict[str, Any]:
    """Cryptographically verify a Clerk session JWT against the instance JWKS."""
    issuer, jwks_url = _get_clerk_issuer_and_jwks()
    if not issuer or not jwks_url:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Clerk authentication is not configured on the server.",
        )

    leeway_sec = int(os.getenv("CLERK_JWT_LEEWAY_SECONDS", "90" if ENV_MODE != "production" else "30"))
    try:
        signing_key = _get_clerk_jwk_client(jwks_url).get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256"],
            issuer=issuer,
            leeway=leeway_sec,
            options={"require": ["exp", "sub", "iss"]},
        )
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )

    azp_raw = os.getenv("CLERK_AUTHORIZED_PARTIES", "").strip()
    if azp_raw:
        allowed_azp = {p.strip() for p in azp_raw.split(",") if p.strip()}
        if claims.get("azp") not in allowed_azp:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Untrusted token origin",
                headers={"WWW-Authenticate": "Bearer"},
            )

    return claims


def _fetch_clerk_profile(clerk_sub: str) -> Dict[str, Any]:
    """Optionally enrich local user record from Clerk Backend API when CLERK_SECRET_KEY is present."""
    secret_key = os.getenv("CLERK_SECRET_KEY", "").strip()
    if not secret_key:
        return {}
    try:
        with httpx.Client(timeout=5.0) as client:
            resp = client.get(
                f"https://api.clerk.com/v1/users/{clerk_sub}",
                headers={"Authorization": f"Bearer {secret_key}"},
            )
            if resp.status_code != 200:
                return {}
            data = resp.json()
    except Exception:
        return {}

    primary_id = data.get("primary_email_address_id")
    email = None
    email_verified = False
    for entry in data.get("email_addresses") or []:
        if entry.get("id") == primary_id or not email:
            email = (entry.get("email_address") or "").lower().strip() or email
            email_verified = (entry.get("verification") or {}).get("status") == "verified"
            if entry.get("id") == primary_id:
                break

    full_name = " ".join(p for p in [data.get("first_name"), data.get("last_name")] if p).strip() or None
    return {
        "email": email,
        "email_verified": email_verified,
        "full_name": full_name,
        "avatar_url": data.get("image_url"),
    }


def _sync_clerk_user(db: Session, claims: Dict[str, Any]) -> User:
    clerk_sub = str(claims.get("sub") or "").strip()
    if not clerk_sub:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token subject")

    user = db.query(User).filter(User.clerk_id == clerk_sub).first()
    if user:
        return user

    claim_email = str(claims.get("email") or "").lower().strip() or None
    claim_verified = claims.get("email_verified") in (True, "true", "True")
    claim_name = (claims.get("name") or "").strip()[:120] or None
    claim_avatar = claims.get("picture")

    profile = _fetch_clerk_profile(clerk_sub) if not claim_email else {}
    email = claim_email or profile.get("email") or f"{clerk_sub}@users.clerk.example.com"
    is_verified = True if not claim_email else claim_verified
    if profile.get("email"):
        is_verified = bool(profile.get("email_verified", True))
    full_name = claim_name or profile.get("full_name")
    avatar_url = claim_avatar or profile.get("avatar_url")

    if email and not email.endswith("@users.clerk.example.com") and is_verified:
        existing = db.query(User).filter(User.email == email).first()
        if existing:
            if existing.clerk_id and existing.clerk_id != clerk_sub:
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email linked to another Clerk account")
            existing.clerk_id = clerk_sub
            existing.is_verified = True
            if not existing.full_name and full_name:
                existing.full_name = full_name
            if not existing.avatar_url and avatar_url:
                existing.avatar_url = avatar_url
            db.commit()
            return existing

    now = datetime.now(timezone.utc)
    user = User(
        email=email,
        full_name=full_name,
        avatar_url=avatar_url,
        auth_provider="clerk",
        clerk_id=clerk_sub,
        is_active=True,
        is_verified=is_verified,
        role="user",
        created_at=now,
        updated_at=now,
    )
    db.add(user)
    try:
        db.commit()
        db.refresh(user)
        return user
    except IntegrityError:
        db.rollback()
        existing = db.query(User).filter(User.clerk_id == clerk_sub).first()
        if existing:
            return existing
        raise


def get_current_user(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security_bearer),
    db: Session = Depends(get_db),
) -> User:
    """Resolve authenticated user from Clerk Bearer JWT or __session cookie."""
    token = credentials.credentials if (credentials and credentials.credentials) else request.cookies.get("__session")
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials",
            headers={"WWW-Authenticate": "Bearer"},
        )

    claims = verify_clerk_token(token)
    user = _sync_clerk_user(db, claims)
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Inactive user account")
    return user


def get_verified_user(current_user: User = Depends(get_current_user)) -> User:
    if not current_user.is_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Email verification is required to perform this action.",
        )
    return current_user


def get_admin_user(current_user: User = Depends(get_verified_user)) -> User:
    if current_user.role != "admin":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Administrative privileges required.")
    return current_user


def get_optional_current_user(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security_bearer),
    db: Session = Depends(get_db),
) -> Optional[User]:
    try:
        if (not credentials or not credentials.credentials) and not request.cookies.get("__session"):
            return None
        return get_current_user(request, credentials, db)
    except HTTPException as exc:
        if exc.status_code == status.HTTP_401_UNAUTHORIZED:
            return None
        raise
