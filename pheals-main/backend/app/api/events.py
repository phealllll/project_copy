import html
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Literal, Optional
from uuid import UUID

import httpx
import psycopg
import stripe
from dotenv import load_dotenv
from fastapi import APIRouter, BackgroundTasks, Body, Depends, HTTPException, Query, status
from fastapi.responses import JSONResponse
from psycopg.rows import dict_row
from pydantic import BaseModel, Field, field_validator, model_validator

from app.api.auth import CurrentUser, get_current_user, require_host
from app.api.notifications import (
    notify_attendees_event_cancelled,
    notify_host_followers_new_event,
)

ROOT_ENV = Path(__file__).resolve().parents[3] / ".env"
BACKEND_ENV = Path(__file__).resolve().parents[2] / ".env"
load_dotenv(dotenv_path=ROOT_ENV if ROOT_ENV.exists() else BACKEND_ENV)

DATABASE_URL = os.getenv("SUPABASE_DB_URL") or os.getenv("DATABASE_URL") or ""
STRIPE_SECRET_KEY = (os.getenv("STRIPE_SECRET_KEY") or "").strip()
RESEND_API_KEY = (os.getenv("RESEND_API_KEY") or "").strip()
EVENTS_FROM_EMAIL = (
    os.getenv("EVENTS_FROM_EMAIL")
    or os.getenv("SAFETY_FROM_EMAIL")
    or "Pheals <notifications@pheals.ca>"
).strip()

router = APIRouter(prefix="/events", tags=["Events & Map Discovery"])

ListingType = Literal["verified_host", "community_curated"]


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _clean_http_url(value: Optional[str], field_label: str = "URL") -> Optional[str]:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if not (cleaned.startswith("https://") or cleaned.startswith("http://")):
        raise ValueError(f"{field_label} must start with http:// or https://")
    return cleaned


class EventCreateRequest(BaseModel):
    title: str = Field(min_length=3, max_length=140)
    description: Optional[str] = Field(default=None, max_length=2000)
    venue_name: str = Field(min_length=2, max_length=140)
    venue_address: Optional[str] = Field(default=None, max_length=240)
    latitude: float = Field(ge=-90.0, le=90.0)
    longitude: float = Field(ge=-180.0, le=180.0)
    category_tag: str = Field(min_length=2, max_length=50)
    capacity: int = Field(gt=0, le=5000)
    ticket_price_cents: int = Field(default=0, ge=0, le=100000)
    starts_at: datetime
    ends_at: datetime
    listing_type: ListingType = "verified_host"
    external_url: Optional[str] = Field(default=None, max_length=500)
    flyer_url: Optional[str] = Field(default=None, max_length=500)

    @field_validator("external_url")
    @classmethod
    def validate_external_url(cls, v: Optional[str]) -> Optional[str]:
        return _clean_http_url(v, "Website link")

    @field_validator("flyer_url")
    @classmethod
    def validate_flyer_url(cls, v: Optional[str]) -> Optional[str]:
        return _clean_http_url(v, "Flier image URL")

    @model_validator(mode="after")
    def validate_times(self):
        if _ensure_utc(self.ends_at) <= _ensure_utc(self.starts_at):
            raise ValueError("End time must be after start time")
        return self


class EventUpdateRequest(BaseModel):
    title: Optional[str] = Field(default=None, min_length=3, max_length=140)
    description: Optional[str] = Field(default=None, max_length=2000)
    venue_name: Optional[str] = Field(default=None, min_length=2, max_length=140)
    venue_address: Optional[str] = Field(default=None, max_length=240)
    latitude: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    longitude: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    category_tag: Optional[str] = Field(default=None, min_length=2, max_length=50)
    capacity: Optional[int] = Field(default=None, gt=0, le=5000)
    ticket_price_cents: Optional[int] = Field(default=None, ge=0, le=100000)
    starts_at: Optional[datetime] = None
    ends_at: Optional[datetime] = None
    listing_type: Optional[ListingType] = None
    external_url: Optional[str] = Field(default=None, max_length=500)
    flyer_url: Optional[str] = Field(default=None, max_length=500)

    @field_validator("external_url")
    @classmethod
    def validate_external_url(cls, v: Optional[str]) -> Optional[str]:
        return _clean_http_url(v, "Website link")

    @field_validator("flyer_url")
    @classmethod
    def validate_flyer_url(cls, v: Optional[str]) -> Optional[str]:
        return _clean_http_url(v, "Flier image URL")


class EventCancelRequest(BaseModel):
    reason: Optional[str] = Field(default=None, max_length=300)


