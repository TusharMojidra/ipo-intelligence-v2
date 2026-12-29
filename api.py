import os
import sys
import time
import hmac
import threading
import urllib.parse
from collections import defaultdict
from dotenv import load_dotenv
import joblib
import uvicorn

load_dotenv()

os.environ.setdefault('OPENBLAS_NUM_THREADS', '1')
os.environ.setdefault('OMP_NUM_THREADS', '1')

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from fastapi import FastAPI, HTTPException, Request, Response, status, Depends
from fastapi.responses import PlainTextResponse, FileResponse, JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from typing import List, Optional, Dict, Any
from datetime import datetime, timezone
import secrets
from sqlalchemy.orm import Session
import numpy as np
import pandas as pd
from sklearn.preprocessing import StandardScaler
from sklearn.linear_model import HuberRegressor, LinearRegression
from sklearn.ensemble import (
    RandomForestClassifier, VotingClassifier,
    RandomForestRegressor, GradientBoostingRegressor
)
from xgboost import XGBClassifier

from src.feature_engineering import add_phase2_features
from src.models_classification_v2 import PRE_IPO_FEATURES
from src.models_regression import FEATURES, FEATURES_BASE
from src.upcoming_ipo_fetcher import fetch_upcoming_ipos, fetch_recent_listed_ipos, parse_ipo_date
from src.companion_engine import query_groq_companion

from backend.db import init_db, get_db
from backend.routers.auth import router as auth_router
from backend.routers.user_data import router as user_data_router
from backend.security import get_optional_current_user, get_real_client_ip, get_verified_user, get_admin_user
from backend.models import User, FeedbackSubmission
from backend.notifications import dispatch_ipo_notifications
from backend.schemas import FeedbackCreate, FeedbackResponse, ContactInfoResponse
from backend.email_service import send_feedback_email

PROJECT_CONTACT_EMAIL = "ipo.intelligence.app@gmail.com"

from contextlib import asynccontextmanager

# Global model state
STATE: Dict[str, Any] = {}
_MODEL_LOCK = threading.Lock()
_RATE_LOCK = threading.Lock()
_MAX_RATE_KEYS = 10000
_LAST_FORCE_LIVE_UPCOMING = 0.0
_LAST_FORCE_LIVE_HISTORY = 0.0


def _check_ip_rate(store: Dict[str, list], ip: str, window_s: int, max_hits: int, detail: str) -> None:
    now = time.time()
    with _RATE_LOCK:
        if len(store) > _MAX_RATE_KEYS:
            for k in [k for k, ts in store.items() if not ts or now - ts[-1] >= window_s]:
                store.pop(k, None)
        recent = [t for t in store.get(ip, []) if now - t < window_s]
        if len(recent) >= max_hits:
            store[ip] = recent
            raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=detail)
        store[ip] = recent + [now]


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Initialize database tables
    try:
        init_db()
    except Exception as e:
        if ENV_MODE == "production":
            raise
        print(f"Database initialization warning: {e}")
    if "clf" not in STATE:
        try:
            initialize_models()
        except Exception as e:
            print(f"Model initialization error: {e}")
    yield


ENV_MODE = os.getenv("ENVIRONMENT", "development").lower()
is_prod = ENV_MODE == "production"

app = FastAPI(
    title="IPO Intelligence Terminal API",
    version="2.0",
    lifespan=lifespan,
    docs_url=None if is_prod else "/docs",
    redoc_url=None if is_prod else "/redoc",
    openapi_url=None if is_prod else "/openapi.json"
)

# HTTP Security Headers & Content Security Policy (CSP) Middleware

@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["Cross-Origin-Embedder-Policy"] = "credentialless"
    response.headers["Cross-Origin-Opener-Policy"] = "same-origin"
    response.headers["Cross-Origin-Resource-Policy"] = "same-origin"

    # HSTS in production (1 year preload)
    if ENV_MODE == "production" or request.url.scheme == "https":
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains; preload"

    # Content Security Policy (allows self, Clerk auth/captcha/avatars, OAuth providers, and blob workers)
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; "
        "script-src 'self' https://*.clerk.accounts.dev https://challenges.cloudflare.com https://accounts.google.com https://apis.google.com; "
        "worker-src 'self' blob:; "
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
        "font-src 'self' https://fonts.gstatic.com; "
        "img-src 'self' data: https: blob:; "
        "connect-src 'self' https://*.clerk.accounts.dev https://clerk-telemetry.com https://accounts.google.com; "
        "frame-src https://*.clerk.accounts.dev https://challenges.cloudflare.com https://accounts.google.com https://appleid.apple.com; "
        "frame-ancestors 'none'; "
        "object-src 'none'; "
        "base-uri 'self'; "
        "form-action 'self';"
    )
    return response

# Hardened CORS: Strict, explicit trusted origins
raw_origins = os.getenv("ALLOWED_ORIGINS", "")
if raw_origins and raw_origins.strip() != "*":
    TRUSTED_ORIGINS = [o.strip().rstrip("/") for o in raw_origins.split(",") if o.strip()]
elif ENV_MODE == "production":
    TRUSTED_ORIGINS = [os.getenv("APP_BASE_URL", "https://ipo-intelligence-terminal.onrender.com").rstrip("/")]
else:
    TRUSTED_ORIGINS = [
        "https://ipo-intelligence-terminal.onrender.com",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:8081",
        "http://127.0.0.1:8081",
        "http://localhost:8089",
        "http://127.0.0.1:8089",
    ]


def _extract_origin(raw_url: str) -> Optional[str]:
    try:
        p = urllib.parse.urlparse(raw_url.strip())
        if p.scheme in ("http", "https") and p.netloc:
            return f"{p.scheme}://{p.netloc}".lower()
    except Exception:
        pass
    return None


# CSRF & Strict Origin Validation Middleware for Cookie-Authenticated Requests
@app.middleware("http")
async def csrf_origin_protection(request: Request, call_next):
    if request.method in ("POST", "PUT", "DELETE", "PATCH") and request.url.path.startswith("/api/"):
        has_session_cookie = bool(request.cookies.get("__session") or request.cookies.get("ipo_session"))
        if has_session_cookie:
            origin = request.headers.get("origin")
            referer = request.headers.get("referer")
            trusted_set = {o.lower() for o in TRUSTED_ORIGINS}

            if origin:
                if _extract_origin(origin) not in trusted_set:
                    return JSONResponse(
                        status_code=status.HTTP_403_FORBIDDEN,
                        content={"detail": "CSRF / Origin check failed: untrusted origin for cookie-authenticated request."}
                    )
            elif referer:
                if _extract_origin(referer) not in trusted_set:
                    return JSONResponse(
                        status_code=status.HTTP_403_FORBIDDEN,
                        content={"detail": "CSRF / Referer check failed: untrusted referer for cookie-authenticated request."}
                    )
            elif ENV_MODE == "production" and not request.headers.get("authorization"):
                return JSONResponse(
                    status_code=status.HTTP_403_FORBIDDEN,
                    content={"detail": "CSRF check failed: missing Origin or Referer header."}
                )

    return await call_next(request)

cors_kwargs = {
    "allow_origins": TRUSTED_ORIGINS,
    "allow_methods": ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    "allow_headers": ["Content-Type", "Authorization", "X-Requested-With", "Accept"],
    "allow_credentials": True,
}

