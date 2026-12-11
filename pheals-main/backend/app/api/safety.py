import hmac
import html
import json
import os
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from uuid import UUID

import httpx
import psycopg
from dotenv import load_dotenv
from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Query, status
from psycopg.rows import dict_row
from pydantic import BaseModel, Field, field_validator

from app.api.auth import CurrentUser, get_current_user

ROOT_ENV = Path(__file__).resolve().parents[3] / ".env"
BACKEND_ENV = Path(__file__).resolve().parents[2] / ".env"
load_dotenv(dotenv_path=ROOT_ENV if ROOT_ENV.exists() else BACKEND_ENV)

DATABASE_URL = os.getenv("SUPABASE_DB_URL") or os.getenv("DATABASE_URL") or ""
ENVIRONMENT = (os.getenv("ENVIRONMENT") or os.getenv("APP_ENV") or "development").strip().lower()
FRONTEND_URL = (
    os.getenv("FRONTEND_URL") or os.getenv("EXPO_PUBLIC_WEB_URL") or "http://localhost:5173"
).strip().rstrip("/")

if ENVIRONMENT in ("production", "prod") and ("localhost" in FRONTEND_URL or "127.0.0.1" in FRONTEND_URL):
    print(f"[safety] WARNING: FRONTEND_URL is set to '{FRONTEND_URL}' in production; SOS links will be unreachable.")

RESEND_API_KEY = (os.getenv("RESEND_API_KEY") or "").strip()
SAFETY_FROM_EMAIL = (os.getenv("SAFETY_FROM_EMAIL") or "Pheals Safety <safety@pheals.ca>").strip()

TWILIO_ACCOUNT_SID = (os.getenv("TWILIO_ACCOUNT_SID") or "").strip()
TWILIO_AUTH_TOKEN = (os.getenv("TWILIO_AUTH_TOKEN") or "").strip()
TWILIO_FROM_NUMBER = (os.getenv("TWILIO_FROM_NUMBER") or "").strip()

SAFETY_CRON_SECRET = (os.getenv("SAFETY_CRON_SECRET") or "").strip()
SAFETY_CRON_HEARTBEAT_URL = (os.getenv("SAFETY_CRON_HEARTBEAT_URL") or "").strip()

MAX_SAVED_CONTACTS = 5
SOS_DEDUP_WINDOW_SECONDS = 300
OUTBOX_LEASE_SECONDS = 180
OUTBOX_DRAIN_BUDGET_SECONDS = 45.0
OUTBOX_MAX_ATTEMPTS = 5
FAST_RETRY_DELAYS = (0.0, 1.5)
EMERGENCY_DISCLAIMER_TEXT = (
    "IMPORTANT: Pheals does NOT contact 911 or emergency services. "
    "If you believe they are in immediate danger, call 911 right away."
)

router = APIRouter(prefix="/safety", tags=["Safety Share"])


def _has_twilio_config() -> bool:
    return bool(TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN and TWILIO_FROM_NUMBER)