def _refund_payment_intent(event_id: UUID, ticket_id: str, payment_intent_id: str) -> None:
    """Issue a full refund on a destination charge (reversing host transfer and application fee)."""
    stripe.api_key = STRIPE_SECRET_KEY
    metadata = {"event_id": str(event_id), "ticket_id": ticket_id}

    try:
        stripe.Refund.create(
            payment_intent=payment_intent_id,
            reverse_transfer=True,
            refund_application_fee=True,
            reason="requested_by_customer",
            metadata=metadata,
            idempotency_key=f"pheals-event-cancel-{event_id}-{ticket_id}",
        )
        return
    except stripe.error.InvalidRequestError as exc:
        err_code = getattr(exc, "code", None)
        err_msg = str(exc).lower()
        if err_code == "charge_already_refunded" or "already been refunded" in err_msg:
            return
        if "transfer" in err_msg or "application fee" in err_msg or "application_fee" in err_msg:
            try:
                stripe.Refund.create(
                    payment_intent=payment_intent_id,
                    reason="requested_by_customer",
                    metadata=metadata,
                    idempotency_key=f"pheals-event-cancel-direct-{event_id}-{ticket_id}",
                )
                return
            except stripe.error.InvalidRequestError as fallback_exc:
                fb_code = getattr(fallback_exc, "code", None)
                if fb_code == "charge_already_refunded" or "already been refunded" in str(fallback_exc).lower():
                    return
                raise
        raise


def _flush_cancel_email_statuses(sent_ids: List[str], failed_ids: List[str]) -> None:
    if not DATABASE_URL or (not sent_ids and not failed_ids):
        return
    try:
        with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
            if sent_ids:
                cur.execute(
                    """
                    UPDATE public.tickets
                    SET cancellation_email_status = 'sent',
                        cancellation_email_sent_at = NOW()
                    WHERE ticket_id = ANY(%s::uuid[])
                      AND cancellation_email_status = 'pending';
                    """,
                    (sent_ids,),
                )
            if failed_ids:
                cur.execute(
                    """
                    UPDATE public.tickets
                    SET cancellation_email_status = 'failed'
                    WHERE ticket_id = ANY(%s::uuid[])
                      AND cancellation_email_status = 'pending';
                    """,
                    (failed_ids,),
                )
            conn.commit()
    except Exception as exc:
        print(f"[events.cancel.email] Failed to persist delivery status: {exc}")


def _notify_cancelled_event_attendees_bg(
    event_id: str,
    event_title: str,
    venue_name: str,
    reason: Optional[str],
    recipients: List[dict],
) -> None:
    """Send cancellation emails with bounded worker budget and persist per-ticket delivery state."""
    if not RESEND_API_KEY or not recipients:
        return

    safe_title = html.escape(event_title)
    safe_venue = html.escape(venue_name or "Red Deer, AB")
    reason_text = f"Reason from host: {reason}\n\n" if reason else ""
    reason_html = (
        f'<p style="margin:12px 0;padding:12px;background:#F4F4F5;border-radius:8px;color:#18181B;">'
        f'<strong>Note from host:</strong> {html.escape(reason)}</p>'
        if reason
        else ""
    )

    deadline = time.monotonic() + 30.0
    consecutive_provider_failures = 0
    sent_ticket_ids: List[str] = []
    failed_ticket_ids: List[str] = []

    try:
        with httpx.Client(timeout=httpx.Timeout(5.0, connect=3.0)) as client:
            for rec in recipients:
                if time.monotonic() >= deadline:
                    print(
                        f"[events.cancel.email] Time budget reached for event={event_id}; "
                        "remaining tickets stay pending for host retry."
                    )
                    break

                to_email = (rec.get("email") or "").strip()
                ticket_id = (rec.get("ticket_id") or "").strip()
                if not to_email:
                    continue
                attendee_name = rec.get("full_name") or "there"
                is_paid = bool(rec.get("is_paid"))

                refund_text = (
                    "A full refund has been initiated to your original payment method and typically appears within 5–10 business days."
                    if is_paid
                    else "Your free RSVP has been cancelled — no further action is needed."
                )
                text_body = (
                    f"Hi {attendee_name},\n\n"
                    f"The host has cancelled {event_title} ({venue_name or 'Red Deer, AB'}).\n\n"
                    f"{reason_text}"
                    f"{refund_text}\n\n"
                    "— The Pheals Team"
                )
                html_body = f"""
                <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:20px;color:#18181B;">
                  <div style="background:#5B2C4A;color:#FFFFFF;padding:14px 18px;border-radius:10px;font-weight:bold;font-size:16px;">
                    Event Cancelled: {safe_title}
                  </div>
                  <p style="margin-top:16px;">Hi {html.escape(attendee_name)},</p>
                  <p>The host has cancelled <strong>{safe_title}</strong> at <strong>{safe_venue}</strong>.</p>
                  {reason_html}
                  <p>{html.escape(refund_text)}</p>
                  <p style="font-size:12px;color:#71717A;margin-top:20px;">— The Pheals Team</p>
                </div>
                """
                try:
                    resp = client.post(
                        "https://api.resend.com/emails",
                        headers={
                            "Authorization": f"Bearer {RESEND_API_KEY}",
                            "Content-Type": "application/json",
                            "Idempotency-Key": f"event-cancel/{event_id}/{ticket_id or to_email}"[:256],
                        },
                        json={
                            "from": EVENTS_FROM_EMAIL,
                            "to": [to_email],
                            "subject": f"Event Cancelled: {event_title}",
                            "text": text_body,
                            "html": html_body,
                        },
                    )
                    if resp.status_code < 300:
                        consecutive_provider_failures = 0
                        if ticket_id:
                            sent_ticket_ids.append(ticket_id)
                    elif resp.status_code in (400, 422):
                        print(f"[events.cancel.email] Permanent rejection for {to_email}: {resp.status_code} {resp.text[:160]}")
                        if ticket_id:
                            failed_ticket_ids.append(ticket_id)
                    else:
                        consecutive_provider_failures += 1
                        print(f"[events.cancel.email] Retryable failure for {to_email}: {resp.status_code} {resp.text[:160]}")
                        if consecutive_provider_failures >= 3:
                            print(
                                f"[events.cancel.email] Pausing batch for event={event_id} after 3 provider failures; "
                                "remaining tickets stay pending for retry."
                            )
                            break
                except Exception as exc:
                    consecutive_provider_failures += 1
                    print(f"[events.cancel.email] Transport error sending to {to_email}: {exc}")
                    if consecutive_provider_failures >= 3:
                        print(
                            f"[events.cancel.email] Pausing batch for event={event_id} after 3 transport errors; "
                            "remaining tickets stay pending for retry."
                        )
                        break

                if len(sent_ticket_ids) + len(failed_ticket_ids) >= 25:
                    _flush_cancel_email_statuses(sent_ticket_ids, failed_ticket_ids)
                    sent_ticket_ids.clear()
                    failed_ticket_ids.clear()
    finally:
        _flush_cancel_email_statuses(sent_ticket_ids, failed_ticket_ids)


