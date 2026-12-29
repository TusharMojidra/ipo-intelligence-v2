import os
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from backend.db import get_db
from backend.models import User
from backend.schemas import UserResponse
from backend.security import (
    get_clerk_publishable_key,
    get_current_user,
    get_optional_current_user,
)

router = APIRouter(prefix="/api/auth", tags=["Authentication"])


@router.get("/config")
def get_auth_config():
    """Return Clerk publishable configuration for clients."""
    pk = get_clerk_publishable_key()
    return {
        "provider": "clerk",
        "configured": bool(pk),
        "publishable_key": pk,
    }


@router.get("/me", response_model=Optional[UserResponse])
def get_current_user_profile(current_user: Optional[User] = Depends(get_optional_current_user)):
    """Return the authenticated user's profile or null when signed out."""
    return current_user


@router.delete("/me")
def delete_current_user_account(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    """Delete the user's local app data and remove the Clerk user if CLERK_SECRET_KEY is configured."""
    clerk_id = current_user.clerk_id
    secret_key = os.getenv("CLERK_SECRET_KEY", "").strip()
    if clerk_id and secret_key and clerk_id.startswith("user_"):
        try:
            with httpx.Client(timeout=8.0) as client:
                resp = client.delete(
                    f"https://api.clerk.com/v1/users/{clerk_id}",
                    headers={"Authorization": f"Bearer {secret_key}"},
                )
                if resp.status_code not in (200, 404):
                    raise HTTPException(
                        status_code=status.HTTP_502_BAD_GATEWAY,
                        detail="Could not delete account in identity provider.",
                    )
        except httpx.HTTPError:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail="Identity provider unavailable during account deletion.",
            )

    db.delete(current_user)
    db.commit()
    return {"success": True, "message": "Account permanently deleted."}