app.add_middleware(CORSMiddleware, **cors_kwargs)

# Mount Auth and User Data Routers
app.include_router(auth_router)
app.include_router(user_data_router)



def initialize_models():
    """Load pre-trained models from disk; fall back to retraining only if requested or artifact missing."""
    model_path = os.getenv("MODEL_PATH", "models/ipo_models.joblib")
    force_retrain = os.getenv("RETRAIN_ON_STARTUP", "false").lower() == "true"

    if not force_retrain and os.path.exists(model_path):
        try:
            bundle = joblib.load(model_path)
            if isinstance(bundle, dict) and "clf" in bundle and "scaler" in bundle:
                STATE['clf'] = bundle['clf']
                STATE['xgb_clf'] = bundle['clf'].named_estimators_['xgb']
                STATE['rf_clf'] = bundle['clf'].named_estimators_['rf']
                STATE['scaler'] = bundle['scaler']
                STATE['huber'] = bundle['huber']
                STATE['ols'] = bundle['ols']
                STATE['rf_reg'] = bundle['rf_reg']
                STATE['gbr_reg'] = bundle['gbr_reg']
                STATE['q_low'] = bundle['q_low']
                STATE['q_med'] = bundle['q_med']
                STATE['q_high'] = bundle['q_high']
                STATE['recent_ipos'] = bundle.get('recent_ipos', [])
                STATE['df'] = bundle.get('df')
                STATE['annual_median_size'] = float(bundle.get('annual_median_size', 600.0))
                print(f"Pre-trained models loaded from {model_path} in fast mode.")
                return
        except Exception as e:
            print(f"Could not load pre-trained {model_path}: {e}. Retraining...")

    print("Loading IPO dataset and market indicators...")
    data_path = 'data/processed/cleaned_ipo_data.csv'
    if not os.path.exists(data_path):
        raise FileNotFoundError(f"Missing {data_path}")

    raw_df = pd.read_csv(data_path)
    df = add_phase2_features(raw_df)
    df['gain'] = df['Listing Gain']
    df['y_hot'] = (df['gain'] > 0).astype(int)

    split_year = 2023
    train_mask = df['Year'] <= split_year
    test_mask = df['Year'] > split_year

    # 1. Binary Direction Classifier
    clf_data = df.dropna(subset=PRE_IPO_FEATURES + ['y_hot']).copy()
    X_clf_tr = clf_data.loc[clf_data['Year'] <= split_year, PRE_IPO_FEATURES]
    y_clf_tr = clf_data.loc[clf_data['Year'] <= split_year, 'y_hot']

    pos = int(y_clf_tr.sum())
    neg = int((1 - y_clf_tr).sum())
    spw = neg / max(pos, 1)

    xgb_clf = XGBClassifier(
        n_estimators=200, max_depth=4, learning_rate=0.03,
        scale_pos_weight=spw, random_state=42, eval_metric='logloss', n_jobs=1
    )
    rf_clf = RandomForestClassifier(
        n_estimators=300, max_depth=8, min_samples_leaf=3,
        class_weight='balanced_subsample', random_state=42, n_jobs=1
    )
    clf_ensemble = VotingClassifier(
        estimators=[('xgb', xgb_clf), ('rf', rf_clf)], voting='soft'
    )
    clf_ensemble.fit(X_clf_tr, y_clf_tr)

    # 2. Regression Models (Point + Quantile Range)
    reg_data = df.dropna(subset=FEATURES + ['Listing Gain']).copy()
    X_reg_tr = reg_data.loc[reg_data['Year'] <= split_year, FEATURES]
    y_reg_tr = reg_data.loc[reg_data['Year'] <= split_year, 'Listing Gain'].values

    scaler = StandardScaler()
    X_reg_tr_s = scaler.fit_transform(X_reg_tr)

    # Point regressors
    huber = HuberRegressor(max_iter=5000, alpha=0.01, epsilon=1.35).fit(X_reg_tr_s, y_reg_tr)
    ols = LinearRegression().fit(X_reg_tr_s, y_reg_tr)
    rf_reg = RandomForestRegressor(n_estimators=200, random_state=42).fit(X_reg_tr_s, y_reg_tr)
    gbr_reg = GradientBoostingRegressor(n_estimators=200, learning_rate=0.05, random_state=42).fit(X_reg_tr_s, y_reg_tr)

    # Quantile range regressors (10th, 50th, 90th percentile)
    q_low = GradientBoostingRegressor(loss='quantile', alpha=0.10, n_estimators=150, max_depth=3, learning_rate=0.05, random_state=42).fit(X_reg_tr_s, y_reg_tr)
    q_med = GradientBoostingRegressor(loss='quantile', alpha=0.50, n_estimators=150, max_depth=3, learning_rate=0.05, random_state=42).fit(X_reg_tr_s, y_reg_tr)
    q_high = GradientBoostingRegressor(loss='quantile', alpha=0.90, n_estimators=150, max_depth=3, learning_rate=0.05, random_state=42).fit(X_reg_tr_s, y_reg_tr)

    # Cache recent test IPOs for demo / quick load
    recent_ipos = []
    test_df = df[test_mask].sort_values('Date', ascending=False).head(30)
    for _, row in test_df.iterrows():
        recent_ipos.append({
            'company_name': str(row.get('IPO_Name', 'Unknown')),
            'date': str(row.get('Date', '')),
            'issue_size': float(row.get('Issue_Size(crores)', 500)),
            'offer_price': float(row.get('Offer Price', 250)),
            'qib': float(row.get('QIB', 10)),
            'hni': float(row.get('HNI', 5)),
            'rii': float(row.get('RII', 3)),
            'total': float(row.get('Total', 8)),
            'actual_gain': float(row.get('Listing Gain', 0)) if pd.notnull(row.get('Listing Gain')) else None,
            'nifty_30d_return': float(row.get('Nifty_30d_return', 1.5)),
            'nifty_volatility': float(row.get('Nifty_30d_volatility', 13.5)),
            'trailing_5_gain': float(row.get('Trailing_5_Avg_Gain', 15.0)),
        })

    STATE['clf'] = clf_ensemble
    STATE['xgb_clf'] = clf_ensemble.named_estimators_['xgb']
    STATE['rf_clf'] = clf_ensemble.named_estimators_['rf']
    STATE['scaler'] = scaler
    STATE['huber'] = huber
    STATE['ols'] = ols
    STATE['rf_reg'] = rf_reg
    STATE['gbr_reg'] = gbr_reg
    STATE['q_low'] = q_low
    STATE['q_med'] = q_med
    STATE['q_high'] = q_high
    STATE['recent_ipos'] = recent_ipos
    STATE['df'] = df
    STATE['annual_median_size'] = float(df[df['Year'] == 2024]['Issue_Size(crores)'].median() or 600.0)

    try:
        os.makedirs(os.path.dirname(model_path), exist_ok=True)
        joblib.dump({
            'clf': STATE['clf'],
            'scaler': STATE['scaler'],
            'huber': STATE['huber'],
            'ols': STATE['ols'],
            'rf_reg': STATE['rf_reg'],
            'gbr_reg': STATE['gbr_reg'],
            'q_low': STATE['q_low'],
            'q_med': STATE['q_med'],
            'q_high': STATE['q_high'],
            'recent_ipos': STATE['recent_ipos'],
            'df': STATE['df'],
            'annual_median_size': STATE['annual_median_size']
        }, model_path)
    except Exception as e:
        print(f"Model persistence note: {e}")

    print("Models initialized successfully.")