@router.post("", status_code=status.HTTP_201_CREATED)
def create_event(
    body: EventCreateRequest,
    background_tasks: BackgroundTasks,
    host: CurrentUser = Depends(require_host),
):
    clean_category = body.category_tag.strip().lower()
    effective_listing_type = body.listing_type if host.role == "admin" else "verified_host"
    clean_venue_name = body.venue_name.strip()
    effective_venue_address = (
        body.venue_address.strip()
        if body.venue_address and body.venue_address.strip()
        else clean_venue_name
    )

    host_org_name = host.organization_name or host.full_name or "Pheals Host"

    try:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT host_id, organization_name FROM public.hosts WHERE host_id = %s;",
                    (host.user_id,),
                )
                host_row = cur.fetchone()
                if not host_row:
                    raise HTTPException(
                        status_code=403,
                        detail="Your host account is not fully set up yet. Please contact Pheals support.",
                    )
                if host_row.get("organization_name"):
                    host_org_name = host_row["organization_name"]

                cur.execute(
                    """
                    INSERT INTO public.events (
                        host_id, title, description, venue_name, venue_address, location,
                        category_tag, capacity, ticket_price_cents,
                        starts_at, ends_at, listing_type, external_url, flyer_url
                    )
                    VALUES (
                        %s, %s, %s, %s, %s,
                        ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography,
                        %s, %s, %s, %s, %s, %s, %s, %s
                    )
                    RETURNING event_id, host_id, title, description, venue_name, venue_address,
                              ST_Y(location::geometry) AS latitude,
                              ST_X(location::geometry) AS longitude,
                              category_tag, capacity, ticket_price_cents,
                              starts_at, ends_at, listing_type, external_url, flyer_url, created_at;
                    """,
                    (
                        host.user_id,
                        body.title.strip(),
                        body.description.strip() if body.description else None,
                        clean_venue_name,
                        effective_venue_address,
                        body.longitude,
                        body.latitude,
                        clean_category,
                        body.capacity,
                        body.ticket_price_cents,
                        _ensure_utc(body.starts_at),
                        _ensure_utc(body.ends_at),
                        effective_listing_type,
                        body.external_url,
                        body.flyer_url,
                    ),
                )
                created = cur.fetchone()

                chat_id = None
                cur.execute("SELECT to_regclass('public.group_chats') IS NOT NULL AS exists;")
                if bool(cur.fetchone()["exists"]):
                    cur.execute("SAVEPOINT sp_group_chat;")
                    try:
                        cur.execute(
                            "SELECT chat_id FROM public.group_chats WHERE event_id = %s LIMIT 1;",
                            (created["event_id"],),
                        )
                        existing_chat = cur.fetchone()
                        if existing_chat:
                            chat_id = existing_chat["chat_id"]
                        else:
                            cur.execute(
                                "INSERT INTO public.group_chats (event_id) VALUES (%s) RETURNING chat_id;",
                                (created["event_id"],),
                            )
                            new_chat = cur.fetchone()
                            chat_id = new_chat["chat_id"] if new_chat else None
                        cur.execute("RELEASE SAVEPOINT sp_group_chat;")
                    except psycopg.Error as chat_exc:
                        cur.execute("ROLLBACK TO SAVEPOINT sp_group_chat;")
                        print(f"[events.create_event] group_chats insert skipped: {chat_exc}")
            conn.commit()
    except HTTPException:
        raise
    except psycopg.Error as exc:
        err_msg = getattr(getattr(exc, "diag", None), "message_primary", None) or str(exc)
        print(f"[events.create_event] DB error: {exc}")
        raise HTTPException(status_code=400, detail=f"Could not publish event: {err_msg}")
    except Exception as exc:
        print(f"[events.create_event] Unexpected error: {exc}")
        raise HTTPException(status_code=500, detail="Could not publish event right now.")

    background_tasks.add_task(
        notify_host_followers_new_event,
        host.user_id,
        host_org_name,
        created["event_id"],
        created["title"],
        created["venue_name"],
        created["starts_at"].isoformat() if created.get("starts_at") else None,
    )

    return {**created, "chat_id": chat_id}