def _clean_email(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    cleaned = value.strip().lower()
    if not cleaned:
        return None
    if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", cleaned):
        raise ValueError("Please enter a valid email address.")
    return cleaned


def _normalize_e164(phone: Optional[str]) -> Optional[str]:
    if not phone:
        return None
    cleaned = phone.strip()
    digits = re.sub(r"\D", "", cleaned)
    if cleaned.startswith("+") and 8 <= len(digits) <= 15:
        return f"+{digits}"
    if len(digits) == 10:
        return f"+1{digits}"
    if len(digits) == 11 and digits.startswith("1"):
        return f"+{digits}"
    return None


def _clean_phone(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    e164 = _normalize_e164(cleaned)
    if not e164:
        raise ValueError(
            "Enter a 10-digit North American phone number (e.g. 403-555-1234) "
            "or an international number starting with + (e.g. +447911123456)."
        )
    return e164


def _post_resend_email(
    to_email: str,
    subject: str,
    text_body: str,
    html_body: str,
    idempotency_key: str,
    log_tag: str,
) -> Tuple[bool, bool, Optional[str]]:
    if not RESEND_API_KEY or not to_email:
        return False, False, "Resend not configured or missing recipient."

    headers = {
        "Authorization": f"Bearer {RESEND_API_KEY}",
        "Content-Type": "application/json",
        "Idempotency-Key": idempotency_key[:256],
    }
    payload = {
        "from": SAFETY_FROM_EMAIL,
        "to": [to_email],
        "subject": subject,
        "text": text_body,
        "html": html_body,
    }

    last_err = None
    for attempt, delay in enumerate(FAST_RETRY_DELAYS, start=1):
        if delay > 0:
            time.sleep(delay)
        try:
            resp = httpx.post(
                "https://api.resend.com/emails",
                headers=headers,
                json=payload,
                timeout=10.0,
            )
            if 200 <= resp.status_code < 300:
                return True, False, None
            last_err = f"Resend {resp.status_code}: {resp.text[:200]}"
            print(f"[{log_tag}] Attempt {attempt}: {last_err}")
            if resp.status_code < 500 and resp.status_code not in (409, 429):
                return False, False, last_err
        except Exception as exc:
            last_err = str(exc)
            print(f"[{log_tag}] Attempt {attempt}: Delivery error: {exc}")
    return False, True, last_err


def _post_twilio_sms(to_phone: str, body: str, log_tag: str) -> Tuple[bool, bool, Optional[str]]:
    if not _has_twilio_config():
        return False, False, "Twilio not configured."
    e164 = _normalize_e164(to_phone)
    if not e164:
        return False, False, "Invalid E.164 phone number."

    url = f"https://api.twilio.com/2010-04-01/Accounts/{TWILIO_ACCOUNT_SID}/Messages.json"
    last_err = None
    for attempt, delay in enumerate(FAST_RETRY_DELAYS, start=1):
        if delay > 0:
            time.sleep(delay)
        try:
            resp = httpx.post(
                url,
                auth=(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN),
                data={
                    "From": TWILIO_FROM_NUMBER,
                    "To": e164,
                    "Body": body[:1500],
                },
                timeout=10.0,
            )
            if 200 <= resp.status_code < 300:
                return True, False, None
            last_err = f"Twilio {resp.status_code}: {resp.text[:200]}"
            print(f"[{log_tag}] Attempt {attempt}: {last_err}")
            if resp.status_code < 500 and resp.status_code != 429:
                return False, False, last_err
        except Exception as exc:
            last_err = str(exc)
            print(f"[{log_tag}] Attempt {attempt}: Delivery error: {exc}")
    return False, True, last_err


def _send_sos_email(
    to_email: str,
    contact_name: str,
    attendee_name: str,
    event_title: str,
    venue_name: str,
    share_url: str,
    note: Optional[str],
    idempotency_key: str,
) -> Tuple[bool, bool, Optional[str]]:
    safe_contact = html.escape(contact_name)
    safe_attendee = html.escape(attendee_name)
    safe_event = html.escape(event_title)
    safe_venue = html.escape(venue_name)
    safe_url = html.escape(share_url)
    note_html = (
        f'<p style="margin:12px 0;padding:12px;background:#FFF1F2;border-left:4px solid #E11D48;color:#111;">'
        f'<strong>Note from {safe_attendee}:</strong> {html.escape(note)}</p>'
        if note
        else ""
    )

    text_body = (
        f"SOS ALERT from {attendee_name} on Pheals\n\n"
        f"Hi {contact_name},\n"
        f"{attendee_name} triggered an SOS alert while attending {event_title} ({venue_name}).\n"
        + (f"Note: {note}\n" if note else "")
        + f"\nLive status & venue details: {share_url}\n\n"
        f"Please reach out to them immediately.\n"
        f"{EMERGENCY_DISCLAIMER_TEXT}"
    )

    html_body = f"""
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:20px;color:#18181B;">
      <div style="background:#E11D48;color:#FFFFFF;padding:14px 18px;border-radius:10px;font-weight:bold;font-size:16px;">
        SOS Alert: {safe_attendee} needs help
      </div>
      <p style="margin-top:16px;">Hi {safe_contact},</p>
      <p><strong>{safe_attendee}</strong> triggered a live SOS alert while attending <strong>{safe_event}</strong> at <strong>{safe_venue}</strong>.</p>
      {note_html}
      <p style="margin:20px 0;">
        <a href="{safe_url}" style="display:inline-block;background:#5B2C4A;color:#FFFFFF;text-decoration:none;padding:12px 20px;border-radius:999px;font-weight:bold;">
          Open Live Safety Status
        </a>
      </p>
      <p style="font-size:12px;color:#71717A;">Please call or text {safe_attendee} immediately.</p>
      <p style="font-size:12px;color:#B91C1C;font-weight:bold;">{html.escape(EMERGENCY_DISCLAIMER_TEXT)}</p>
    </div>
    """

    return _post_resend_email(
        to_email=to_email,
        subject=f"SOS Alert from {attendee_name} — {event_title}",
        text_body=text_body,
        html_body=html_body,
        idempotency_key=idempotency_key,
        log_tag="safety.sos.email",
    )


def _send_sos_sms(
    to_phone: str,
    attendee_name: str,
    event_title: str,
    venue_name: str,
    share_url: str,
    note: Optional[str],
) -> Tuple[bool, bool, Optional[str]]:
    body = (
        f"PHEALS SOS ALERT: {attendee_name} needs help at {event_title} ({venue_name})."
        + (f' Note: "{note}"' if note else "")
        + f" Live status: {share_url}. Pheals does NOT contact 911 — call 911 if in immediate danger."
    )
    return _post_twilio_sms(to_phone, body, "safety.sos.sms")


def _send_sos_cleared_email(
    to_email: str,
    contact_name: str,
    attendee_name: str,
    event_title: str,
    venue_name: str,
    share_url: str,
    note: Optional[str],
    confirmed_safe: bool,
    idempotency_key: str,
) -> Tuple[bool, bool, Optional[str]]:
    safe_contact = html.escape(contact_name)
    safe_attendee = html.escape(attendee_name)
    safe_event = html.escape(event_title)
    safe_venue = html.escape(venue_name)
    safe_url = html.escape(share_url)
    action_text = (
        f"{attendee_name} cleared their SOS alert and confirmed they are home safe"
        if confirmed_safe
        else f"{attendee_name} cleared their SOS alert"
    )
    note_html = (
        f'<p style="margin:12px 0;padding:12px;background:#F0FDF4;border-left:4px solid #16A34A;color:#111;">'
        f'<strong>Note from {safe_attendee}:</strong> {html.escape(note)}</p>'
        if note
        else ""
    )

    text_body = (
        f"SOS UPDATE from {attendee_name} on Pheals\n\n"
        f"Hi {contact_name},\n"
        f"{action_text} for {event_title} ({venue_name}).\n"
        + (f"Note: {note}\n" if note else "")
        + f"\nSafety status link: {share_url}\n\n"
        f"If you have any doubts, please check in with {attendee_name} directly.\n"
        f"{EMERGENCY_DISCLAIMER_TEXT}"
    )

    html_body = f"""
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:20px;color:#18181B;">
      <div style="background:#16A34A;color:#FFFFFF;padding:14px 18px;border-radius:10px;font-weight:bold;font-size:16px;">
        SOS Cleared: {safe_attendee}
      </div>
      <p style="margin-top:16px;">Hi {safe_contact},</p>
      <p>{html.escape(action_text)} for <strong>{safe_event}</strong> at <strong>{safe_venue}</strong>.</p>
      {note_html}
      <p style="margin:20px 0;">
        <a href="{safe_url}" style="display:inline-block;background:#5B2C4A;color:#FFFFFF;text-decoration:none;padding:12px 20px;border-radius:999px;font-weight:bold;">
          View Safety Status
        </a>
      </p>
      <p style="font-size:12px;color:#71717A;">If anything feels off, please call or text {safe_attendee} directly to confirm they are okay.</p>
      <p style="font-size:12px;color:#71717A;">{html.escape(EMERGENCY_DISCLAIMER_TEXT)}</p>
    </div>
    """

    return _post_resend_email(
        to_email=to_email,
        subject=f"SOS Cleared: {attendee_name} — {event_title}",
        text_body=text_body,
        html_body=html_body,
        idempotency_key=idempotency_key,
        log_tag="safety.sos_cleared.email",
    )


def _send_sos_cleared_sms(
    to_phone: str,
    attendee_name: str,
    event_title: str,
    venue_name: str,
    share_url: str,
    note: Optional[str],
    confirmed_safe: bool,
) -> Tuple[bool, bool, Optional[str]]:
    action_text = (
        f"{attendee_name} cleared their SOS and confirmed home safe"
        if confirmed_safe
        else f"{attendee_name} cleared their SOS alert"
    )
    body = (
        f"PHEALS SAFETY UPDATE: {action_text} for {event_title} ({venue_name})."
        + (f' Note: "{note}"' if note else "")
        + f" Status: {share_url}. If unsure, check in with them directly."
    )
    return _post_twilio_sms(to_phone, body, "safety.sos_cleared.sms")


def _send_overdue_email(
    to_email: str,
    contact_name: str,
    attendee_name: str,
    event_title: str,
    venue_name: str,
    share_url: str,
    idempotency_key: str,
) -> Tuple[bool, bool, Optional[str]]:
    safe_contact = html.escape(contact_name)
    safe_attendee = html.escape(attendee_name)
    safe_event = html.escape(event_title)
    safe_venue = html.escape(venue_name)
    safe_url = html.escape(share_url)

    text_body = (
        f"MISSED CHECK-IN ALERT from Pheals\n\n"
        f"Hi {contact_name},\n"
        f"{attendee_name} missed their scheduled safety check-in for {event_title} ({venue_name}).\n\n"
        f"View live safety status & venue details: {share_url}\n\n"
        f"Please check in with {attendee_name} to make sure they made it home safely.\n"
        f"{EMERGENCY_DISCLAIMER_TEXT}"
    )

    html_body = f"""
    <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:20px;color:#18181B;">
      <div style="background:#D97706;color:#FFFFFF;padding:14px 18px;border-radius:10px;font-weight:bold;font-size:16px;">
        Missed Check-In: {safe_attendee}
      </div>
      <p style="margin-top:16px;">Hi {safe_contact},</p>
      <p><strong>{safe_attendee}</strong> has not confirmed they are home safe past their check-in deadline for <strong>{safe_event}</strong> at <strong>{safe_venue}</strong>.</p>
      <p style="margin:20px 0;">
        <a href="{safe_url}" style="display:inline-block;background:#5B2C4A;color:#FFFFFF;text-decoration:none;padding:12px 20px;border-radius:999px;font-weight:bold;">
          View Safety Status
        </a>
      </p>
      <p style="font-size:12px;color:#71717A;">Please call or text {safe_attendee} to make sure they are okay.</p>
      <p style="font-size:12px;color:#B91C1C;font-weight:bold;">{html.escape(EMERGENCY_DISCLAIMER_TEXT)}</p>
    </div>
    """

    return _post_resend_email(
        to_email=to_email,
        subject=f"Missed Safety Check-In: {attendee_name} — {event_title}",
        text_body=text_body,
        html_body=html_body,
        idempotency_key=idempotency_key,
        log_tag="safety.overdue.email",
    )


def _send_overdue_sms(
    to_phone: str,
    attendee_name: str,
    event_title: str,
    venue_name: str,
    share_url: str,
) -> Tuple[bool, bool, Optional[str]]:
    body = (
        f"PHEALS CHECK-IN ALERT: {attendee_name} missed their safety check-in for "
        f"{event_title} ({venue_name}). Status: {share_url}. "
        f"Please check on them. Pheals does NOT contact 911."
    )
    return _post_twilio_sms(to_phone, body, "safety.overdue.sms")


def _send_trusted_contact_intro_bg(
    contact_id: str,
    to_email: Optional[str],
    to_phone: Optional[str],
    contact_name: str,
    attendee_name: str,
) -> None:
    if to_email and RESEND_API_KEY:
        safe_contact = html.escape(contact_name)
        safe_attendee = html.escape(attendee_name)
        text_body = (
            f"Hi {contact_name},\n\n"
            f"{attendee_name} added you as a trusted safety contact on Pheals.\n"
            "You will only receive an alert from us if they share a live event check-in with you "
            "and trigger an SOS or miss their scheduled home-safe check-in.\n\n"
            f"{EMERGENCY_DISCLAIMER_TEXT}"
        )
        html_body = f"""
        <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:20px;color:#18181B;">
          <div style="background:#5B2C4A;color:#FFFFFF;padding:14px 18px;border-radius:10px;font-weight:bold;font-size:16px;">
            You were added as a Pheals Trusted Contact
          </div>
          <p style="margin-top:16px;">Hi {safe_contact},</p>
          <p><strong>{safe_attendee}</strong> listed you as their trusted safety contact on <strong>Pheals</strong>.</p>
          <p>We will only message you if they share an event check-in with you and trigger an SOS alert or miss their scheduled check-in time.</p>
          <p style="font-size:12px;color:#71717A;">{html.escape(EMERGENCY_DISCLAIMER_TEXT)}</p>
        </div>
        """
        _post_resend_email(
            to_email=to_email,
            subject=f"{attendee_name} added you as a trusted contact on Pheals",
            text_body=text_body,
            html_body=html_body,
            idempotency_key=f"trusted-contact-intro/{contact_id}/{to_email}",
            log_tag="safety.intro.email",
        )

    if to_phone and _has_twilio_config():
        sms_body = (
            f"Pheals Safety: {attendee_name} added you as their trusted event safety contact. "
            "You will only hear from us if they trigger an SOS or miss a check-in. Pheals does NOT contact 911."
        )
        _post_twilio_sms(to_phone, sms_body, "safety.intro.sms")


def _deliver_outbox_row(row: dict) -> Tuple[bool, bool, Optional[str]]:
    payload = row.get("payload") or {}
    if isinstance(payload, str):
        try:
            payload = json.loads(payload)
        except Exception:
            payload = {}

    alert_type = row["alert_type"]
    channel = row["channel"]
    recipient = row["recipient"]
    contact_name = payload.get("contact_name") or "your contact"
    attendee_name = payload.get("attendee_name") or "A Pheals member"
    event_title = payload.get("event_title") or "Event"
    venue_name = payload.get("venue_name") or "Red Deer, AB"
    share_url = payload.get("share_url") or FRONTEND_URL
    note = payload.get("note")
    confirmed_safe = bool(payload.get("confirmed_safe", False))

    if alert_type == "sos" and channel == "email":
        return _send_sos_email(
            to_email=recipient,
            contact_name=contact_name,
            attendee_name=attendee_name,
            event_title=event_title,
            venue_name=venue_name,
            share_url=share_url,
            note=note,
            idempotency_key=row["idempotency_key"],
        )
    if alert_type == "sos" and channel == "sms":
        return _send_sos_sms(
            to_phone=recipient,
            attendee_name=attendee_name,
            event_title=event_title,
            venue_name=venue_name,
            share_url=share_url,
            note=note,
        )
    if alert_type == "sos_cleared" and channel == "email":
        return _send_sos_cleared_email(
            to_email=recipient,
            contact_name=contact_name,
            attendee_name=attendee_name,
            event_title=event_title,
            venue_name=venue_name,
            share_url=share_url,
            note=note,
            confirmed_safe=confirmed_safe,
            idempotency_key=row["idempotency_key"],
        )
    if alert_type == "sos_cleared" and channel == "sms":
        return _send_sos_cleared_sms(
            to_phone=recipient,
            attendee_name=attendee_name,
            event_title=event_title,
            venue_name=venue_name,
            share_url=share_url,
            note=note,
            confirmed_safe=confirmed_safe,
        )
    if alert_type == "overdue" and channel == "email":
        return _send_overdue_email(
            to_email=recipient,
            contact_name=contact_name,
            attendee_name=attendee_name,
            event_title=event_title,
            venue_name=venue_name,
            share_url=share_url,
            idempotency_key=row["idempotency_key"],
        )
    if alert_type == "overdue" and channel == "sms":
        return _send_overdue_sms(
            to_phone=recipient,
            attendee_name=attendee_name,
            event_title=event_title,
            venue_name=venue_name,
            share_url=share_url,
        )
    return False, False, f"Unsupported alert_type={alert_type} channel={channel}"


def _purge_outbox_pii(cur, share_id: Optional[UUID] = None) -> int:
    """Redact recipient phone/email and payload PII from terminal outbox rows."""
    if share_id is not None:
        cur.execute(
            """
            UPDATE public.safety_alert_outbox
            SET recipient = '[redacted]',
                payload = '{}'::jsonb,
                last_error = NULL,
                pii_purged_at = NOW(),
                updated_at = NOW()
            WHERE share_id = %s
              AND status IN ('sent', 'failed', 'cancelled')
              AND pii_purged_at IS NULL;
            """,
            (share_id,),
        )
        return cur.rowcount or 0

    cur.execute(
        """
        UPDATE public.safety_alert_outbox o
        SET recipient = '[redacted]',
            payload = '{}'::jsonb,
            last_error = NULL,
            pii_purged_at = NOW(),
            updated_at = NOW()
        FROM public.safety_shares s
        WHERE o.share_id = s.share_id
          AND o.pii_purged_at IS NULL
          AND o.status IN ('sent', 'failed', 'cancelled')
          AND (
              s.revoked = TRUE
              OR s.checked_in_safe = TRUE
              OR s.expires_at <= NOW()
              OR o.updated_at <= NOW() - INTERVAL '24 hours'
          );
        """
    )
    return cur.rowcount or 0


def _purge_expired_share_pii(cur) -> int:
    """Scrub trusted contact email/phone from expired safety shares once no active alerts remain."""
    cur.execute(
        """
        UPDATE public.safety_shares s
        SET trusted_contact_email = NULL,
            trusted_contact_phone = NULL
        WHERE s.expires_at <= NOW()
          AND (s.trusted_contact_email IS NOT NULL OR s.trusted_contact_phone IS NOT NULL)
          AND NOT EXISTS (
              SELECT 1
              FROM public.safety_alert_outbox o
              WHERE o.share_id = s.share_id
                AND o.status IN ('pending', 'processing')
          );
        """
    )
    return cur.rowcount or 0


def _enqueue_sos_cleared_alerts(
    cur,
    share_row: dict,
    attendee_name: str,
    clear_epoch: int,
    note: Optional[str] = None,
    confirmed_safe: bool = False,
) -> List[str]:
    share_url = f"{FRONTEND_URL}/safety/{share_row['share_token']}"
    contact_name = share_row.get("trusted_contact_name") or "your contact"
    payload_json = json.dumps(
        {
            "contact_name": contact_name,
            "attendee_name": attendee_name,
            "event_title": share_row["event_title"],
            "venue_name": share_row["venue_name"],
            "share_url": share_url,
            "note": note,
            "confirmed_safe": confirmed_safe,
        }
    )

    targets: List[Tuple[str, str]] = []
    if share_row.get("trusted_contact_email") and RESEND_API_KEY:
        targets.append(("email", share_row["trusted_contact_email"]))
    if share_row.get("trusted_contact_phone") and _has_twilio_config():
        targets.append(("sms", share_row["trusted_contact_phone"]))

    inserted_ids: List[str] = []
    for ch, recipient in targets:
        cur.execute(
            """
            INSERT INTO public.safety_alert_outbox (
                share_id, alert_type, channel, recipient,
                idempotency_key, payload, max_attempts
            )
            VALUES (%s, 'sos_cleared', %s, %s, %s, %s::jsonb, %s)
            ON CONFLICT (idempotency_key) DO NOTHING
            RETURNING alert_id::text;
            """,
            (
                share_row["share_id"],
                ch,
                recipient,
                f"sos_cleared/{share_row['share_id']}/{clear_epoch}/{ch}",
                payload_json,
                OUTBOX_MAX_ATTEMPTS,
            ),
        )
        inserted = cur.fetchone()
        if inserted:
            inserted_ids.append(inserted["alert_id"])
    return inserted_ids


def drain_safety_alert_outbox(
    limit: int = 50,
    alert_ids: Optional[List[str]] = None,
) -> dict:
    email_enabled = bool(RESEND_API_KEY)
    sms_enabled = _has_twilio_config()

    target_ids = alert_ids if alert_ids else None
    max_items = max(1, min(200, int(limit)))
    started_at = time.monotonic()

    claimed_count = 0
    sent = 0
    requeued = 0
    failed = 0
    purged_pii = 0
    purged_expired_shares = 0

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE public.safety_alert_outbox
                SET status = 'failed',
                    locked_until = NULL,
                    last_error = COALESCE(last_error, 'Lease expired after reaching max attempts'),
                    updated_at = NOW()
                WHERE status = 'processing'
                  AND (locked_until IS NULL OR locked_until <= NOW())
                  AND attempts >= max_attempts;
                """
            )
            cur.execute(
                """
                UPDATE public.safety_alert_outbox o
                SET status = 'cancelled',
                    locked_until = NULL,
                    updated_at = NOW()
                FROM public.safety_shares s
                WHERE o.share_id = s.share_id
                  AND (
                      o.status = 'pending'
                      OR (o.status = 'processing' AND (o.locked_until IS NULL OR o.locked_until <= NOW()))
                  )
                  AND (
                      s.revoked = TRUE
                      OR (o.alert_type IN ('sos', 'overdue') AND s.checked_in_safe = TRUE)
                      OR (o.alert_type = 'sos' AND s.sos_triggered = FALSE)
                      OR (o.alert_type = 'sos_cleared' AND (s.sos_triggered = TRUE OR s.expires_at <= NOW()))
                      OR (o.alert_type = 'overdue' AND (s.sos_triggered = TRUE OR s.expires_at <= NOW()))
                  );
                """
            )
            purged_pii += _purge_outbox_pii(cur)
            purged_expired_shares += _purge_expired_share_pii(cur)
        conn.commit()

        if not email_enabled and not sms_enabled:
            return {
                "claimed": 0,
                "sent": 0,
                "requeued": 0,
                "failed": 0,
                "purged_pii": purged_pii,
                "purged_expired_shares": purged_expired_shares,
            }

        for _ in range(max_items):
            if claimed_count > 0 and (time.monotonic() - started_at) >= OUTBOX_DRAIN_BUDGET_SECONDS:
                break

            with conn.cursor() as cur:
                cur.execute(
                    """
                    WITH due AS (
                        SELECT alert_id
                        FROM public.safety_alert_outbox
                        WHERE attempts < max_attempts
                          AND pii_purged_at IS NULL
                          AND (
                              (channel = 'email' AND %s)
                              OR (channel = 'sms' AND %s)
                          )
                          AND (%s::uuid[] IS NULL OR alert_id = ANY(%s::uuid[]))
                          AND (
                              (status = 'pending' AND next_attempt_at <= NOW())
                              OR (status = 'processing' AND (locked_until IS NULL OR locked_until <= NOW()))
                          )
                        ORDER BY created_at ASC
                        LIMIT 1
                        FOR UPDATE SKIP LOCKED
                    )
                    UPDATE public.safety_alert_outbox o
                    SET status = 'processing',
                        attempts = o.attempts + 1,
                        locked_until = NOW() + (%s * INTERVAL '1 second'),
                        updated_at = NOW()
                    FROM due
                    WHERE o.alert_id = due.alert_id
                    RETURNING o.alert_id::text,
                              o.share_id::text,
                              o.alert_type,
                              o.channel,
                              o.recipient,
                              o.idempotency_key,
                              o.payload,
                              o.attempts,
                              o.max_attempts;
                    """,
                    (
                        email_enabled,
                        sms_enabled,
                        target_ids,
                        target_ids,
                        OUTBOX_LEASE_SECONDS,
                    ),
                )
                row = cur.fetchone()
            conn.commit()

            if not row:
                break

            claimed_count += 1
            ok, retryable, err = _deliver_outbox_row(row)

            with conn.cursor() as cur:
                if ok:
                    cur.execute(
                        """
                        UPDATE public.safety_alert_outbox
                        SET status = 'sent',
                            sent_at = NOW(),
                            locked_until = NULL,
                            last_error = NULL,
                            updated_at = NOW()
                        WHERE alert_id = %s
                          AND status != 'sent';
                        """,
                        (row["alert_id"],),
                    )
                    if cur.rowcount:
                        sent += 1
                elif retryable and int(row["attempts"]) < int(row["max_attempts"]):
                    backoff_seconds = min(900, 30 * (2 ** max(0, int(row["attempts"]) - 1)))
                    cur.execute(
                        """
                        UPDATE public.safety_alert_outbox
                        SET status = 'pending',
                            locked_until = NULL,
                            next_attempt_at = NOW() + (%s * INTERVAL '1 second'),
                            last_error = %s,
                            updated_at = NOW()
                        WHERE alert_id = %s
                          AND status = 'processing'
                          AND attempts = %s;
                        """,
                        (backoff_seconds, (err or "")[:500], row["alert_id"], row["attempts"]),
                    )
                    if cur.rowcount:
                        requeued += 1
                else:
                    cur.execute(
                        """
                        UPDATE public.safety_alert_outbox
                        SET status = 'failed',
                            locked_until = NULL,
                            last_error = %s,
                            updated_at = NOW()
                        WHERE alert_id = %s
                          AND status = 'processing'
                          AND attempts = %s;
                        """,
                        ((err or "Delivery failed")[:500], row["alert_id"], row["attempts"]),
                    )
                    if cur.rowcount:
                        failed += 1

                purged_pii += _purge_outbox_pii(cur)
                purged_expired_shares += _purge_expired_share_pii(cur)
            conn.commit()

    return {
        "claimed": claimed_count,
        "sent": sent,
        "requeued": requeued,
        "failed": failed,
        "purged_pii": purged_pii,
        "purged_expired_shares": purged_expired_shares,
    }


def _drain_outbox_bg(alert_ids: List[str]) -> None:
    try:
        result = drain_safety_alert_outbox(limit=max(len(alert_ids), 10), alert_ids=alert_ids)
        print(f"[safety.outbox.bg] result={result}")
    except Exception as exc:
        print(f"[safety.outbox.bg] drain error: {exc}")


class TrustedContactCreateRequest(BaseModel):
    contact_name: str = Field(min_length=1, max_length=100)
    contact_email: Optional[str] = Field(default=None, max_length=254)
    contact_phone: Optional[str] = Field(default=None, max_length=30)

    @field_validator("contact_email")
    @classmethod
    def validate_email(cls, v: Optional[str]) -> Optional[str]:
        return _clean_email(v)

    @field_validator("contact_phone")
    @classmethod
    def validate_phone(cls, v: Optional[str]) -> Optional[str]:
        return _clean_phone(v)


class SafetyShareCreateRequest(BaseModel):
    event_id: UUID
    saved_contact_id: Optional[UUID] = None
    trusted_contact_name: Optional[str] = Field(default=None, max_length=100)
    trusted_contact_email: Optional[str] = Field(default=None, max_length=254)
    trusted_contact_phone: Optional[str] = Field(default=None, max_length=30)
    save_for_next_time: bool = False
    check_in_hours: int = Field(default=2, ge=1, le=24)
    check_in_deadline: Optional[datetime] = None

    @field_validator("trusted_contact_email")
    @classmethod
    def validate_email(cls, v: Optional[str]) -> Optional[str]:
        return _clean_email(v)

    @field_validator("trusted_contact_phone")
    @classmethod
    def validate_phone(cls, v: Optional[str]) -> Optional[str]:
        return _clean_phone(v)


class SafetyExtendRequest(BaseModel):
    hours: int = Field(default=2, ge=1, le=6)


class SafetySosRequest(BaseModel):
    note: Optional[str] = Field(default=None, max_length=300)
    send_live_alert: bool = Field(default=True)


class SafetySosClearRequest(BaseModel):
    note: Optional[str] = Field(default=None, max_length=300)


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _compute_safety_state(row: dict, now: datetime) -> str:
    if row["sos_triggered"]:
        return "sos"
    if row["checked_in_safe"]:
        return "safe"
    deadline = row["check_in_deadline"] or row["expires_at"]
    if deadline and _ensure_utc(deadline) <= now:
        return "unconfirmed"
    return "active"


def _db_error_detail(exc: psycopg.Error) -> str:
    return getattr(getattr(exc, "diag", None), "message_primary", None) or str(exc)


def _cancel_pending_outbox(cur, share_id: UUID, alert_type: Optional[str] = None) -> None:
    if alert_type:
        cur.execute(
            """
            UPDATE public.safety_alert_outbox
            SET status = 'cancelled', locked_until = NULL, updated_at = NOW()
            WHERE share_id = %s AND alert_type = %s AND status = 'pending';
            """,
            (share_id, alert_type),
        )
    else:
        cur.execute(
            """
            UPDATE public.safety_alert_outbox
            SET status = 'cancelled', locked_until = NULL, updated_at = NOW()
            WHERE share_id = %s AND status = 'pending';
            """,
            (share_id,),
        )


def _upsert_trusted_contact(
    cur,
    user_id,
    contact_name: str,
    contact_email: Optional[str],
    contact_phone: Optional[str],
) -> tuple[dict, bool]:
    cur.execute(
        """
        SELECT contact_id
        FROM public.trusted_contacts
        WHERE user_id = %s AND LOWER(contact_name) = LOWER(%s)
        LIMIT 1;
        """,
        (user_id, contact_name),
    )
    existing = cur.fetchone()
    if existing:
        cur.execute(
            """
            UPDATE public.trusted_contacts
            SET contact_name = %s,
                contact_email = COALESCE(%s, contact_email),
                contact_phone = COALESCE(%s, contact_phone),
                updated_at = NOW()
            WHERE contact_id = %s
            RETURNING contact_id::text, contact_name, contact_email, contact_phone, created_at, updated_at;
            """,
            (contact_name, contact_email, contact_phone, existing["contact_id"]),
        )
        return cur.fetchone(), False

    cur.execute(
        "SELECT COUNT(*)::int AS total FROM public.trusted_contacts WHERE user_id = %s;",
        (user_id,),
    )
    if int(cur.fetchone()["total"] or 0) >= MAX_SAVED_CONTACTS:
        raise HTTPException(
            status_code=400,
            detail=f"You can save up to {MAX_SAVED_CONTACTS} trusted contacts. Remove one before adding another.",
        )

    cur.execute(
        """
        INSERT INTO public.trusted_contacts (user_id, contact_name, contact_email, contact_phone)
        VALUES (%s, %s, %s, %s)
        RETURNING contact_id::text, contact_name, contact_email, contact_phone, created_at, updated_at;
        """,
        (user_id, contact_name, contact_email, contact_phone),
    )
    return cur.fetchone(), True


@router.get("/contacts")
def list_trusted_contacts(current_user: CurrentUser = Depends(get_current_user)):
    try:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT contact_id::text, contact_name, contact_email, contact_phone, created_at, updated_at
                FROM public.trusted_contacts
                WHERE user_id = %s
                ORDER BY updated_at DESC, created_at DESC;
                """,
                (current_user.user_id,),
            )
            contacts = cur.fetchall()
    except psycopg.Error as exc:
        print(f"[safety.list_trusted_contacts] DB error: {exc}")
        raise HTTPException(status_code=400, detail=f"Could not load contacts: {_db_error_detail(exc)}")

    return {"contacts": contacts}


@router.post("/contacts", status_code=status.HTTP_201_CREATED)
def save_trusted_contact(
    body: TrustedContactCreateRequest,
    background_tasks: BackgroundTasks,
    current_user: CurrentUser = Depends(get_current_user),
):
    clean_name = body.contact_name.strip()
    if not clean_name:
        raise HTTPException(status_code=400, detail="Contact name is required.")
    if not body.contact_email and not body.contact_phone:
        raise HTTPException(status_code=400, detail="Provide at least an email or phone number to save a contact.")

    try:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
            saved, created_new = _upsert_trusted_contact(
                cur,
                current_user.user_id,
                clean_name,
                body.contact_email,
                body.contact_phone,
            )
            conn.commit()
    except HTTPException:
        raise
    except psycopg.Error as exc:
        print(f"[safety.save_trusted_contact] DB error: {exc}")
        raise HTTPException(status_code=400, detail=f"Could not save contact: {_db_error_detail(exc)}")

    if created_new:
        background_tasks.add_task(
            _send_trusted_contact_intro_bg,
            saved["contact_id"],
            saved.get("contact_email"),
            saved.get("contact_phone"),
            saved["contact_name"],
            current_user.full_name or "A Pheals member",
        )

    return {"contact": saved}


@router.delete("/contacts/{contact_id}")
def delete_trusted_contact(
    contact_id: UUID,
    current_user: CurrentUser = Depends(get_current_user),
):
    try:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
            cur.execute(
                """
                DELETE FROM public.trusted_contacts
                WHERE contact_id = %s AND user_id = %s
                RETURNING contact_id::text;
                """,
                (contact_id, current_user.user_id),
            )
            deleted = cur.fetchone()
            conn.commit()
    except psycopg.Error as exc:
        print(f"[safety.delete_trusted_contact] DB error: {exc}")
        raise HTTPException(status_code=400, detail=f"Could not delete contact: {_db_error_detail(exc)}")

    if not deleted:
        raise HTTPException(status_code=404, detail="Saved contact not found.")
    return {"status": "deleted", "contact_id": deleted["contact_id"]}


@router.post("/share", status_code=status.HTTP_201_CREATED)
def create_safety_share(
    body: SafetyShareCreateRequest,
    background_tasks: BackgroundTasks,
    current_user: CurrentUser = Depends(get_current_user),
):
    share_token = secrets.token_urlsafe(32)
    saved_contact = None
    saved_contact_created = False

    try:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT event_id, title, venue_name, ends_at, cancelled_at
                    FROM public.events
                    WHERE event_id = %s;
                    """,
                    (body.event_id,),
                )
                event = cur.fetchone()
                if not event:
                    raise HTTPException(status_code=404, detail="Event not found.")
                if event["cancelled_at"] is not None:
                    raise HTTPException(
                        status_code=400,
                        detail="Cannot create a safety check-in for a cancelled event.",
                    )

                cur.execute(
                    """
                    SELECT 1 FROM public.tickets
                    WHERE event_id = %s AND user_id = %s AND status IN ('issued', 'checked_in');
                    """,
                    (body.event_id, current_user.user_id),
                )
                if not cur.fetchone():
                    raise HTTPException(
                        status_code=403,
                        detail="Reserve a pass for this event before creating a safety check-in link.",
                    )

                if body.saved_contact_id is not None:
                    cur.execute(
                        """
                        SELECT contact_name, contact_email, contact_phone
                        FROM public.trusted_contacts
                        WHERE contact_id = %s AND user_id = %s;
                        """,
                        (body.saved_contact_id, current_user.user_id),
                    )
                    preset = cur.fetchone()
                    if not preset:
                        raise HTTPException(status_code=404, detail="Saved trusted contact not found.")
                    contact_name = preset["contact_name"]
                    contact_email = preset["contact_email"]
                    contact_phone = preset["contact_phone"]
                else:
                    contact_name = (body.trusted_contact_name or "").strip()
                    if not contact_name:
                        raise HTTPException(status_code=400, detail="Trusted contact name is required.")
                    contact_email = body.trusted_contact_email
                    contact_phone = body.trusted_contact_phone

                    if body.save_for_next_time and (contact_email or contact_phone):
                        saved_contact, saved_contact_created = _upsert_trusted_contact(
                            cur,
                            current_user.user_id,
                            contact_name,
                            contact_email,
                            contact_phone,
                        )

                now = datetime.now(timezone.utc)
                event_end = _ensure_utc(event["ends_at"]) if event["ends_at"] else now
                anchor = event_end if event_end > now else now

                if body.check_in_deadline is not None:
                    requested = _ensure_utc(body.check_in_deadline)
                    min_deadline = now + timedelta(minutes=15)
                    max_deadline = anchor + timedelta(hours=36)
                    check_in_deadline = max(min_deadline, min(requested, max_deadline))
                else:
                    check_in_deadline = anchor + timedelta(hours=body.check_in_hours)

                expires_at = check_in_deadline + timedelta(hours=12)

                cur.execute(
                    """
                    INSERT INTO public.safety_shares (
                        user_id, event_id, share_token, trusted_contact_name,
                        trusted_contact_email, trusted_contact_phone,
                        check_in_deadline, expires_at
                    )
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
                    RETURNING share_id::text, event_id::text, share_token,
                              trusted_contact_name, trusted_contact_email, trusted_contact_phone,
                              check_in_deadline, expires_at, heading_home_at,
                              checked_in_safe, checked_in_safe_at,
                              sos_triggered, sos_triggered_at, sos_note, created_at;
                    """,
                    (
                        current_user.user_id,
                        body.event_id,
                        share_token,
                        contact_name,
                        contact_email,
                        contact_phone,
                        check_in_deadline,
                        expires_at,
                    ),
                )
                share = cur.fetchone()
            conn.commit()
    except HTTPException:
        raise
    except psycopg.Error as exc:
        print(f"[safety.create_safety_share] DB error: {exc}")
        raise HTTPException(status_code=400, detail=f"Could not create safety link: {_db_error_detail(exc)}")
    except Exception as exc:
        print(f"[safety.create_safety_share] Unexpected error: {exc}")
        raise HTTPException(status_code=500, detail="Could not create safety link right now.")

    if saved_contact and saved_contact_created:
        background_tasks.add_task(
            _send_trusted_contact_intro_bg,
            saved_contact["contact_id"],
            saved_contact.get("contact_email"),
            saved_contact.get("contact_phone"),
            saved_contact["contact_name"],
            current_user.full_name or "A Pheals member",
        )

    return {
        **share,
        "event_title": event["title"],
        "venue_name": event["venue_name"],
        "share_url": f"/safety/{share['share_token']}",
        "can_send_live_alert": bool(contact_email or contact_phone),
        "status": "active",
        "saved_contact": saved_contact,
    }


@router.get("/mine")
def list_my_safety_shares(
    event_id: Optional[UUID] = Query(default=None),
    current_user: CurrentUser = Depends(get_current_user),
):
    now = datetime.now(timezone.utc)
    try:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT
                        s.share_id::text,
                        s.event_id::text,
                        s.share_token,
                        s.trusted_contact_name,
                        s.trusted_contact_email,
                        s.trusted_contact_phone,
                        s.check_in_deadline,
                        s.expires_at,
                        s.heading_home_at,
                        s.checked_in_safe,
                        s.checked_in_safe_at,
                        s.sos_triggered,
                        s.sos_triggered_at,
                        s.sos_note,
                        s.created_at,
                        e.title AS event_title,
                        e.venue_name
                    FROM public.safety_shares s
                    JOIN public.events e ON e.event_id = s.event_id
                    WHERE s.user_id = %s
                      AND s.revoked = FALSE
                      AND s.expires_at > NOW()
                      AND (%s::uuid IS NULL OR s.event_id = %s::uuid)
                    ORDER BY s.created_at DESC;
                    """,
                    (current_user.user_id, event_id, event_id),
                )
                rows = cur.fetchall()
    except psycopg.Error as exc:
        print(f"[safety.list_my_safety_shares] DB error: {exc}")
        raise HTTPException(status_code=400, detail=f"Could not load safety shares: {_db_error_detail(exc)}")

    shares = [
        {
            **r,
            "share_url": f"/safety/{r['share_token']}",
            "can_send_live_alert": bool(r.get("trusted_contact_email") or r.get("trusted_contact_phone")),
            "status": _compute_safety_state(r, now),
        }
        for r in rows
    ]
    return {"shares": shares}