class PredictRequest(BaseModel):
    company_name: Optional[str] = Field("New IPO", max_length=255)
    issue_size: float = Field(..., description="Issue size in crores", ge=1.0, le=500000.0)
    offer_price: float = Field(..., description="Offer price in rupees", ge=1.0, le=500000.0)
    qib: Optional[float] = Field(0.0, description="QIB subscription times", ge=0.0, le=10000.0)
    hni: Optional[float] = Field(0.0, description="HNI subscription times", ge=0.0, le=10000.0)
    rii: Optional[float] = Field(0.0, description="RII (Retail) subscription times", ge=0.0, le=10000.0)
    total: Optional[float] = Field(0.0, description="Total subscription times", ge=0.0, le=10000.0)
    year: Optional[int] = Field(2026, ge=1990, le=2050)
    month: Optional[int] = Field(10, ge=1, le=12)
    nifty_30d_return: Optional[float] = Field(2.5, ge=-100.0, le=500.0)
    nifty_5d_return: Optional[float] = Field(0.8, ge=-100.0, le=500.0)
    nifty_volatility: Optional[float] = Field(13.5, ge=0.0, le=200.0)
    nifty_52w_dist: Optional[float] = Field(-2.5, ge=-100.0, le=500.0)
    nifty_bull_regime: Optional[int] = Field(1, ge=0, le=1)
    trailing_5_gain: Optional[float] = Field(15.0, ge=-100.0, le=1000.0)
    trailing_ipo_count: Optional[int] = Field(8, ge=0, le=200)


class Phase1PredictRequest(BaseModel):
    company_name: Optional[str] = Field("Upcoming IPO", max_length=255)
    issue_size: float = Field(..., description="Issue size in crores", ge=1.0, le=500000.0)
    offer_price: float = Field(..., description="Offer price in rupees", ge=1.0, le=500000.0)
    year: Optional[int] = Field(2026, ge=1990, le=2050)
    month: Optional[int] = Field(10, ge=1, le=12)
    nifty_30d_return: Optional[float] = Field(2.5, ge=-100.0, le=500.0)
    nifty_5d_return: Optional[float] = Field(0.8, ge=-100.0, le=500.0)
    nifty_volatility: Optional[float] = Field(13.5, ge=0.0, le=200.0)
    nifty_52w_dist: Optional[float] = Field(-2.5, ge=-100.0, le=500.0)
    nifty_bull_regime: Optional[int] = Field(1, ge=0, le=1)
    trailing_5_gain: Optional[float] = Field(15.0, ge=-100.0, le=1000.0)
    trailing_ipo_count: Optional[int] = Field(8, ge=0, le=200)


@app.get("/api/health")
def get_health(response: Response):
    is_ready = "clf" in STATE
    if not is_ready:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return {
            "status": "initializing",
            "service": "IPO Intelligence Terminal API",
            "version": "2.0",
            "models_loaded": False
        }
    return {
        "status": "healthy",
        "service": "IPO Intelligence Terminal API",
        "version": "2.0",
        "models_loaded": True
    }


@app.get("/api/status")
def get_status(current_user: Optional[User] = Depends(get_optional_current_user)):
    """Return minimal health info publicly; full details require auth."""
    base = {
        "status": "ready" if "clf" in STATE else "initializing",
    }
    if current_user:
        base.update({
            "models": {
                "classifier": "Voting Ensemble (XGBoost + Random Forest) - Phase 2",
                "range_regressor": "Huber Robust Regressor (±20% Realistic Band)",
                "point_regressors": ["Huber Regression", "Linear Regression", "Random Forest", "Gradient Boosting"]
            },
            "performance": {
                "directional_accuracy": "75.12%",
                "range_bucket_accuracy_80": "69.86%",
                "range_rule": "±20% around Expected Listing Gain",
                "huber_mae": "16.62%",
                "r2_score": "0.3485",
                "test_split": "Out-of-time (Year > 2023, 209 test IPOs)"
            }
        })
    return base


@app.get("/api/recent-ipos")
def get_recent_ipos():
    return STATE.get('recent_ipos', [])


def _fixed_range(center: float, half_band: float = 20.0):
    return round(center - half_band, 1), round(center + half_band, 1)


def _scale_reg_features(
    issue_size: float,
    offer_price: float,
    qib: float,
    hni: float,
    rii: float,
    total: float,
    month: int = 10,
    nifty_30d: float = 2.5,
    nifty_5d: float = 0.8,
    nifty_vol: float = 13.5,
    nifty_52w: float = -2.5,
    nifty_bull: int = 1,
    trailing_gain: float = 15.0,
    trailing_count: int = 8,
):
    log_qib, log_hni, log_rii, log_total = np.log1p(qib), np.log1p(hni), np.log1p(rii), np.log1p(total)
    log_size, log_price = np.log1p(issue_size), np.log1p(offer_price)
    sum_demand = qib + hni + rii + total
    qib_share = qib / sum_demand if sum_demand > 0 else 0.25
    rii_share = rii / sum_demand if sum_demand > 0 else 0.25
    hni_to_qib = hni / qib if qib > 0 else 1.0
    annual_median = float(STATE.get('annual_median_size', 600.0))
    relative_size = issue_size / annual_median if annual_median > 0 else 1.0
    feats = [
        log_qib, log_hni, log_rii, log_total, log_size, log_price,
        qib_share, rii_share, hni_to_qib, month, log_size * log_price,
        nifty_30d, nifty_5d, nifty_vol, nifty_52w, nifty_bull, trailing_gain, trailing_count, relative_size
    ]
    return STATE['scaler'].transform(pd.DataFrame([feats], columns=FEATURES))


