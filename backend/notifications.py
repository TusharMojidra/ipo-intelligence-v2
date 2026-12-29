"""Expo Push Notification Dispatcher for IPO Lifecycle Events."""
import datetime
import logging
import os
from typing import Any, Dict, List, Optional, Tuple

import httpx
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.models import PushDevice, SentNotificationLog, UserWatchlist

logger = logging.getLogger("push_notifications")
EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send"


def _event_candidates(
    upcoming_ipos: List[Dict[str, Any]],
    history_items: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    candidates: List[Dict[str, Any]] = []
    today = datetime.date.today()
    recent_cutoff = (today - datetime.timedelta(days=2)).isoformat()

    for ipo in upcoming_ipos or []:
        name = str(ipo.get("company_name") or "").strip()
        if not name:
            continue
        key = str(ipo.get("id") or name.lower()).strip()[:120]
        category = str(ipo.get("category") or "Mainboard")
        status = str(ipo.get("status") or "")

        if status == "Bidding Open":
            size = int(round(float(ipo.get("issue_size") or 0)))
            band = str(ipo.get("price_band") or f"₹{int(float(ipo.get('offer_price') or 0))}")
            candidates.append({
                "ipo_key": key,
                "event_type": "open",
                "company_name": name,
                "category": category,
                "title": f"IPO Open: {name}",
                "body": f"{category} • {band} (₹{size} Cr). Tap to check 4-point safety.",
            })

        if ipo.get("is_phase2_available") and ipo.get("predicted_gain") is not None:
            gain = float(ipo["predicted_gain"])
            rng = ipo.get("predicted_range") or "±20% band"
            tot = float(ipo.get("total") or 0)
            candidates.append({
                "ipo_key": key,
                "event_type": "gain_ready",
                "company_name": name,
                "category": category,
                "title": f"Est. Gain Ready: {name}",
                "body": f"{gain:+.1f}% ({rng}) from {tot:.1f}x final demand.",
            })

    for item in history_items or []:
        dt = str(item.get("Date") or "")
        name = str(item.get("IPO_Name") or "").strip()
        if not name or dt < recent_cutoff:
            continue
        gain = float(item.get("Actual_Gain") or 0.0)
        key = f"{name.lower().strip()[:100]}:{dt}"[:120]
        candidates.append({
            "ipo_key": key,
            "event_type": "listed",
            "company_name": name,
            "category": "Mainboard",
            "title": f"Listed: {name}",
            "body": f"Debuted at {gain:+.1f}%. Open Track Record to see ±20% accuracy.",
        })

    return candidates


def dispatch_ipo_notifications(
    db: Session,
    upcoming_ipos: List[Dict[str, Any]],
    history_items: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """Send deduplicated Expo push alerts for new IPO opens, Est. Gain unlocks, and recent listings."""
    candidates = _event_candidates(upcoming_ipos, history_items)
    if not candidates:
        return {"events_checked": 0, "events_new": 0, "messages_queued": 0}

    already_sent = {
        (row.ipo_key, row.event_type)
        for row in db.query(SentNotificationLog).all()
    }
    fresh_events = [c for c in candidates if (c["ipo_key"], c["event_type"]) not in already_sent]
    if not fresh_events:
        return {"events_checked": len(candidates), "events_new": 0, "messages_queued": 0}

    devices = db.query(PushDevice).all()
    watchlist_by_user: Dict[int, set] = {}
    if devices:
        for row in db.query(UserWatchlist).all():
            watchlist_by_user.setdefault(row.user_id, set()).add(row.company_name.lower().strip())

    messages: List[Dict[str, Any]] = []
    for ev in fresh_events:
        ev_type = ev["event_type"]
        cname_low = ev["company_name"].lower().strip()
        is_mainboard = "sme" not in ev["category"].lower()

        for dev in devices:
            if ev_type == "open" and not dev.notify_open:
                continue
            if ev_type == "gain_ready" and not dev.notify_gain:
                continue
            if ev_type == "listed" and not dev.notify_listing:
                continue

            if dev.scope == "mainboard" and not is_mainboard:
                continue
            if dev.scope == "watchlist" and cname_low not in watchlist_by_user.get(dev.user_id, set()):
                continue

            messages.append({
                "to": dev.expo_push_token,
                "sound": "default",
                "channelId": "ipo-alerts",
                "title": ev["title"],
                "body": ev["body"],
                "data": {
                    "company_name": ev["company_name"],
                    "event_type": ev_type,
                },
            })

    sent_count = 0
    invalid_tokens: set[str] = set()
    if messages and not os.getenv("DISABLE_REMOTE_PUSH"):
        for i in range(0, len(messages), 100):
            batch = messages[i : i + 100]
            try:
                resp = httpx.post(
                    EXPO_PUSH_URL,
                    json=batch,
                    headers={"Content-Type": "application/json", "Accept": "application/json"},
                    timeout=10.0,
                )
                if resp.status_code == 200:
                    sent_count += len(batch)
                    tickets = (resp.json() or {}).get("data") or []
                    for msg, ticket in zip(batch, tickets):
                        if (
                            isinstance(ticket, dict)
                            and ticket.get("status") == "error"
                            and (ticket.get("details") or {}).get("error") == "DeviceNotRegistered"
                        ):
                            invalid_tokens.add(msg["to"])
            except Exception as e:
                logger.warning(f"Expo push batch error: {e}")
    else:
        sent_count = len(messages)

    if invalid_tokens:
        db.query(PushDevice).filter(PushDevice.expo_push_token.in_(list(invalid_tokens))).delete(
            synchronize_session=False
        )

    for ev in fresh_events:
        db.add(SentNotificationLog(ipo_key=ev["ipo_key"], event_type=ev["event_type"]))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()

    return {
        "events_checked": len(candidates),
        "events_new": len(fresh_events),
        "messages_queued": sent_count,
        "pruned_tokens": len(invalid_tokens),
    }