@router.get("/host/mine")
def get_my_hosted_events(host: CurrentUser = Depends(require_host)):
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    e.event_id,
                    e.host_id,
                    e.title,
                    e.description,
                    e.venue_name,
                    e.venue_address,
                    ST_Y(e.location::geometry) AS latitude,
                    ST_X(e.location::geometry) AS longitude,
                    e.category_tag,
                    e.capacity,
                    e.ticket_price_cents,
                    e.listing_type,
                    e.external_url,
                    e.flyer_url,
                    e.starts_at,
                    e.ends_at,
                    e.cancelled_at,
                    e.cancellation_reason,
                    (e.cancelled_at IS NOT NULL) AS is_cancelled,
                    e.created_at,
                    (e.ends_at < NOW()) AS is_past,
                    (
                        COALESCE(e.is_promoted_pin, FALSE)
                        AND (to_jsonb(e)->>'promoted_until') IS NOT NULL
                        AND (to_jsonb(e)->>'promoted_until')::timestamptz > NOW()
                    ) AS is_promoted_pin,
                    (to_jsonb(e)->>'promoted_until') AS promoted_until,
                    COALESCE(h.organization_name, 'Pheals Host') AS host_name,
                    COALESCE(h.verified_venue_badge, FALSE) AS verified_venue_badge,
                    COUNT(t.ticket_id) FILTER (WHERE t.status IN ('issued', 'checked_in')) AS tickets_sold,
                    COUNT(t.ticket_id) FILTER (WHERE t.status = 'checked_in') AS checked_in_count,
                    COUNT(t.ticket_id) FILTER (
                        WHERE e.cancelled_at IS NOT NULL
                          AND t.cancellation_email_status = 'pending'
                    ) AS pending_cancellation_emails,
                    COUNT(t.ticket_id) FILTER (
                        WHERE e.cancelled_at IS NOT NULL
                          AND t.cancellation_email_status = 'failed'
                    ) AS failed_cancellation_emails
                FROM public.events e
                LEFT JOIN public.hosts h ON h.host_id = e.host_id
                LEFT JOIN public.tickets t ON t.event_id = e.event_id
                WHERE e.host_id = %s
                GROUP BY e.event_id, h.organization_name, h.verified_venue_badge
                ORDER BY e.starts_at DESC;
                """,
                (host.user_id,),
            )
            events = cur.fetchall()

    return {"count": len(events), "events": events}


@router.get("/following")
def get_following_events(
    category: Optional[str] = Query(default=None, max_length=50),
    current_user: CurrentUser = Depends(get_current_user),
):
    clean_category = category.strip().lower() if category else None

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    e.event_id,
                    e.host_id,
                    e.title,
                    e.description,
                    e.venue_name,
                    e.venue_address,
                    ST_Y(e.location::geometry) AS latitude,
                    ST_X(e.location::geometry) AS longitude,
                    e.category_tag,
                    e.capacity,
                    e.ticket_price_cents,
                    e.listing_type,
                    e.external_url,
                    e.flyer_url,
                    (
                        COALESCE(e.is_promoted_pin, FALSE)
                        AND (to_jsonb(e)->>'promoted_until') IS NOT NULL
                        AND (to_jsonb(e)->>'promoted_until')::timestamptz > NOW()
                    ) AS is_promoted_pin,
                    (
                        COALESCE(e.is_promoted_pin, FALSE)
                        AND (to_jsonb(e)->>'promoted_until') IS NOT NULL
                        AND (to_jsonb(e)->>'promoted_until')::timestamptz > NOW()
                    ) AS is_promoted,
                    (to_jsonb(e)->>'promoted_until') AS promoted_until,
                    e.starts_at,
                    e.ends_at,
                    e.created_at,
                    COALESCE(h.organization_name, 'Pheals Host') AS host_name,
                    h.avatar_url AS host_avatar_url,
                    COALESCE(h.verified_venue_badge, FALSE) AS verified_venue_badge,
                    COUNT(t.ticket_id) FILTER (WHERE t.status IN ('issued', 'checked_in')) AS tickets_sold
                FROM public.host_follows hf
                JOIN public.events e ON e.host_id = hf.host_id
                JOIN public.hosts h ON h.host_id = e.host_id
                LEFT JOIN public.tickets t ON t.event_id = e.event_id
                WHERE hf.follower_id = %s
                  AND e.ends_at >= NOW()
                  AND e.cancelled_at IS NULL
                  AND (%s::text IS NULL OR e.category_tag = %s)
                GROUP BY e.event_id, h.organization_name, h.avatar_url, h.verified_venue_badge
                ORDER BY e.starts_at ASC, e.created_at DESC;
                """,
                (current_user.user_id, clean_category, clean_category),
            )
            events = cur.fetchall()

    return {"count": len(events), "events": events}