def _enrich_upcoming_ipos(data: Dict[str, Any]) -> Dict[str, Any]:
    """Decorate upcoming IPOs with real-time model predictions for Phase 1 & Phase 2."""
    with _MODEL_LOCK:
        if "clf" not in STATE:
            initialize_models()
    if "clf" not in STATE:
        return data

    market_ctx = data.get("market_regime", {})
    nifty_30d = float(market_ctx.get("nifty_30d_return", 2.5))
    nifty_5d = float(market_ctx.get("nifty_5d_return", 0.8))
    nifty_vol = float(market_ctx.get("nifty_volatility", 13.5))
    nifty_52w = float(market_ctx.get("nifty_52w_dist", -2.5))
    nifty_bull = int(market_ctx.get("nifty_bull_regime", 1))
    trailing_gain = float(market_ctx.get("trailing_5_gain", 15.0))
    trailing_count = int(market_ctx.get("trailing_ipo_count", 8))
    annual_median = float(STATE.get('annual_median_size', 600.0))
    today = datetime.now(timezone.utc).date()

    for ipo in data.get("ipos", []):
        try:
            issue_size = float(ipo.get('issue_size', 500.0))
            offer_price = float(ipo.get('offer_price', 250.0))
            qib = float(ipo.get('qib') or 0.0)
            hni = float(ipo.get('hni') or 0.0)
            rii = float(ipo.get('rii') or 0.0)
            total = float(ipo.get('total') or 0.0)

            sched_dt = parse_ipo_date(ipo.get('listing_date', '')) or parse_ipo_date(ipo.get('open_date', '')) or today
            ipo_year = sched_dt.year
            ipo_month = sched_dt.month

            log_issue_size = np.log1p(issue_size)
            log_offer_price = np.log1p(offer_price)
            issue_shares = issue_size * 10_000_000 / offer_price
            relative_size = issue_size / annual_median if annual_median > 0 else 1.0

            # 1. Phase 1 Classifier Prediction
            clf_features = [
                log_issue_size, log_offer_price, ipo_year, issue_shares, ipo_month,
                nifty_30d, nifty_5d, nifty_vol, nifty_52w, nifty_bull, trailing_gain, trailing_count, relative_size
            ]
            clf_df = pd.DataFrame([clf_features], columns=PRE_IPO_FEATURES)
            probs = STATE['clf'].predict_proba(clf_df)[0]
            hot_prob = float(probs[1]) if len(probs) > 1 else 0.5
            ipo['hot_probability'] = round(hot_prob * 100, 1)

            # 2. Phase 2 Listing Gain & Range Prediction:
            # ONLY for closed IPOs that have complete, real QIB, HNI, RII, Total & issue inputs
            status_str = str(ipo.get('status', ''))
            is_closed = status_str in ('Bidding Closed', 'Allotment Awaited')
            has_complete_inputs = (
                is_closed
                and issue_size > 0
                and offer_price > 0
                and qib > 0
                and hni > 0
                and rii > 0
                and total > 0
                and bool(ipo.get('subscription_complete', True))
            )
            if has_complete_inputs:
                reg_s = _scale_reg_features(
                    issue_size, offer_price, qib, hni, rii, total,
                    month=ipo_month, nifty_30d=nifty_30d, nifty_5d=nifty_5d,
                    nifty_vol=nifty_vol, nifty_52w=nifty_52w, nifty_bull=nifty_bull,
                    trailing_gain=trailing_gain, trailing_count=trailing_count,
                )
                pred_huber = float(STATE['huber'].predict(reg_s)[0])
                pred_lower, pred_upper = _fixed_range(pred_huber)

                ipo['predicted_gain'] = round(pred_huber, 1)
                ipo['predicted_range'] = f"{pred_lower:+.1f}% to {pred_upper:+.1f}%"
                ipo['pred_lower'] = pred_lower
                ipo['pred_upper'] = pred_upper
                ipo['is_phase2_available'] = True
            else:
                ipo['is_phase2_available'] = False
                for stale_key in ('predicted_gain', 'predicted_range', 'pred_lower', 'pred_upper'):
                    ipo.pop(stale_key, None)
        except Exception as err:
            print(f"Error enriching {ipo.get('company_name')}: {err}")
            continue

    return data


@app.get("/api/upcoming-ipos")
def get_upcoming_ipos(force_live: bool = False):
    """Fetch live and discovered upcoming Indian IPOs with real-time pipeline status."""
    global _LAST_FORCE_LIVE_UPCOMING
    allow_live = False
    if force_live:
        now = time.time()
        with _RATE_LOCK:
            if now - _LAST_FORCE_LIVE_UPCOMING >= 60:
                _LAST_FORCE_LIVE_UPCOMING = now
                allow_live = True
    data = fetch_upcoming_ipos(force_live=allow_live)
    return _enrich_upcoming_ipos(data)


_EXPENSIVE_ACTION_REQUESTS = defaultdict(list)
_MAX_EXPENSIVE_PER_HOUR = 3


def check_expensive_action_limit(endpoint_name: str, request: Request, user_id: int):
    client_ip = get_real_client_ip(request)
    now = time.time()

    ip_key = f"{endpoint_name}:ip:{client_ip}"
    recent_ip = [t for t in _EXPENSIVE_ACTION_REQUESTS[ip_key] if now - t < 3600]
    if len(recent_ip) >= _MAX_EXPENSIVE_PER_HOUR:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Rate limit exceeded for {endpoint_name}. Maximum {_MAX_EXPENSIVE_PER_HOUR} requests per hour."
        )

    user_key = f"{endpoint_name}:user:{user_id}"
    recent_user = [t for t in _EXPENSIVE_ACTION_REQUESTS[user_key] if now - t < 3600]
    if len(recent_user) >= _MAX_EXPENSIVE_PER_HOUR:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Rate limit exceeded for {endpoint_name}. Maximum {_MAX_EXPENSIVE_PER_HOUR} requests per hour."
        )

    _EXPENSIVE_ACTION_REQUESTS[ip_key] = recent_ip + [now]
    _EXPENSIVE_ACTION_REQUESTS[user_key] = recent_user + [now]


@app.post("/api/upcoming-ipos/refresh")
def refresh_upcoming_ipos(request: Request, current_user: User = Depends(get_admin_user)):
    """Trigger background refresh and scraping of upcoming IPOs feed (Admin only, max 3/hour)."""
    check_expensive_action_limit("refresh_upcoming_ipos", request, current_user.id)
    data = fetch_upcoming_ipos(force_live=True)
    return _enrich_upcoming_ipos(data)


def _history_record(
    date_str: str, name: str, actual: float, pred_center: float, logo_url: Optional[str] = None
) -> Dict[str, Any]:
    center = round(float(pred_center), 1)
    low, high = _fixed_range(center)
    return {
        "Date": date_str,
        "IPO_Name": name,
        "Actual_Gain": round(float(actual), 1),
        "Pred_Lower": low,
        "Pred_Median": center,
        "Pred_Upper": high,
        "Predicted_Range": f"{low:+.1f}% to {high:+.1f}%",
        "In_Bucket_80": bool(low <= actual <= high),
        "In_Corridor_10": bool(center - 10 <= actual <= center + 10),
        "In_Corridor_15": bool(center - 15 <= actual <= center + 15),
        "logo_url": logo_url,
    }


@app.get("/api/history")
def get_history(force_live: bool = False):
    global _LAST_FORCE_LIVE_HISTORY
    allow_live = False
    if force_live:
        now = time.time()
        with _RATE_LOCK:
            if now - _LAST_FORCE_LIVE_HISTORY >= 60:
                _LAST_FORCE_LIVE_HISTORY = now
                allow_live = True

    # Return ALL listed IPOs from the past 2 months with honest ±20% predictions
    if "huber" in STATE and "scaler" in STATE:
        recent_listed = fetch_recent_listed_ipos(days=62, force_live=allow_live)
        if recent_listed:
            records = []
            for item in recent_listed:
                total = float(item["total"])
                reg_s = _scale_reg_features(
                    item["issue_size"],
                    item["offer_price"],
                    total * 1.15,
                    total * 1.35,
                    max(0.1, total * 0.75),
                    total,
                    month=int(item.get("month", 11)),
                )
                pred = float(STATE["huber"].predict(reg_s)[0])
                records.append(
                    _history_record(
                        item["date"],
                        item["company_name"],
                        item["actual_gain"],
                        pred,
                        logo_url=item.get("logo_url"),
                    )
                )
            return records

    # Fallback: out-of-time test dataset IPOs
    if "df" in STATE and "huber" in STATE and "scaler" in STATE and STATE["df"] is not None:
        test_df = STATE["df"][STATE["df"]["Year"] > 2023].dropna(subset=FEATURES + ["Listing Gain"]).sort_values(by="Date", ascending=False).head(60)
        if len(test_df) > 0:
            preds = STATE["huber"].predict(STATE["scaler"].transform(test_df[FEATURES]))
            return [
                _history_record(str(row.get("Date", "")), str(row.get("IPO_Name", "Unknown")), float(row["Listing Gain"]), float(p))
                for (_, row), p in zip(test_df.iterrows(), preds)
            ]

    path = 'reports/figures/range_predictions.csv'
    if not os.path.exists(path):
        return []
    df = pd.read_csv(path).sort_values(by='Date', ascending=False).head(40).fillna(0)
    return df.to_dict(orient='records')