@router.get("/status/{share_token}")
def view_safety_status(share_token: str):
    now = datetime.now(timezone.utc)
    try:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT
                        s.trusted_contact_name,
                        s.check_in_deadline,
                        s.expires_at,
                        s.heading_home_at,
                        s.checked_in_safe,
                        s.checked_in_safe_at,
                        s.sos_triggered,
                        s.sos_triggered_at,
                        s.sos_note,
                        s.revoked,
                        u.full_name AS attendee_name,
                        e.title AS event_title,
                        e.venue_name,
                        e.venue_address,
                        ST_Y(e.location::geometry) AS venue_lat,
                        ST_X(e.location::geometry) AS venue_lng,
                        e.starts_at,
                        e.ends_at,
                        t.status AS ticket_status,
                        t.checked_in_at AS door_checked_in_at
                    FROM public.safety_shares s
                    JOIN public.users u ON u.user_id = s.user_id
                    JOIN public.events e ON e.event_id = s.event_id
                    LEFT JOIN LATERAL (
                        SELECT status, checked_in_at
                        FROM public.tickets
                        WHERE event_id = s.event_id
                          AND user_id = s.user_id
                          AND status IN ('issued', 'checked_in')
                        ORDER BY purchased_at DESC
                        LIMIT 1
                    ) t ON TRUE
                    WHERE s.share_token = %s;
                    """,
                    (share_token,),
                )
                row = cur.fetchone()
    except psycopg.Error as exc:
        print(f"[safety.view_safety_status] DB error: {exc}")
        raise HTTPException(status_code=400, detail=f"Could not load safety status: {_db_error_detail(exc)}")

    if not row or row["revoked"]:
        raise HTTPException(status_code=404, detail="Safety link not found or revoked.")
    if _ensure_utc(row["expires_at"]) <= now:
        raise HTTPException(status_code=410, detail="This safety link has expired.")

    safety_status = _compute_safety_state(row, now)
    return {
        "status": safety_status,
        "trusted_contact_name": row["trusted_contact_name"],
        "attendee_name": row["attendee_name"],
        "event_title": row["event_title"],
        "venue_name": row["venue_name"],
        "venue_address": row["venue_address"],
        "venue_lat": row["venue_lat"],
        "venue_lng": row["venue_lng"],
        "starts_at": row["starts_at"],
        "ends_at": row["ends_at"],
        "ticket_status": row["ticket_status"],
        "door_checked_in_at": row["door_checked_in_at"],
        "check_in_deadline": row["check_in_deadline"] or row["expires_at"],
        "expires_at": row["expires_at"],
        "heading_home_at": row["heading_home_at"],
        "checked_in_safe": row["checked_in_safe"],
        "checked_in_safe_at": row["checked_in_safe_at"],
        "sos_triggered": row["sos_triggered"],
        "sos_triggered_at": row["sos_triggered_at"],
        "sos_note": row["sos_note"],
    }


@router.post("/heading-home/{share_id}")
def mark_heading_home(share_id: UUID, current_user: CurrentUser = Depends(get_current_user)):
    now = datetime.now(timezone.utc)
    new_deadline = now + timedelta(minutes=60)
    min_expiry = new_deadline + timedelta(hours=12)

    try:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE public.safety_shares
                    SET heading_home_at = %s,
                        check_in_deadline = %s,
                        expires_at = GREATEST(expires_at, %s),
                        overdue_notified_at = NULL,
                        checked_in_safe = FALSE
                    WHERE share_id = %s AND user_id = %s AND revoked = FALSE
                    RETURNING share_id::text,
                              heading_home_at,
                              check_in_deadline,
                              expires_at,
                              checked_in_safe,
                              sos_triggered,
                              sos_triggered_at,
                              sos_note;
                    """,
                    (now, new_deadline, min_expiry, share_id, current_user.user_id),
                )
                updated = cur.fetchone()
                if updated:
                    _cancel_pending_outbox(cur, share_id, alert_type="overdue")
            conn.commit()
    except psycopg.Error as exc:
        print(f"[safety.mark_heading_home] DB error: {exc}")
        raise HTTPException(status_code=400, detail=f"Could not update status: {_db_error_detail(exc)}")

    if not updated:
        raise HTTPException(status_code=404, detail="Safety share record not found.")
    return {**updated, "status": _compute_safety_state(updated, now)}