@router.get("/nearby")
def discover_nearby_events(
    lat: float = Query(default=52.2681, ge=-90.0, le=90.0, description="Defaults to Red Deer center"),
    lng: float = Query(default=-113.8112, ge=-180.0, le=180.0),
    radius_km: float = Query(default=15.0, gt=0.5, le=100.0),
    category: Optional[str] = Query(default=None, max_length=50),
):
    radius_meters = radius_km * 1000.0
    clean_category = category.strip().lower() if category else None

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    e.event_id,
                    e.host_id,
                    e.title,
                    e.description,
                    e.venue_name,
                    e.venue_address,
                    ST_Y(e.location::geometry) AS latitude,
                    ST_X(e.location::geometry) AS longitude,
                    ROUND((ST_Distance(
                        e.location,
                        ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography
                    ) / 1000.0)::numeric, 2) AS distance_km,
                    e.category_tag,
                    e.capacity,
                    e.ticket_price_cents,
                    e.listing_type,
                    e.external_url,
                    e.flyer_url,
                    (
                        COALESCE(e.is_promoted_pin, FALSE)
                        AND (to_jsonb(e)->>'promoted_until') IS NOT NULL
                        AND (to_jsonb(e)->>'promoted_until')::timestamptz > NOW()
                    ) AS is_promoted_pin,
                    (
                        COALESCE(e.is_promoted_pin, FALSE)
                        AND (to_jsonb(e)->>'promoted_until') IS NOT NULL
                        AND (to_jsonb(e)->>'promoted_until')::timestamptz > NOW()
                    ) AS is_promoted,
                    (to_jsonb(e)->>'promoted_until') AS promoted_until,
                    e.starts_at,
                    e.ends_at,
                    COALESCE(h.organization_name, 'Former Host') AS host_name,
                    h.avatar_url AS host_avatar_url,
                    COALESCE(h.verified_venue_badge, FALSE) AS verified_venue_badge,
                    COUNT(t.ticket_id) FILTER (WHERE t.status IN ('issued', 'checked_in')) AS tickets_sold
                FROM public.events e
                LEFT JOIN public.hosts h ON h.host_id = e.host_id
                LEFT JOIN public.tickets t ON t.event_id = e.event_id
                WHERE e.ends_at >= NOW()
                  AND e.cancelled_at IS NULL
                  AND ST_DWithin(
                      e.location,
                      ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography,
                      %s
                  )
                  AND (%s::text IS NULL OR e.category_tag = %s)
                GROUP BY e.event_id, h.organization_name, h.avatar_url, h.verified_venue_badge
                ORDER BY is_promoted_pin DESC, distance_km ASC, e.starts_at ASC;
                """,
                (lng, lat, lng, lat, radius_meters, clean_category, clean_category),
            )
            events = cur.fetchall()

    return {"count": len(events), "events": events}


@router.get("/clusters")
def get_crowd_clusters(
    lat: float = Query(default=52.2681, ge=-90.0, le=90.0),
    lng: float = Query(default=-113.8112, ge=-180.0, le=180.0),
    radius_km: float = Query(default=15.0, gt=0.5, le=100.0),
):
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT * FROM public.get_nearby_event_clusters(%s, %s, %s);",
                (lat, lng, radius_km * 1000.0),
            )
            clusters = cur.fetchall()
    return {"clusters": clusters}


@router.patch("/{event_id}")
def update_event(
    event_id: UUID,
    body: EventUpdateRequest,
    host: CurrentUser = Depends(require_host),
):
    fields = body.model_fields_set
    if not fields:
        raise HTTPException(status_code=400, detail="No fields provided to update.")

    try:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT
                        event_id,
                        host_id,
                        starts_at,
                        ends_at,
                        cancelled_at,
                        ST_Y(location::geometry) AS latitude,
                        ST_X(location::geometry) AS longitude
                    FROM public.events
                    WHERE event_id = %s
                    FOR UPDATE;
                    """,
                    (event_id,),
                )
                existing = cur.fetchone()
                if not existing:
                    raise HTTPException(status_code=404, detail="Event not found.")
                if str(existing["host_id"]) != str(host.user_id) and host.role != "admin":
                    raise HTTPException(status_code=403, detail="You can only edit events you host.")
                if existing["cancelled_at"] is not None:
                    raise HTTPException(status_code=409, detail="Cancelled events cannot be edited.")

                cur.execute(
                    """
                    SELECT COUNT(*) AS tickets_sold
                    FROM public.tickets
                    WHERE event_id = %s AND status IN ('issued', 'checked_in');
                    """,
                    (event_id,),
                )
                tickets_sold = int(cur.fetchone()["tickets_sold"] or 0)

                next_starts = (
                    _ensure_utc(body.starts_at)
                    if "starts_at" in fields and body.starts_at
                    else _ensure_utc(existing["starts_at"])
                )
                next_ends = (
                    _ensure_utc(body.ends_at)
                    if "ends_at" in fields and body.ends_at
                    else _ensure_utc(existing["ends_at"])
                )
                if next_ends <= next_starts:
                    raise HTTPException(status_code=422, detail="End time must be after start time.")

                if "capacity" in fields and body.capacity is not None:
                    if body.capacity < tickets_sold:
                        raise HTTPException(
                            status_code=400,
                            detail=f"Capacity cannot be lower than current reserved passes ({tickets_sold}).",
                        )

                updates = []
                params = []

                if "title" in fields and body.title is not None:
                    updates.append("title = %s")
                    params.append(body.title.strip())
                if "description" in fields:
                    updates.append("description = %s")
                    params.append(body.description.strip() if body.description else None)
                if "venue_name" in fields and body.venue_name is not None:
                    updates.append("venue_name = %s")
                    params.append(body.venue_name.strip())
                if "venue_address" in fields and body.venue_address and body.venue_address.strip():
                    updates.append("venue_address = %s")
                    params.append(body.venue_address.strip())
                if "category_tag" in fields and body.category_tag is not None:
                    updates.append("category_tag = %s")
                    params.append(body.category_tag.strip().lower())
                if "capacity" in fields and body.capacity is not None:
                    updates.append("capacity = %s")
                    params.append(body.capacity)
                if "ticket_price_cents" in fields and body.ticket_price_cents is not None:
                    updates.append("ticket_price_cents = %s")
                    params.append(body.ticket_price_cents)
                if "starts_at" in fields and body.starts_at is not None:
                    updates.append("starts_at = %s")
                    params.append(next_starts)
                if "ends_at" in fields and body.ends_at is not None:
                    updates.append("ends_at = %s")
                    params.append(next_ends)
                if "listing_type" in fields and body.listing_type is not None and host.role == "admin":
                    updates.append("listing_type = %s")
                    params.append(body.listing_type)
                if "external_url" in fields:
                    updates.append("external_url = %s")
                    params.append(body.external_url)
                if "flyer_url" in fields:
                    updates.append("flyer_url = %s")
                    params.append(body.flyer_url)
                if "latitude" in fields or "longitude" in fields:
                    new_lat = body.latitude if body.latitude is not None else float(existing["latitude"])
                    new_lng = body.longitude if body.longitude is not None else float(existing["longitude"])
                    updates.append("location = ST_SetSRID(ST_MakePoint(%s, %s), 4326)::geography")
                    params.extend([new_lng, new_lat])

                if not updates:
                    raise HTTPException(status_code=400, detail="No valid fields provided to update.")

                params.append(event_id)
                cur.execute(
                    f"""
                    UPDATE public.events
                    SET {', '.join(updates)}
                    WHERE event_id = %s
                    RETURNING event_id, host_id, title, description, venue_name, venue_address,
                              ST_Y(location::geometry) AS latitude,
                              ST_X(location::geometry) AS longitude,
                              category_tag, capacity, ticket_price_cents,
                              listing_type, external_url, flyer_url, starts_at, ends_at, created_at;
                    """,
                    params,
                )
                updated = cur.fetchone()
            conn.commit()
    except HTTPException:
        raise
    except psycopg.Error as exc:
        err_msg = getattr(getattr(exc, "diag", None), "message_primary", None) or str(exc)
        print(f"[events.update_event] DB error: {exc}")
        raise HTTPException(status_code=400, detail=f"Could not update event: {err_msg}")

    return updated