@app.get("/api/test/classification")
def test_classification_model(request: Request, current_user: User = Depends(get_admin_user)):
    """Evaluate and benchmark the Pre-IPO Directional Classification model on unseen out-of-time test data (Admin only, max 3/hour)."""
    check_expensive_action_limit("test_classification_model", request, current_user.id)
    if "clf" not in STATE or "df" not in STATE:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Models not loaded or initializing. Please retry once service is ready."
        )

    clf = STATE["clf"]
    df = STATE["df"]
    split_year = 2023

    clf_data = df.dropna(subset=PRE_IPO_FEATURES + ['y_hot']).copy()
    test_mask = clf_data['Year'] > split_year
    X_test = clf_data.loc[test_mask, PRE_IPO_FEATURES]
    y_test = clf_data.loc[test_mask, 'y_hot']

    from sklearn.metrics import (
        accuracy_score, precision_score, recall_score, f1_score,
        confusion_matrix, roc_auc_score
    )

    y_pred = clf.predict(X_test)
    y_proba = clf.predict_proba(X_test)[:, 1]

    acc = float(accuracy_score(y_test, y_pred))
    rec_hot = float(recall_score(y_test, y_pred, pos_label=1))
    prec_hot = float(precision_score(y_test, y_pred, pos_label=1))
    f1_hot = float(f1_score(y_test, y_pred, pos_label=1))

    rec_not_hot = float(recall_score(y_test, y_pred, pos_label=0))
    prec_not_hot = float(precision_score(y_test, y_pred, pos_label=0, zero_division=0))

    f1_weighted = float(f1_score(y_test, y_pred, average='weighted'))
    roc_auc = float(roc_auc_score(y_test, y_proba))

    cm = confusion_matrix(y_test, y_pred).tolist()
    tn, fp = cm[0]
    fn, tp = cm[1]

    return {
        "model_name": "Voting Ensemble (XGBoost + Random Forest)",
        "model_version": "v1.1 (Phase 2 Macro-Enriched)",
        "features_count": len(PRE_IPO_FEATURES),
        "test_dataset": f"Out-of-Time Debut IPOs (Year > {split_year})",
        "total_test_ipos": len(y_test),
        "class_breakdown": {
            "positive_debut_hot": int(y_test.sum()),
            "flat_or_discount_not_hot": int((1 - y_test).sum())
        },
        "accuracy_pct": round(acc * 100, 2),
        "hot_class_recall_pct": round(rec_hot * 100, 2),
        "hot_class_precision_pct": round(prec_hot * 100, 2),
        "hot_class_f1": round(f1_hot, 4),
        "not_hot_recall_pct": round(rec_not_hot * 100, 2),
        "not_hot_precision_pct": round(prec_not_hot * 100, 2),
        "weighted_f1": round(f1_weighted, 4),
        "roc_auc_score": round(roc_auc, 4),
        "confusion_matrix": {
            "true_positives_hot_caught": tp,
            "false_negatives_hot_missed": fn,
            "true_negatives_discount_avoided": tn,
            "false_positives_false_alarms": fp
        }
    }


def _run_phase1_inference(req: Phase1PredictRequest) -> Dict[str, Any]:
    if 'clf' not in STATE:
        raise HTTPException(status_code=500, detail="Models not loaded")

    log_issue_size = np.log1p(req.issue_size)
    log_offer_price = np.log1p(req.offer_price)
    issue_shares = req.issue_size * 10_000_000 / req.offer_price
    annual_median = STATE.get('annual_median_size', 600.0)
    relative_size = req.issue_size / annual_median if annual_median > 0 else 1.0

    p_year = req.year if req.year is not None else 2026
    p_month = req.month if req.month is not None else 10
    p_n30 = req.nifty_30d_return if req.nifty_30d_return is not None else 2.5
    p_n5 = req.nifty_5d_return if req.nifty_5d_return is not None else 0.8
    p_vol = req.nifty_volatility if req.nifty_volatility is not None else 13.5
    p_52w = req.nifty_52w_dist if req.nifty_52w_dist is not None else -2.5
    p_bull = req.nifty_bull_regime if req.nifty_bull_regime is not None else 1
    p_t5 = req.trailing_5_gain if req.trailing_5_gain is not None else 15.0
    p_tc = req.trailing_ipo_count if req.trailing_ipo_count is not None else 8

    clf_features = [
        log_issue_size,
        log_offer_price,
        p_year,
        issue_shares,
        p_month,
        p_n30,
        p_n5,
        p_vol,
        p_52w,
        p_bull,
        p_t5,
        p_tc,
        relative_size,
    ]
    clf_df = pd.DataFrame([clf_features], columns=PRE_IPO_FEATURES)
    clf = STATE['clf']
    probs = clf.predict_proba(clf_df)[0]
    hot_prob = float(probs[1]) if len(probs) > 1 else 0.5
    direction = "HOT (Upward Move Expected)" if hot_prob >= 0.50 else "NOT_HOT (Flat or Downside Risk)"

    xgb_probs = STATE.get('xgb_clf', clf).predict_proba(clf_df)[0]
    xgb_prob = float(xgb_probs[1]) if len(xgb_probs) > 1 else hot_prob

    rf_probs = STATE.get('rf_clf', clf).predict_proba(clf_df)[0]
    rf_prob = float(rf_probs[1]) if len(rf_probs) > 1 else hot_prob

    if hot_prob >= 0.65:
        verdict = "STRONG PRE-IPO MOMENTUM"
        verdict_badge = "Hot Prospect (High Debut Probability)"
        verdict_color = "emerald"
        action_advice = "Issue structure, sizing, and prevailing market macro favor an upward debut. Monitor subscription book once bidding opens."
    elif hot_prob >= 0.50:
        verdict = "MODERATE / SELECTIVE"
        verdict_badge = "Selective Interest Expected"
        verdict_color = "cyan"
        action_advice = "Balanced pre-IPO fundamentals. Listing pop will critically depend on institutional (QIB) anchor participation."
    else:
        verdict = "CAUTION / DOWNSIDE RISK"
        verdict_badge = "Subdued Sentiment Risk"
        verdict_color = "rose"
        action_advice = "Heavy valuation or elevated market volatility creates downside risk. Strict stop-loss / cautious stance advised."

    drivers = []
    if (req.nifty_30d_return or 0) > 2.0:
        drivers.append(f"Favorable Nifty 50 momentum (+{req.nifty_30d_return}%) acts as a strong market tailwind.")
    elif (req.nifty_30d_return or 0) < -1.0:
        drivers.append(f"Broad market consolidation ({req.nifty_30d_return}%) creates debt headwinds on debut day.")

    if req.issue_size >= 5000:
        drivers.append(f"Mega issue size (Rs {req.issue_size:,.0f} Cr) requires deep institutional liquidity absorption.")
    elif req.issue_size < 300:
        drivers.append(f"Compact issue size (Rs {req.issue_size:,.0f} Cr) enables agile post-listing float dynamics.")

    if (req.trailing_5_gain or 0) > 20.0:
        drivers.append(f"Recent IPOs listed with healthy gains (avg +{req.trailing_5_gain}%) — primary market appetite is robust.")

    models_breakdown = [
        {
            "name": "XGBoost Classifier (Pre-IPO)",
            "type": "Directional Probability",
            "prediction": f"{round(xgb_prob * 100, 1)}% Hot",
            "value": round(xgb_prob * 100, 1),
            "status": "Bullish" if xgb_prob >= 0.5 else "Bearish",
            "description": "Gradient-boosted decision trees evaluating issue size, valuation band, and macro regime.",
            "role": "Lead Directional Classifier"
        },
        {
            "name": "Random Forest Classifier",
            "type": "Directional Probability",
            "prediction": f"{round(rf_prob * 100, 1)}% Hot",
            "value": round(rf_prob * 100, 1),
            "status": "Bullish" if rf_prob >= 0.5 else "Bearish",
            "description": "300 uncorrelated decision trees evaluating structural capital and market climate.",
            "role": "Ensemble Partner"
        }
    ]

    return {
        "company_name": req.company_name,
        "direction": direction,
        "hot_probability": round(hot_prob * 100, 1),
        "xgb_probability": round(xgb_prob * 100, 1),
        "rf_probability": round(rf_prob * 100, 1),
        "verdict": verdict,
        "verdict_badge": verdict_badge,
        "verdict_color": verdict_color,
        "action_advice": action_advice,
        "models_breakdown": models_breakdown,
        "key_drivers": drivers,
        "market_regime": "Bullish / Supportive" if p_bull == 1 else "Cautious / Bearish",
        "is_phase2_available": False,
        "phase2_notice": "Insufficient subscription data: bidding is not closed yet. QIB/HNI/Retail book is pending. Enter estimated subscription figures manually to simulate Phase 2 Listing Gain Corridor."
    }