@router.post("/extend/{share_id}")
def extend_safety_deadline(
    share_id: UUID,
    body: SafetyExtendRequest,
    current_user: CurrentUser = Depends(get_current_user),
):
    now = datetime.now(timezone.utc)
    try:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT share_id, check_in_deadline, expires_at, created_at
                    FROM public.safety_shares
                    WHERE share_id = %s AND user_id = %s AND revoked = FALSE
                    FOR UPDATE;
                    """,
                    (share_id, current_user.user_id),
                )
                existing = cur.fetchone()
                if not existing:
                    raise HTTPException(status_code=404, detail="Safety share record not found.")

                base_deadline = _ensure_utc(existing["check_in_deadline"] or now)
                start_from = base_deadline if base_deadline > now else now
                max_allowed = _ensure_utc(existing["created_at"]) + timedelta(hours=48)
                new_deadline = min(start_from + timedelta(hours=body.hours), max_allowed)
                new_expiry = max(_ensure_utc(existing["expires_at"]), new_deadline + timedelta(hours=12))

                cur.execute(
                    """
                    UPDATE public.safety_shares
                    SET check_in_deadline = %s,
                        expires_at = %s,
                        overdue_notified_at = NULL,
                        checked_in_safe = FALSE
                    WHERE share_id = %s AND user_id = %s
                    RETURNING share_id::text,
                              check_in_deadline,
                              expires_at,
                              checked_in_safe,
                              sos_triggered;
                    """,
                    (new_deadline, new_expiry, share_id, current_user.user_id),
                )
                updated = cur.fetchone()
                _cancel_pending_outbox(cur, share_id, alert_type="overdue")
            conn.commit()
    except HTTPException:
        raise
    except psycopg.Error as exc:
        print(f"[safety.extend_safety_deadline] DB error: {exc}")
        raise HTTPException(status_code=400, detail=f"Could not extend check-in: {_db_error_detail(exc)}")

    return {**updated, "status": _compute_safety_state(updated, now)}


@router.post("/confirm-safe/{share_id}")
def confirm_home_safe(
    share_id: UUID,
    background_tasks: BackgroundTasks,
    current_user: CurrentUser = Depends(get_current_user),
):
    now = datetime.now(timezone.utc)
    attendee_name = current_user.full_name or "A Pheals member"
    clear_alert_ids: List[str] = []

    try:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT s.share_id::text,
                           s.share_token,
                           s.trusted_contact_name,
                           s.trusted_contact_email,
                           s.trusted_contact_phone,
                           s.sos_triggered,
                           e.title AS event_title,
                           COALESCE(e.venue_name, 'Red Deer, AB') AS venue_name
                    FROM public.safety_shares s
                    JOIN public.events e ON e.event_id = s.event_id
                    WHERE s.share_id = %s
                      AND s.user_id = %s
                      AND s.revoked = FALSE
                    FOR UPDATE OF s;
                    """,
                    (share_id, current_user.user_id),
                )
                existing = cur.fetchone()
                if not existing:
                    raise HTTPException(status_code=404, detail="Safety share record not found.")

                was_sos_active = bool(existing["sos_triggered"])
                if was_sos_active:
                    clear_alert_ids = _enqueue_sos_cleared_alerts(
                        cur=cur,
                        share_row=existing,
                        attendee_name=attendee_name,
                        clear_epoch=int(now.timestamp()),
                        note=None,
                        confirmed_safe=True,
                    )

                cur.execute(
                    """
                    UPDATE public.safety_shares
                    SET checked_in_safe = TRUE,
                        checked_in_safe_at = NOW(),
                        sos_triggered = FALSE,
                        sos_note = NULL,
                        trusted_contact_email = NULL,
                        trusted_contact_phone = NULL
                    WHERE share_id = %s AND user_id = %s AND revoked = FALSE
                    RETURNING share_id::text, checked_in_safe, checked_in_safe_at, sos_triggered;
                    """,
                    (share_id, current_user.user_id),
                )
                updated = cur.fetchone()
                _cancel_pending_outbox(cur, share_id, alert_type="sos")
                _cancel_pending_outbox(cur, share_id, alert_type="overdue")
                _purge_outbox_pii(cur, share_id)
            conn.commit()
    except HTTPException:
        raise
    except psycopg.Error as exc:
        print(f"[safety.confirm_home_safe] DB error: {exc}")
        raise HTTPException(status_code=400, detail=f"Could not confirm safe status: {_db_error_detail(exc)}")

    if clear_alert_ids:
        background_tasks.add_task(_drain_outbox_bg, clear_alert_ids)

    return {
        **updated,
        "status": "safe",
        "sos_cleared_notified_queued": bool(clear_alert_ids),
    }