@router.post("/{event_id}/cancel")
def cancel_event_and_refund(
    event_id: UUID,
    background_tasks: BackgroundTasks,
    body: Optional[EventCancelRequest] = Body(default=None),
    host: CurrentUser = Depends(require_host),
):
    clean_reason = body.reason.strip() if body and body.reason and body.reason.strip() else None
    now_utc = datetime.now(timezone.utc)
    email_enabled = bool(RESEND_API_KEY)
    recipients_by_ticket: Dict[str, dict] = {}
    in_app_recipient_ids: List[str] = []

    # 1. Atomically mark cancelled FIRST under FOR UPDATE to halt new checkouts and webhooks
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT event_id, host_id, title, venue_name, ends_at, cancelled_at, cancellation_reason
                FROM public.events
                WHERE event_id = %s
                FOR UPDATE;
                """,
                (event_id,),
            )
            existing = cur.fetchone()
            if not existing:
                raise HTTPException(status_code=404, detail="Event not found.")
            if str(existing["host_id"]) != str(host.user_id) and host.role != "admin":
                raise HTTPException(status_code=403, detail="You can only cancel events you host.")

            was_already_cancelled = existing["cancelled_at"] is not None
            if not was_already_cancelled and existing["ends_at"] and _ensure_utc(existing["ends_at"]) <= now_utc:
                raise HTTPException(status_code=400, detail="Cannot cancel an event that has already ended.")

            cur.execute(
                """
                SELECT t.ticket_id::text,
                       t.user_id::text,
                       t.stripe_payment_intent_id,
                       u.email,
                       u.full_name
                FROM public.tickets t
                LEFT JOIN public.users u ON u.user_id = t.user_id
                WHERE t.event_id = %s
                  AND t.status IN ('issued', 'checked_in');
                """,
                (event_id,),
            )
            active_tickets = cur.fetchall()
            paid_tickets = [t for t in active_tickets if (t.get("stripe_payment_intent_id") or "").strip()]

            if paid_tickets and not STRIPE_SECRET_KEY:
                raise HTTPException(
                    status_code=503,
                    detail="Stripe is not configured on the server; paid tickets could not be refunded.",
                )

            if not was_already_cancelled:
                cur.execute(
                    """
                    UPDATE public.events
                    SET cancelled_at = NOW(),
                        cancellation_reason = %s
                    WHERE event_id = %s
                    RETURNING cancelled_at, cancellation_reason;
                    """,
                    (clean_reason, event_id),
                )
                cancelled_meta = cur.fetchone()
                cancelled_at = cancelled_meta["cancelled_at"]
                effective_reason = cancelled_meta["cancellation_reason"]
            else:
                cancelled_at = existing["cancelled_at"]
                effective_reason = existing["cancellation_reason"] or clean_reason

            cur.execute(
                """
                UPDATE public.tickets t
                SET status = 'cancelled',
                    cancellation_email_status = CASE
                        WHEN %s AND EXISTS (
                            SELECT 1
                            FROM public.users u
                            WHERE u.user_id = t.user_id
                              AND u.email IS NOT NULL
                              AND TRIM(u.email) <> ''
                        ) THEN 'pending'
                        ELSE NULL
                    END
                WHERE t.event_id = %s
                  AND t.status IN ('issued', 'checked_in')
                  AND (t.stripe_payment_intent_id IS NULL OR TRIM(t.stripe_payment_intent_id) = '');
                """,
                (email_enabled, event_id),
            )
            cancelled_free_count = cur.rowcount or 0

            cur.execute(
                "DELETE FROM public.event_buddy_matches WHERE event_id = %s;",
                (event_id,),
            )

            if not was_already_cancelled:
                in_app_recipient_ids = [t["user_id"] for t in active_tickets if t.get("user_id")]

            # Pick up both newly cancelled free tickets and any unsent emails from earlier interrupted batches
            if email_enabled:
                cur.execute(
                    """
                    SELECT t.ticket_id::text,
                           t.status,
                           t.stripe_payment_intent_id,
                           u.email,
                           u.full_name
                    FROM public.tickets t
                    JOIN public.users u ON u.user_id = t.user_id
                    WHERE t.event_id = %s
                      AND t.cancellation_email_status = 'pending'
                      AND u.email IS NOT NULL
                      AND TRIM(u.email) <> '';
                    """,
                    (event_id,),
                )
                for row in cur.fetchall():
                    recipients_by_ticket[row["ticket_id"]] = {
                        "ticket_id": row["ticket_id"],
                        "email": row["email"],
                        "full_name": row.get("full_name"),
                        "is_paid": bool((row.get("stripe_payment_intent_id") or "").strip())
                        or row.get("status") == "refunded",
                    }
        conn.commit()

    # Notify affected attendees in-app immediately (non-fatal, deduplicated per event)
    if in_app_recipient_ids:
        notify_attendees_event_cancelled(
            event_id=event_id,
            event_title=existing["title"],
            venue_name=existing.get("venue_name"),
            reason=effective_reason,
            recipient_user_ids=in_app_recipient_ids,
        )

    # 2. Refund all paid tickets outside the DB lock (event is already closed to new sales)
    refunded_count = 0
    failed_refunds: List[dict] = []

    for t in paid_tickets:
        tid = t["ticket_id"]
        pi_id = t["stripe_payment_intent_id"].strip()
        has_email = bool((t.get("email") or "").strip())
        next_email_status = "pending" if (email_enabled and has_email) else None
        try:
            _refund_payment_intent(event_id, tid, pi_id)
            with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE public.tickets
                    SET status = 'refunded',
                        cancellation_email_status = %s
                    WHERE ticket_id = %s AND status IN ('issued', 'checked_in');
                    """,
                    (next_email_status, tid),
                )
                conn.commit()
            refunded_count += 1
            if email_enabled and has_email:
                recipients_by_ticket[tid] = {
                    "ticket_id": tid,
                    "email": t["email"],
                    "full_name": t.get("full_name"),
                    "is_paid": True,
                }
        except Exception as exc:
            print(f"[events.cancel_event] Refund failed for ticket={tid} pi={pi_id}: {exc}")
            failed_refunds.append({"ticket_id": tid, "error": str(exc)[:200]})

    notification_recipients = list(recipients_by_ticket.values())
    emails_queued = bool(notification_recipients and email_enabled)

    if emails_queued:
        background_tasks.add_task(
            _notify_cancelled_event_attendees_bg,
            str(event_id),
            existing["title"],
            existing.get("venue_name") or "Red Deer, AB",
            effective_reason,
            notification_recipients,
        )

    # Return JSONResponse with background=background_tasks so 502 returns immediately
    # while still running queued cancellation emails in the background.
    if failed_refunds:
        return JSONResponse(
            status_code=502,
            content={
                "detail": (
                    f"Event is cancelled and new ticket sales are blocked. "
                    f"Refunded {refunded_count} paid ticket(s), but {len(failed_refunds)} refund(s) failed — "
                    "retry cancelling to finish the remaining refunds."
                )
            },
            background=background_tasks,
        )

    return {
        "status": "cancelled",
        "already_cancelled": bool(
            was_already_cancelled
            and refunded_count == 0
            and cancelled_free_count == 0
            and not emails_queued
        ),
        "event_id": str(event_id),
        "title": existing["title"],
        "cancelled_at": cancelled_at,
        "cancellation_reason": effective_reason,
        "refunded_tickets": refunded_count,
        "cancelled_free_tickets": cancelled_free_count,
        "attendees_notified_queued": emails_queued,
        "queued_email_count": len(notification_recipients) if email_enabled else 0,
    }