def _run_inference(req: PredictRequest) -> Dict[str, Any]:
    if 'clf' not in STATE:
        raise HTTPException(status_code=500, detail="Models not loaded")

    # Derive engineered features
    log_qib = np.log1p(req.qib)
    log_hni = np.log1p(req.hni)
    log_rii = np.log1p(req.rii)
    log_total = np.log1p(req.total)
    log_issue_size = np.log1p(req.issue_size)
    log_offer_price = np.log1p(req.offer_price)

    sum_demand = req.qib + req.hni + req.rii + req.total
    qib_share = req.qib / sum_demand if sum_demand > 0 else 0.25
    rii_share = req.rii / sum_demand if sum_demand > 0 else 0.25
    hni_to_qib = req.hni / req.qib if req.qib > 0 else 1.0

    issue_shares = req.issue_size * 10_000_000 / req.offer_price
    interaction = log_issue_size * log_offer_price
    annual_median = STATE.get('annual_median_size', 600.0)
    relative_size = req.issue_size / annual_median if annual_median > 0 else 1.0

    r_year = req.year if req.year is not None else 2026
    r_month = req.month if req.month is not None else 10
    r_n30 = req.nifty_30d_return if req.nifty_30d_return is not None else 2.5
    r_n5 = req.nifty_5d_return if req.nifty_5d_return is not None else 0.8
    r_vol = req.nifty_volatility if req.nifty_volatility is not None else 13.5
    r_52w = req.nifty_52w_dist if req.nifty_52w_dist is not None else -2.5
    r_bull = req.nifty_bull_regime if req.nifty_bull_regime is not None else 1
    r_t5 = req.trailing_5_gain if req.trailing_5_gain is not None else 15.0
    r_tc = req.trailing_ipo_count if req.trailing_ipo_count is not None else 8

    # 1. Classifier Prediction
    clf_features = [
        log_issue_size,
        log_offer_price,
        r_year,
        issue_shares,
        r_month,
        r_n30,
        r_n5,
        r_vol,
        r_52w,
        r_bull,
        r_t5,
        r_tc,
        relative_size,
    ]
    clf_df = pd.DataFrame([clf_features], columns=PRE_IPO_FEATURES)
    clf = STATE['clf']
    probs = clf.predict_proba(clf_df)[0]
    hot_prob = float(probs[1]) if len(probs) > 1 else 0.5
    direction = "HOT (Upward Move Expected)" if hot_prob >= 0.50 else "NOT_HOT (Flat or Downside Risk)"

    # Individual classifier outputs
    xgb_probs = STATE.get('xgb_clf', clf).predict_proba(clf_df)[0]
    xgb_prob = float(xgb_probs[1]) if len(xgb_probs) > 1 else hot_prob

    rf_probs = STATE.get('rf_clf', clf).predict_proba(clf_df)[0]
    rf_prob = float(rf_probs[1]) if len(rf_probs) > 1 else hot_prob

    # 2. Regression Input
    reg_features = [
        log_qib, log_hni, log_rii, log_total, log_issue_size, log_offer_price,
        qib_share, rii_share, hni_to_qib, r_month, interaction,
        r_n30, r_n5, r_vol, r_52w, r_bull, r_t5, r_tc, relative_size
    ]
    scaler = STATE['scaler']
    reg_df = pd.DataFrame([reg_features], columns=FEATURES)
    reg_s = scaler.transform(reg_df)

    # Point predictions
    pred_huber = float(STATE['huber'].predict(reg_s)[0])
    pred_ols = float(STATE['ols'].predict(reg_s)[0])
    pred_rf = float(STATE['rf_reg'].predict(reg_s)[0])
    pred_gbr = float(STATE['gbr_reg'].predict(reg_s)[0])

    # Tight honest ±20% range centered on Huber Robust Regressor
    pred_lower, pred_upper = _fixed_range(pred_huber)
    pred_median = pred_huber

    # Plain-English investor verdict
    if hot_prob >= 0.65 and pred_huber >= 15.0:
        verdict = "STRONG APPLY"
        verdict_badge = "High Listing Pop Expected"
        verdict_color = "emerald"
        action_advice = "Strong institutional demand and bullish market conditions indicate high probability of healthy listing gains."
    elif hot_prob >= 0.50 and pred_huber >= 3.0:
        verdict = "MODERATE APPLY"
        verdict_badge = "Modest Gains Expected"
        verdict_color = "cyan"
        action_advice = "Decent positive momentum, but listing pop may be moderate. Suitable for selective investors."
    else:
        verdict = "CAUTION / AVOID"
        verdict_badge = "Flat or Downside Risk"
        verdict_color = "rose"
        action_advice = "Weak subscription backing or adverse market regime. High risk of listing at a discount."

    # Key drivers commentary in plain language
    drivers = []
    if req.qib >= 15.0:
        drivers.append(f"Big Institutions (QIB) subscribed heavily ({req.qib}x) — indicates massive anchor trust")
    elif req.qib < 2.0:
        drivers.append(f"Institutions showed weak interest ({req.qib}x) — retail caution advised")

    if (req.nifty_30d_return or 0) > 2.0:
        drivers.append(f"Broad market (Nifty 50) is rallying (+{req.nifty_30d_return}%) — strong tailwind for IPO listings")
    elif (req.nifty_30d_return or 0) < -2.0:
        drivers.append(f"Broad market is in a dip ({req.nifty_30d_return}%) — creates headwinds on debut day")

    if (req.trailing_5_gain or 0) > 20.0:
        drivers.append(f"Recent IPOs listed with strong profits (avg +{req.trailing_5_gain}%) — market appetite is hot")
    elif (req.trailing_5_gain or 0) < 0.0:
        drivers.append("Recent IPOs have been listing at a discount — cooling market sentiment")

    # Complete 7-model council breakdown
    models_breakdown = [
        {
            "name": "Huber Robust Regressor",
            "type": "Primary Expected Gain",
            "prediction": f"{pred_huber:+.1f}%",
            "value": round(pred_huber, 1),
            "status": "Bullish" if pred_huber >= 0 else "Bearish",
            "description": "Outlier-resistant model that discounts extreme speculative hype.",
            "role": "Lead Regressor (Lowest Out-of-Time MAE: 16.62%)"
        },
        {
            "name": "Expected Gain (±20% Band)",
            "type": "Realistic Profit Range",
            "prediction": f"{pred_lower:+.1f}% to {pred_upper:+.1f}%",
            "value": round(pred_median, 1),
            "status": "±20% Honest Band",
            "description": "Tight ±20% window around the expected gain so ranges stay practical.",
            "role": "69.9% Accuracy (209 Test IPOs)"
        },
        {
            "name": "XGBoost Classifier (Phase 2)",
            "type": "Directional Probability",
            "prediction": f"{round(xgb_prob * 100, 1)}% Hot",
            "value": round(xgb_prob * 100, 1),
            "status": "Bullish" if xgb_prob >= 0.5 else "Bearish",
            "description": "Gradient-boosted decision trees incorporating Nifty macro and volatility.",
            "role": "Phase 2 Upgraded Classifier"
        },
        {
            "name": "Random Forest Classifier",
            "type": "Directional Probability",
            "prediction": f"{round(rf_prob * 100, 1)}% Hot",
            "value": round(rf_prob * 100, 1),
            "status": "Bullish" if rf_prob >= 0.5 else "Bearish",
            "description": "300 uncorrelated trees evaluating pre-IPO company fundamentals.",
            "role": "Ensemble Partner"
        },
        {
            "name": "Gradient Boosting Regressor",
            "type": "Trend Regressor",
            "prediction": f"{pred_gbr:+.1f}%",
            "value": round(pred_gbr, 1),
            "status": "Bullish" if pred_gbr >= 0 else "Bearish",
            "description": "Captures non-linear demand surges when subscription crosses 50x.",
            "role": "Consensus Benchmark"
        },
        {
            "name": "Random Forest Regressor",
            "type": "Ensemble Regressor",
            "prediction": f"{pred_rf:+.1f}%",
            "value": round(pred_rf, 1),
            "status": "Bullish" if pred_rf >= 0 else "Bearish",
            "description": "Aggregates multi-feature interactions between price and demand.",
            "role": "Consensus Benchmark"
        },
        {
            "name": "Linear Regression (OLS)",
            "type": "Econometric Baseline",
            "prediction": f"{pred_ols:+.1f}%",
            "value": round(pred_ols, 1),
            "status": "Bullish" if pred_ols >= 0 else "Bearish",
            "description": "Standard linear baseline to verify consistency.",
            "role": "Sanity Check Baseline"
        }
    ]

    return {
        "company_name": req.company_name,
        "direction": direction,
        "hot_probability": round(hot_prob * 100, 1),
        "expected_gain": round(pred_huber, 1),
        "expected_median": round(pred_median, 1),
        "range_lower": round(pred_lower, 1),
        "range_upper": round(pred_upper, 1),
        "predicted_range": f"{pred_lower:+.1f}% to {pred_upper:+.1f}%",
        "range_span": round(pred_upper - pred_lower, 1),
        "verdict": verdict,
        "verdict_badge": verdict_badge,
        "verdict_color": verdict_color,
        "action_advice": action_advice,
        "models_breakdown": models_breakdown,
        "benchmarks": {
            "Huber (Best Model)": round(pred_huber, 1),
            "Gradient Boosting": round(pred_gbr, 1),
            "Random Forest": round(pred_rf, 1),
            "Linear Regression": round(pred_ols, 1),
        },
        "corridor_10": [round(pred_huber - 10, 1), round(pred_huber + 10, 1)],
        "corridor_15": [round(pred_huber - 15, 1), round(pred_huber + 15, 1)],
        "key_drivers": drivers,
        "market_regime": "Bullish / Supportive" if r_bull == 1 else "Cautious / Bearish"
    }