@router.post("/sos/{share_id}")
def trigger_safety_sos(
    share_id: UUID,
    body: SafetySosRequest,
    background_tasks: BackgroundTasks,
    current_user: CurrentUser = Depends(get_current_user),
):
    clean_note = body.note.strip() if body.note and body.note.strip() else None
    now = datetime.now(timezone.utc)
    attendee_name = current_user.full_name or "A Pheals member"

    newly_enqueued_ids: List[str] = []
    outbox_rows: List[dict] = []

    try:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT s.share_id::text,
                           s.share_token,
                           s.trusted_contact_name,
                           s.trusted_contact_email,
                           s.trusted_contact_phone,
                           s.sos_triggered,
                           s.sos_triggered_at,
                           s.sos_note,
                           e.title AS event_title,
                           COALESCE(e.venue_name, 'Red Deer, AB') AS venue_name
                    FROM public.safety_shares s
                    JOIN public.events e ON e.event_id = s.event_id
                    WHERE s.share_id = %s
                      AND s.user_id = %s
                      AND s.revoked = FALSE
                    FOR UPDATE OF s;
                    """,
                    (share_id, current_user.user_id),
                )
                existing = cur.fetchone()
                if not existing:
                    raise HTTPException(status_code=404, detail="Safety share record not found.")

                prev_sos_at = (
                    _ensure_utc(existing["sos_triggered_at"])
                    if existing.get("sos_triggered_at")
                    else None
                )
                within_dedup_window = bool(
                    existing["sos_triggered"]
                    and prev_sos_at is not None
                    and (now - prev_sos_at).total_seconds() < SOS_DEDUP_WINDOW_SECONDS
                )
                next_sos_at = prev_sos_at if within_dedup_window else now

                cur.execute(
                    """
                    UPDATE public.safety_shares
                    SET sos_triggered = TRUE,
                        sos_triggered_at = %s,
                        sos_note = COALESCE(%s, sos_note),
                        checked_in_safe = FALSE
                    WHERE share_id = %s
                    RETURNING share_id::text, sos_triggered, sos_triggered_at, sos_note;
                    """,
                    (next_sos_at, clean_note, share_id),
                )
                updated_row = cur.fetchone()
                _cancel_pending_outbox(cur, share_id, alert_type="sos_cleared")

                share_url = f"{FRONTEND_URL}/safety/{existing['share_token']}"
                contact_name = existing["trusted_contact_name"] or "your contact"
                sos_epoch = int(_ensure_utc(updated_row["sos_triggered_at"]).timestamp())
                key_prefix = f"sos/{updated_row['share_id']}/{sos_epoch}/"

                if body.send_live_alert:
                    payload_json = json.dumps(
                        {
                            "contact_name": contact_name,
                            "attendee_name": attendee_name,
                            "event_title": existing["event_title"],
                            "venue_name": existing["venue_name"],
                            "share_url": share_url,
                            "note": updated_row["sos_note"],
                        }
                    )
                    channel_targets: List[Tuple[str, str]] = []
                    if existing.get("trusted_contact_email") and RESEND_API_KEY:
                        channel_targets.append(("email", existing["trusted_contact_email"]))
                    if existing.get("trusted_contact_phone") and _has_twilio_config():
                        channel_targets.append(("sms", existing["trusted_contact_phone"]))

                    for ch, recipient in channel_targets:
                        cur.execute(
                            """
                            INSERT INTO public.safety_alert_outbox (
                                share_id, alert_type, channel, recipient,
                                idempotency_key, payload, max_attempts
                            )
                            VALUES (%s, 'sos', %s, %s, %s, %s::jsonb, %s)
                            ON CONFLICT (idempotency_key) DO NOTHING
                            RETURNING alert_id::text;
                            """,
                            (
                                share_id,
                                ch,
                                recipient,
                                f"{key_prefix}{ch}",
                                payload_json,
                                OUTBOX_MAX_ATTEMPTS,
                            ),
                        )
                        inserted = cur.fetchone()
                        if inserted:
                            newly_enqueued_ids.append(inserted["alert_id"])

                cur.execute(
                    """
                    SELECT alert_id::text, channel, status
                    FROM public.safety_alert_outbox
                    WHERE share_id = %s
                      AND alert_type = 'sos'
                      AND idempotency_key LIKE %s;
                    """,
                    (share_id, f"{key_prefix}%"),
                )
                outbox_rows = cur.fetchall()
            conn.commit()
    except HTTPException:
        raise
    except psycopg.Error as exc:
        print(f"[safety.trigger_safety_sos] DB error: {exc}")
        raise HTTPException(status_code=400, detail=f"Could not trigger SOS alert: {_db_error_detail(exc)}")

    status_by_channel = {r["channel"]: r["status"] for r in outbox_rows}
    pending_alert_ids = [r["alert_id"] for r in outbox_rows if r["status"] == "pending"]

    if pending_alert_ids:
        background_tasks.add_task(_drain_outbox_bg, pending_alert_ids)

    email_status = status_by_channel.get("email")
    sms_status = status_by_channel.get("sms")

    email_sent = email_status == "sent"
    sms_sent = sms_status == "sent"
    email_queued = email_status in ("pending", "processing")
    sms_queued = sms_status in ("pending", "processing")

    channels_active: List[str] = []
    if email_sent or email_queued:
        channels_active.append("email")
    if sms_sent or sms_queued:
        channels_active.append("SMS")

    has_contact_channel = bool(
        existing.get("trusted_contact_email") or existing.get("trusted_contact_phone")
    )
    deduplicated = bool(
        body.send_live_alert and not newly_enqueued_ids and bool(channels_active)
    )
    contact_name = existing["trusted_contact_name"] or "your contact"

    if not body.send_live_alert:
        alert_notice = (
            "SOS flagged on your shared status link only. "
            "Pheals does not contact 911 — call emergency services directly if you are in danger."
        )
    elif deduplicated:
        alert_notice = (
            f"SOS is already active for {contact_name} ({' & '.join(channels_active)}); "
            "duplicate alert skipped. Call them or 911 directly if you need immediate help."
        )
    elif channels_active:
        alert_notice = (
            f"SOS active. Live alert queued for {contact_name} via {' & '.join(channels_active)}. "
            "Pheals does not contact 911 — call 911 directly if you are in danger."
        )
    elif not has_contact_channel:
        alert_notice = (
            f"SOS flagged on your status link. No email or phone saved for {contact_name} — "
            "contact them or 911 directly."
        )
    else:
        alert_notice = (
            f"SOS flagged on your status link, but automated delivery is unavailable — "
            f"call or text {contact_name} (or 911) directly."
        )

    delivery: Dict[str, object] = {
        "live_alert_requested": bool(body.send_live_alert),
        "queued": bool(email_queued or sms_queued),
        "deduplicated": deduplicated,
        "email_queued": email_queued,
        "sms_queued": sms_queued,
        "email_sent": email_sent,
        "sms_sent": sms_sent,
        "notified": bool(email_sent or sms_sent),
        "channels": channels_active,
    }

    return {
        "share_id": updated_row["share_id"],
        "sos_triggered": updated_row["sos_triggered"],
        "sos_triggered_at": updated_row["sos_triggered_at"],
        "sos_note": updated_row["sos_note"],
        "status": "sos",
        "delivery": delivery,
        "alert_notice": alert_notice,
    }


@router.post("/sos/{share_id}/clear")
def clear_safety_sos(
    share_id: UUID,
    background_tasks: BackgroundTasks,
    body: Optional[SafetySosClearRequest] = None,
    current_user: CurrentUser = Depends(get_current_user),
):
    clean_note = body.note.strip() if body and body.note and body.note.strip() else None
    now = datetime.now(timezone.utc)
    attendee_name = current_user.full_name or "A Pheals member"
    clear_alert_ids: List[str] = []

    try:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT s.share_id::text,
                           s.share_token,
                           s.trusted_contact_name,
                           s.trusted_contact_email,
                           s.trusted_contact_phone,
                           s.check_in_deadline,
                           s.expires_at,
                           s.checked_in_safe,
                           s.sos_triggered,
                           s.sos_triggered_at,
                           s.sos_note,
                           e.title AS event_title,
                           COALESCE(e.venue_name, 'Red Deer, AB') AS venue_name
                    FROM public.safety_shares s
                    JOIN public.events e ON e.event_id = s.event_id
                    WHERE s.share_id = %s
                      AND s.user_id = %s
                      AND s.revoked = FALSE
                    FOR UPDATE OF s;
                    """,
                    (share_id, current_user.user_id),
                )
                existing = cur.fetchone()
                if not existing:
                    raise HTTPException(status_code=404, detail="Safety share record not found.")

                if not existing["sos_triggered"]:
                    return {
                        "share_id": existing["share_id"],
                        "sos_triggered": False,
                        "sos_note": None,
                        "status": _compute_safety_state(existing, now),
                        "already_cleared": True,
                        "notified_queued": False,
                        "alert_notice": "No active SOS alert to clear.",
                    }

                cur.execute(
                    """
                    UPDATE public.safety_shares
                    SET sos_triggered = FALSE,
                        sos_note = NULL
                    WHERE share_id = %s
                    RETURNING share_id::text,
                              check_in_deadline,
                              expires_at,
                              checked_in_safe,
                              sos_triggered,
                              sos_note;
                    """,
                    (share_id,),
                )
                updated_row = cur.fetchone()
                _cancel_pending_outbox(cur, share_id, alert_type="sos")

                clear_alert_ids = _enqueue_sos_cleared_alerts(
                    cur=cur,
                    share_row=existing,
                    attendee_name=attendee_name,
                    clear_epoch=int(now.timestamp()),
                    note=clean_note,
                    confirmed_safe=False,
                )
            conn.commit()
    except HTTPException:
        raise
    except psycopg.Error as exc:
        print(f"[safety.clear_safety_sos] DB error: {exc}")
        raise HTTPException(status_code=400, detail=f"Could not clear SOS alert: {_db_error_detail(exc)}")

    if clear_alert_ids:
        background_tasks.add_task(_drain_outbox_bg, clear_alert_ids)

    contact_name = existing["trusted_contact_name"] or "your contact"
    alert_notice = (
        f"SOS cleared. Update queued for {contact_name}."
        if clear_alert_ids
        else f"SOS cleared on your status link. Let {contact_name} know directly that you are okay."
    )
    return {
        "share_id": updated_row["share_id"],
        "sos_triggered": updated_row["sos_triggered"],
        "sos_note": updated_row["sos_note"],
        "status": _compute_safety_state(updated_row, now),
        "already_cleared": False,
        "notified_queued": bool(clear_alert_ids),
        "alert_notice": alert_notice,
    }