@router.delete("/{event_id}")
def delete_event(
    event_id: UUID,
    host: CurrentUser = Depends(require_host),
):
    try:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT event_id, host_id, title FROM public.events WHERE event_id = %s FOR UPDATE;",
                    (event_id,),
                )
                existing = cur.fetchone()
                if not existing:
                    raise HTTPException(status_code=404, detail="Event not found.")
                if str(existing["host_id"]) != str(host.user_id) and host.role != "admin":
                    raise HTTPException(status_code=403, detail="You can only delete events you host.")

                cur.execute(
                    """
                    SELECT COUNT(*) AS cnt
                    FROM public.tickets
                    WHERE event_id = %s AND status IN ('issued', 'checked_in');
                    """,
                    (event_id,),
                )
                if int(cur.fetchone()["cnt"] or 0) > 0:
                    raise HTTPException(
                        status_code=409,
                        detail=(
                            "Cannot delete an event with active passes. "
                            "Cancel the event via POST /events/{event_id}/cancel to release spots and refund attendees."
                        ),
                    )

                cur.execute("DELETE FROM public.events WHERE event_id = %s;", (event_id,))
            conn.commit()
    except HTTPException:
        raise
    except psycopg.errors.ForeignKeyViolation:
        raise HTTPException(
            status_code=409,
            detail="This event has historical tickets or memories linked to it. Use cancel instead of delete.",
        )
    except psycopg.Error as exc:
        err_msg = getattr(getattr(exc, "diag", None), "message_primary", None) or str(exc)
        print(f"[events.delete_event] DB error: {exc}")
        raise HTTPException(status_code=400, detail=f"Could not delete event: {err_msg}")

    return {"status": "deleted", "event_id": str(event_id), "title": existing["title"]}


@router.get("/{event_id}/buddies")
def get_event_buddy_matches(
    event_id: UUID,
    current_user: CurrentUser = Depends(get_current_user),
):
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT 1 FROM public.tickets
                WHERE event_id = %s AND user_id = %s AND status IN ('issued', 'checked_in');
                """,
                (event_id, current_user.user_id),
            )
            if not cur.fetchone():
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Reserve or purchase a ticket first to unlock matched event buddies.",
                )

            cur.execute(
                """
                SELECT
                    m.matched_buddy_id AS user_id,
                    u.full_name,
                    (COALESCE(u.is_verified, FALSE) OR COALESCE(u.is_liveness_verified, FALSE)) AS is_verified,
                    u.attendance_streak,
                    ROUND((m.similarity_score * 100)::numeric, 1) AS match_percent,
                    m.shared_tags
                FROM public.event_buddy_matches m
                JOIN public.users u ON u.user_id = m.matched_buddy_id
                WHERE m.event_id = %s AND m.user_id = %s
                ORDER BY m.similarity_score DESC;
                """,
                (event_id, current_user.user_id),
            )
            buddies = cur.fetchall()

    return {"event_id": event_id, "buddies": buddies}