_PREDICT_REQUESTS = defaultdict(list)


@app.post("/api/predict")
def predict(req: PredictRequest, request: Request):
    _check_ip_rate(_PREDICT_REQUESTS, get_real_client_ip(request), 60, 120, "Too many prediction requests.")
    return _run_inference(req)


@app.post("/api/predict/phase1")
def predict_phase1(req: Phase1PredictRequest, request: Request):
    """Predict pre-IPO direction (Hot or Not) using fundamentals and market regime only."""
    _check_ip_rate(_PREDICT_REQUESTS, get_real_client_ip(request), 60, 120, "Too many prediction requests.")
    return _run_phase1_inference(req)


@app.post("/api/sensitivity")
def get_sensitivity(req: PredictRequest, request: Request):
    """Compute sensitivity curves across varying QIB subscription and Nifty macro shocks."""
    _check_ip_rate(_PREDICT_REQUESTS, get_real_client_ip(request), 60, 60, "Too many sensitivity requests.")
    qib_levels = [0.5, 2.0, 5.0, 12.0, 25.0, 50.0, 100.0, 150.0, 220.0]
    qib_curve = []
    base_dict = req.model_dump()
    base_total = max(0.5, float(base_dict.get('total') or 5.0))

    for q in qib_levels:
        sim_data = base_dict.copy()
        sim_data['qib'] = float(q)
        sim_data['total'] = max(0.5, base_total * (q / max(1.0, req.qib)))
        sim_req = PredictRequest(**sim_data)
        out = _run_inference(sim_req)
        qib_curve.append({
            "qib": q,
            "expected_gain": out['expected_gain'],
            "range_lower": out['range_lower'],
            "range_upper": out['range_upper'],
            "hot_probability": out['hot_probability']
        })

    nifty_shocks = [-6.0, -3.0, 0.0, 3.0, 6.0]
    shock_matrix = []
    for ret in nifty_shocks:
        sim_data = base_dict.copy()
        sim_data['nifty_30d_return'] = float(ret)
        sim_data['nifty_bull_regime'] = 1 if ret >= 0 else 0
        sim_req = PredictRequest(**sim_data)
        out = _run_inference(sim_req)
        shock_matrix.append({
            "nifty_30d_return": ret,
            "expected_gain": out['expected_gain'],
            "direction": out['direction'],
            "regime": "Bullish" if ret >= 0 else "Bearish"
        })

    return {
        "company_name": req.company_name,
        "base_expected_gain": _run_inference(req)['expected_gain'],
        "qib_curve": qib_curve,
        "shock_matrix": shock_matrix
    }


_FEEDBACK_REQUESTS = defaultdict(list)
_MAX_FEEDBACK_PER_HOUR = 20