def _ping_cron_heartbeat() -> None:
    if not SAFETY_CRON_HEARTBEAT_URL:
        return
    try:
        httpx.get(SAFETY_CRON_HEARTBEAT_URL, timeout=5.0)
    except Exception as exc:
        print(f"[safety.cron.heartbeat] ping failed: {exc}")


def process_overdue_safety_shares(limit: int = 50) -> dict:
    email_enabled = bool(RESEND_API_KEY)
    sms_enabled = _has_twilio_config()
    claimed: List[dict] = []
    enqueued = 0

    if email_enabled or sms_enabled:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    WITH due AS (
                        SELECT s.share_id
                        FROM public.safety_shares s
                        WHERE s.revoked = FALSE
                          AND s.checked_in_safe = FALSE
                          AND s.sos_triggered = FALSE
                          AND s.overdue_notified_at IS NULL
                          AND s.check_in_deadline <= NOW()
                          AND s.expires_at > NOW()
                          AND (
                              (%s AND s.trusted_contact_email IS NOT NULL)
                              OR (%s AND s.trusted_contact_phone IS NOT NULL)
                          )
                        ORDER BY s.check_in_deadline ASC
                        LIMIT %s
                        FOR UPDATE SKIP LOCKED
                    )
                    UPDATE public.safety_shares s
                    SET overdue_notified_at = NOW()
                    FROM due, public.users u, public.events e
                    WHERE s.share_id = due.share_id
                      AND u.user_id = s.user_id
                      AND e.event_id = s.event_id
                    RETURNING s.share_id::text,
                              s.share_token,
                              s.check_in_deadline,
                              s.trusted_contact_name,
                              s.trusted_contact_email,
                              s.trusted_contact_phone,
                              COALESCE(u.full_name, 'A Pheals member') AS attendee_name,
                              e.title AS event_title,
                              COALESCE(e.venue_name, 'Red Deer, AB') AS venue_name;
                    """,
                    (email_enabled, sms_enabled, max(1, min(200, int(limit)))),
                )
                claimed = cur.fetchall()

                for row in claimed:
                    deadline_epoch = int(_ensure_utc(row["check_in_deadline"]).timestamp())
                    payload_json = json.dumps(
                        {
                            "contact_name": row["trusted_contact_name"] or "your contact",
                            "attendee_name": row["attendee_name"],
                            "event_title": row["event_title"],
                            "venue_name": row["venue_name"],
                            "share_url": f"{FRONTEND_URL}/safety/{row['share_token']}",
                            "note": None,
                        }
                    )
                    targets: List[Tuple[str, str]] = []
                    if email_enabled and row.get("trusted_contact_email"):
                        targets.append(("email", row["trusted_contact_email"]))
                    if sms_enabled and row.get("trusted_contact_phone"):
                        targets.append(("sms", row["trusted_contact_phone"]))

                    for ch, recipient in targets:
                        cur.execute(
                            """
                            INSERT INTO public.safety_alert_outbox (
                                share_id, alert_type, channel, recipient,
                                idempotency_key, payload, max_attempts
                            )
                            VALUES (%s, 'overdue', %s, %s, %s, %s::jsonb, %s)
                            ON CONFLICT (idempotency_key) DO NOTHING
                            RETURNING alert_id::text;
                            """,
                            (
                                row["share_id"],
                                ch,
                                recipient,
                                f"overdue/{row['share_id']}/{deadline_epoch}/{ch}",
                                payload_json,
                                OUTBOX_MAX_ATTEMPTS,
                            ),
                        )
                        if cur.fetchone():
                            enqueued += 1
            conn.commit()

    drain_result = drain_safety_alert_outbox(limit=max(limit * 2, 50))
    _ping_cron_heartbeat()
    return {
        "checked": len(claimed),
        "enqueued": enqueued,
        "notified": drain_result["sent"],
        "purged_pii": drain_result["purged_pii"],
        "purged_expired_shares": drain_result["purged_expired_shares"],
        "outbox": drain_result,
    }


@router.post("/internal/process-overdue")
def trigger_overdue_checkins(x_cron_secret: str = Header(default="", alias="X-Cron-Secret")):
    if not SAFETY_CRON_SECRET:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="SAFETY_CRON_SECRET is not configured.",
        )
    if not x_cron_secret or not hmac.compare_digest(x_cron_secret.strip(), SAFETY_CRON_SECRET):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid cron secret.")
    return process_overdue_safety_shares()


@router.delete("/{share_id}")
def revoke_safety_share(share_id: UUID, current_user: CurrentUser = Depends(get_current_user)):
    try:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE public.safety_shares
                    SET revoked = TRUE,
                        trusted_contact_email = NULL,
                        trusted_contact_phone = NULL
                    WHERE share_id = %s AND user_id = %s AND revoked = FALSE
                    RETURNING share_id::text;
                    """,
                    (share_id, current_user.user_id),
                )
                revoked = cur.fetchone()
                if revoked:
                    _cancel_pending_outbox(cur, share_id)
                    _purge_outbox_pii(cur, share_id)
            conn.commit()
    except psycopg.Error as exc:
        print(f"[safety.revoke_safety_share] DB error: {exc}")
        raise HTTPException(status_code=400, detail=f"Could not revoke safety link: {_db_error_detail(exc)}")

    if not revoked:
        raise HTTPException(status_code=404, detail="Safety share record not found.")
    return {"status": "revoked", "share_id": revoked["share_id"]}