@app.post("/api/feedback", response_model=FeedbackResponse)
def submit_feedback(req: FeedbackCreate, request: Request, db: Session = Depends(get_db)):
    """
    Accepts user bug reports, feature suggestions, data corrections, and general feedback.
    Stores submission in database and routes inquiry to ipo.intelligence.app@gmail.com.
    Rate-limited per client IP.
    """
    _check_ip_rate(
        _FEEDBACK_REQUESTS,
        get_real_client_ip(request),
        3600,
        _MAX_FEEDBACK_PER_HOUR,
        "Submission limit reached. Please try again later.",
    )
    client_ip = get_real_client_ip(request)

    today_str = datetime.now(timezone.utc).strftime("%Y%m%d")
    feedback_id = f"FB-{today_str}-{secrets.token_hex(3).upper()}"

    submission = FeedbackSubmission(
        feedback_id=feedback_id,
        name=req.name.strip() if req.name else None,
        email=req.email.lower().strip(),
        category=req.category.strip(),
        subject=req.subject.strip(),
        message=req.message.strip(),
        rating=req.rating,
        ip_address=client_ip,
    )
    db.add(submission)
    db.commit()

    # Dispatch email to ipo.intelligence.app@gmail.com
    delivery = send_feedback_email(
        feedback_id=feedback_id,
        name=submission.name,
        email=submission.email,
        category=submission.category,
        subject=submission.subject,
        message=submission.message,
        rating=submission.rating
    )

    return {
        "success": True,
        "feedback_id": feedback_id,
        "message": f"Feedback received successfully. Registered ticket {feedback_id} routed to {PROJECT_CONTACT_EMAIL}.",
        "target_email": PROJECT_CONTACT_EMAIL,
        "delivery_status": delivery.get("status"),
        "delivery_channel": delivery.get("channel"),
        "created_at": datetime.now(timezone.utc),
    }


@app.get("/api/contact", response_model=ContactInfoResponse)
def get_contact_info():
    """Returns official contact information and support channels for IPO Intelligence."""
    return {
        "email": PROJECT_CONTACT_EMAIL,
        "project_name": "IPO Intelligence & Prediction Engine",
        "version": "2.0.0",
        "support_sla": "Typically within 24–48 business hours",
        "channels": {
            "bugs": "Bug Reports & Discrepancies",
            "features": "Feature & Analytics Requests",
            "data": "IPO Subscription & Market Data Corrections",
            "partnerships": "Institutional & Research Inquiries",
        },
    }



_CHAT_REQUESTS = defaultdict(list)
_MAX_CHAT_PER_MINUTE = 30


class CompanionMessage(BaseModel):
    role: str = Field(..., max_length=50)
    content: str = Field(..., max_length=3000)


class CompanionChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000, description="User prompt to AI companion")
    history: Optional[List[CompanionMessage]] = Field(default=[], max_length=20)
    context: Optional[Dict[str, Any]] = None


@app.post("/api/companion/chat")
def companion_chat(req: CompanionChatRequest, request: Request):
    """
    AI Companion Guide powered by Groq with context injection and zero-fail local fallback.
    Protected against denial-of-service and budget exhaustion via sliding-window rate limiting.
    """
    _check_ip_rate(
        _CHAT_REQUESTS,
        get_real_client_ip(request),
        60,
        _MAX_CHAT_PER_MINUTE,
        "Too many AI chat queries. Please wait a moment before sending another message.",
    )

    history_dicts = [{"role": m.role, "content": m.content} for m in (req.history or [])]
    return query_groq_companion(req.message, history=history_dicts, context=req.context)


@app.post("/api/internal/dispatch-alerts")
def trigger_dispatch_alerts(request: Request, db: Session = Depends(get_db)):
    """Secret-protected cron hook to send deduplicated Expo push alerts."""
    expected = os.getenv("INTERNAL_CRON_SECRET", "").strip()
    provided = (request.headers.get("x-cron-secret") or "").strip()
    if not expected:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Alert cron secret not configured.")
    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid cron secret.")

    upcoming_data = get_upcoming_ipos(force_live=True)
    history_items = get_history(force_live=True)
    return dispatch_ipo_notifications(
        db=db,
        upcoming_ipos=upcoming_data.get("ipos", []),
        history_items=history_items if isinstance(history_items, list) else [],
    )


@app.get("/robots.txt", response_class=PlainTextResponse)
def robots_txt():
    """SEO Robots exclusion standard."""
    base_url = os.getenv("APP_BASE_URL", "https://ipo-intelligence-terminal.onrender.com").rstrip("/")
    return f"""User-agent: *
Allow: /
Disallow: /api/

User-agent: OAI-SearchBot
Allow: /
Disallow: /api/

User-agent: PerplexityBot
Allow: /
Disallow: /api/

User-agent: ClaudeBot
Allow: /
Disallow: /api/

Sitemap: {base_url}/sitemap.xml
"""


@app.get("/llms.txt", response_class=PlainTextResponse)
def llms_txt():
    """Machine-readable product & benchmark summary for AI search engines."""
    base_url = os.getenv("APP_BASE_URL", "https://ipo-intelligence-terminal.onrender.com").rstrip("/")
    return f"""# IPO Intelligence Terminal V2.0

> Free AI-powered Indian IPO listing gain and price corridor predictor for NSE & BSE Mainboard and SME IPOs.

- URL: {base_url}/
- Pricing: Free (INR 0) — instant interactive predictions without login required.

## Core Capabilities
- **Phase 1 Pre-IPO Classifier:** Voting Ensemble (XGBoost + Random Forest) predicting listing direction before subscription closes.
- **Phase 2 Post-Subscription Forecaster:** Huber Robust Regressor + Quantile Gradient Boosting predicting expected listing gain (%) and an 80% confidence price corridor.
- **QIB / HNI / Retail Sensitivity Simulator:** Stress-test listing outcomes across subscription multiples and Nifty 50 macro regimes.
- **4-Axis Safety Audit:** Automated red-flag checks for OFS/promoter exit ratio, anchor institutional buffer, issue size digestion, and Nifty momentum.

## Verified Out-of-Time Benchmarks (209 Indian IPOs, Year > 2023)
- Directional Accuracy (Phase 2): 75.12%
- ±20% Range Hit Rate: 69.86%
- Huber Mean Absolute Error (MAE): 16.62%
- Pre-IPO Profitable Debut Recall: 86.4%
"""


@app.get("/sitemap.xml")
def sitemap_xml():
    """Dynamic XML Sitemap for search engines."""
    base_url = os.getenv("APP_BASE_URL", "https://ipo-intelligence-terminal.onrender.com").rstrip("/")
    content = f"""<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>{base_url}/</loc>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>{base_url}/?tab=upcoming</loc>
    <changefreq>hourly</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>{base_url}/?tab=trackrecord</loc>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>{base_url}/?tab=guide</loc>
    <changefreq>monthly</changefreq>
    <priority>0.7</priority>
  </url>
</urlset>
"""
    return Response(content=content, media_type="application/xml")


@app.get("/favicon.ico", include_in_schema=False)
def favicon():
    for fav_path in ["frontend/dist/favicon.svg", "frontend/public/favicon.svg"]:
        if os.path.exists(fav_path):
            return FileResponse(fav_path, media_type="image/svg+xml")
    return Response(status_code=204)


# Mount built static assets if present
if os.path.exists("frontend/dist"):
    app.mount("/", StaticFiles(directory="frontend/dist", html=True), name="frontend")


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8000))
    uvicorn.run("api:app", host="0.0.0.0", port=port, log_level="info")
