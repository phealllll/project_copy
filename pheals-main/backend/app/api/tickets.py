import hashlib
import hmac
import os
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional
from uuid import UUID, uuid4

import psycopg
from dotenv import load_dotenv
from fastapi import APIRouter, Body, Depends, File, HTTPException, UploadFile, status
from psycopg.rows import dict_row
from pydantic import BaseModel, Field

from app.api.auth import CurrentUser, get_current_user, validate_user_owned_storage_ref
from app.api.events import require_host
from app.storage_utils import (
    AVATAR_BUCKET,
    GALLERY_BUCKET,
    LEGACY_AVATAR_BUCKET,
    compress_image_bytes,
    create_signed_urls,
    delete_storage_object,
    extract_storage_path_from_public_url,
    is_owned_private_path,
    upload_storage_object,
)

ROOT_ENV = Path(__file__).resolve().parents[3] / ".env"
BACKEND_ENV = Path(__file__).resolve().parents[2] / ".env"
load_dotenv(dotenv_path=ROOT_ENV if ROOT_ENV.exists() else BACKEND_ENV)

DATABASE_URL = os.getenv("SUPABASE_DB_URL") or os.getenv("DATABASE_URL") or ""
_RAW_QR_SECRET = (os.getenv("QR_SIGNING_SECRET") or os.getenv("SUPABASE_JWT_SECRET") or "").strip()
if not _RAW_QR_SECRET:
    raise RuntimeError("Missing QR_SIGNING_SECRET or SUPABASE_JWT_SECRET environment variable.")
QR_SIGNING_SECRET = _RAW_QR_SECRET.encode("utf-8")

FALLBACK_EVENT_DURATION = timedelta(hours=4)
MAX_MEMORY_UPLOAD_BYTES = 10 * 1024 * 1024
MEMORY_UPLOAD_WINDOW_SECONDS = 600.0
MEMORY_UPLOAD_MAX_PER_WINDOW = 12

_memory_upload_lock = threading.Lock()
_memory_upload_timestamps: dict[str, deque[float]] = defaultdict(deque)

router = APIRouter(prefix="/tickets", tags=["Ticketing & QR Check-In"])


class TicketReserveRequest(BaseModel):
    event_id: UUID
    promo_media_consent: bool = Field(default=False)


class TicketReservePathRequest(BaseModel):
    promo_media_consent: bool = Field(default=False)


class DoorScanRequest(BaseModel):
    qr_token: str = Field(min_length=10, max_length=256)


class EventMemoryPayload(BaseModel):
    photo_url: Optional[str] = None
    caption: Optional[str] = Field(default=None, max_length=240)


def generate_qr_token(ticket_id: UUID, event_id: UUID, user_id: UUID) -> str:
    payload = f"{ticket_id}:{event_id}:{user_id}".encode("utf-8")
    sig = hmac.new(QR_SIGNING_SECRET, payload, hashlib.sha256).hexdigest()[:24]
    return f"{ticket_id}.{sig}"


def verify_qr_signature(ticket_id: UUID, event_id: UUID, user_id: UUID, provided_sig: str) -> bool:
    expected = generate_qr_token(ticket_id, event_id, user_id).split(".")[1]
    return hmac.compare_digest(expected, provided_sig)


def extract_short_code(qr_token: Optional[str]) -> str:
    if not qr_token or "." not in qr_token:
        return "------"
    return qr_token.split(".")[-1][-6:].upper()


def _parse_utc_datetime(val) -> Optional[datetime]:
    if val is None:
        return None
    if isinstance(val, datetime):
        return val.replace(tzinfo=timezone.utc) if val.tzinfo is None else val.astimezone(timezone.utc)
    if isinstance(val, str):
        cleaned = val.strip()
        if not cleaned:
            return None
        if cleaned.endswith("Z"):
            cleaned = cleaned[:-1] + "+00:00"
        try:
            dt = datetime.fromisoformat(cleaned)
            return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)
        except ValueError:
            return None
    return None


def _is_event_ended(ends_at, starts_at, now_utc: datetime) -> bool:
    end_dt = _parse_utc_datetime(ends_at)
    if end_dt is not None:
        return end_dt <= now_utc
    start_dt = _parse_utc_datetime(starts_at)
    if start_dt is not None:
        return (start_dt + FALLBACK_EVENT_DURATION) <= now_utc
    return False


def _memory_sort_ts(item: dict) -> float:
    for key in ("checked_in_at", "ends_at", "starts_at", "purchased_at"):
        dt = _parse_utc_datetime(item.get(key))
        if dt is not None:
            return dt.timestamp()
    return 0.0


def _enforce_memory_upload_rate_limit(user_id: str) -> None:
    now = time.monotonic()
    with _memory_upload_lock:
        bucket = _memory_upload_timestamps[user_id]
        while bucket and (now - bucket[0]) > MEMORY_UPLOAD_WINDOW_SECONDS:
            bucket.popleft()
        if len(bucket) >= MEMORY_UPLOAD_MAX_PER_WINDOW:
            raise HTTPException(
                status_code=429,
                detail="Too many memory photo uploads in a short period. Please wait a few minutes and try again.",
            )
        bucket.append(now)


def _read_memory_upload(file: UploadFile) -> bytes:
    try:
        raw_bytes = file.file.read(MAX_MEMORY_UPLOAD_BYTES + 1)
    finally:
        try:
            file.file.close()
        except Exception:
            pass
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Image file is empty.")
    if len(raw_bytes) > MAX_MEMORY_UPLOAD_BYTES:
        raise HTTPException(status_code=400, detail="Image exceeds 10 MB limit.")
    return raw_bytes


def _require_memory_eligible_ticket(cur, event_id: UUID, user_id: str, now_utc: datetime) -> dict:
    cur.execute(
        """
        SELECT
            t.ticket_id,
            t.status,
            e.ends_at,
            COALESCE(to_jsonb(e)->>'starts_at', to_jsonb(e)->>'start_time') AS starts_at
        FROM public.tickets t
        JOIN public.events e ON e.event_id = t.event_id
        WHERE t.event_id = %s
          AND t.user_id = %s
          AND t.status IN ('checked_in', 'issued')
          AND e.cancelled_at IS NULL
        LIMIT 1;
        """,
        (event_id, user_id),
    )
    ticket = cur.fetchone()
    if not ticket:
        raise HTTPException(
            status_code=403,
            detail="Only event pass holders can add a memory for this event.",
        )

    if ticket["status"] != "checked_in" and not _is_event_ended(
        ticket.get("ends_at"), ticket.get("starts_at"), now_utc
    ):
        raise HTTPException(
            status_code=403,
            detail="Memories unlock after check-in or once the event has ended.",
        )

    return ticket


def _delete_memory_storage_object(ref: Optional[str]) -> None:
    cleaned = (ref or "").strip()
    if not cleaned:
        return
    if cleaned.startswith("private://"):
        path = cleaned[len("private://") :].lstrip("/")
        if path:
            delete_storage_object(GALLERY_BUCKET, path)
        return
    for bucket in (AVATAR_BUCKET, LEGACY_AVATAR_BUCKET):
        old_path = extract_storage_path_from_public_url(cleaned, bucket)
        if old_path:
            delete_storage_object(bucket, old_path)
            return


def _hydrate_memory_photo_url(
    raw_ref: Optional[str],
    signed_map: dict,
    owner_user_id: str,
) -> Optional[str]:
    cleaned = (raw_ref or "").strip()
    if not cleaned:
        return None
    if cleaned.startswith("private://"):
        path = cleaned[len("private://") :].lstrip("/")
        if not is_owned_private_path(path, owner_user_id):
            print(f"[tickets.memory] Blocked unauthorized memory path '{path}' for user={owner_user_id}")
            return None
        return signed_map.get(path) or None
    return cleaned


def _reserve_ticket_for_event(event_id: UUID, promo_media_consent: bool, current_user: CurrentUser):
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT event_id, title, capacity, ticket_price_cents, ends_at, cancelled_at
            FROM public.events
            WHERE event_id = %s
            FOR UPDATE;
            """,
            (event_id,),
        )
        event = cur.fetchone()
        if not event:
            raise HTTPException(status_code=404, detail="Event not found.")
        if event["cancelled_at"] is not None:
            raise HTTPException(status_code=400, detail="This event has been cancelled.")

        ends_at = _parse_utc_datetime(event["ends_at"])
        if ends_at is not None and ends_at <= datetime.now(timezone.utc):
            raise HTTPException(status_code=400, detail="Event has already ended.")

        if int(event["ticket_price_cents"] or 0) > 0:
            raise HTTPException(
                status_code=402,
                detail="Paid event: complete Stripe Checkout to issue ticket.",
            )

        cur.execute(
            """
            SELECT ticket_id FROM public.tickets
            WHERE event_id = %s AND user_id = %s AND status IN ('issued', 'checked_in');
            """,
            (event_id, current_user.user_id),
        )
        if cur.fetchone():
            raise HTTPException(status_code=409, detail="You already hold a ticket for this event.")

        cur.execute(
            """
            SELECT COUNT(*) AS sold FROM public.tickets
            WHERE event_id = %s AND status IN ('issued', 'checked_in');
            """,
            (event_id,),
        )
        if event["capacity"] is not None and int(cur.fetchone()["sold"] or 0) >= int(event["capacity"]):
            raise HTTPException(status_code=409, detail="Event is at full capacity.")

        ticket_id = uuid4()
        qr_token = generate_qr_token(ticket_id, event_id, current_user.user_id)

        cur.execute(
            """
            INSERT INTO public.tickets (
                ticket_id, event_id, user_id, status, promo_media_consent, qr_signature, qr_hmac_signature
            )
            VALUES (%s, %s, %s, 'issued', %s, %s, %s)
            RETURNING ticket_id, purchased_at;
            """,
            (ticket_id, event_id, current_user.user_id, promo_media_consent, qr_token, qr_token),
        )
        ticket = cur.fetchone()
        conn.commit()

    return {
        "ticket_id": str(ticket["ticket_id"]),
        "event_id": str(event_id),
        "event_title": event["title"],
        "status": "issued",
        "promo_media_consent": promo_media_consent,
        "qr_token": qr_token,
        "short_code": extract_short_code(qr_token),
        "purchased_at": ticket["purchased_at"],
    }


def _cancel_free_rsvp(ticket_id: UUID, current_user: CurrentUser) -> dict:
    now_utc = datetime.now(timezone.utc)
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT
                t.ticket_id::text,
                t.event_id::text,
                t.status,
                t.stripe_payment_intent_id,
                e.title AS event_title,
                COALESCE(e.ticket_price_cents, 0) AS ticket_price_cents,
                e.ends_at
            FROM public.tickets t
            JOIN public.events e ON e.event_id = t.event_id
            WHERE t.ticket_id = %s
              AND t.user_id = %s
            FOR UPDATE OF t;
            """,
            (ticket_id, current_user.user_id),
        )
        record = cur.fetchone()
        if not record:
            raise HTTPException(status_code=404, detail="Ticket not found.")

        if record["status"] in ("cancelled", "refunded"):
            return {
                "ticket_id": record["ticket_id"],
                "event_id": record["event_id"],
                "event_title": record["event_title"],
                "status": record["status"],
                "already_cancelled": True,
            }

        if record["status"] == "checked_in":
            raise HTTPException(status_code=409, detail="Cannot cancel a pass after checking in.")

        ends_at = _parse_utc_datetime(record["ends_at"])
        if ends_at is not None and ends_at <= now_utc:
            raise HTTPException(status_code=400, detail="Cannot cancel a pass after the event has ended.")

        has_payment = bool((record.get("stripe_payment_intent_id") or "").strip())
        if has_payment or int(record["ticket_price_cents"] or 0) > 0:
            raise HTTPException(
                status_code=400,
                detail="Paid tickets cannot be self-cancelled. Ask the host to cancel and issue a refund.",
            )

        cur.execute(
            """
            UPDATE public.tickets
            SET status = 'cancelled'
            WHERE ticket_id = %s AND user_id = %s;
            """,
            (ticket_id, current_user.user_id),
        )
        cur.execute(
            """
            DELETE FROM public.event_buddy_matches
            WHERE event_id = %s
              AND (user_id = %s OR matched_buddy_id = %s);
            """,
            (record["event_id"], current_user.user_id, current_user.user_id),
        )
        conn.commit()

    return {
        "ticket_id": record["ticket_id"],
        "event_id": record["event_id"],
        "event_title": record["event_title"],
        "status": "cancelled",
        "already_cancelled": False,
    }


@router.post("/reserve", status_code=status.HTTP_201_CREATED)
def reserve_ticket(body: TicketReserveRequest, current_user: CurrentUser = Depends(get_current_user)):
    return _reserve_ticket_for_event(body.event_id, body.promo_media_consent, current_user)


@router.post("/reserve/{event_id}", status_code=status.HTTP_201_CREATED)
def reserve_ticket_by_path(
    event_id: UUID,
    body: Optional[TicketReservePathRequest] = Body(default=None),
    current_user: CurrentUser = Depends(get_current_user),
):
    consent = body.promo_media_consent if body else False
    return _reserve_ticket_for_event(event_id, consent, current_user)


@router.post("/{ticket_id}/cancel")
def cancel_my_rsvp(ticket_id: UUID, current_user: CurrentUser = Depends(get_current_user)):
    return _cancel_free_rsvp(ticket_id, current_user)


@router.delete("/{ticket_id}")
def delete_my_rsvp(ticket_id: UUID, current_user: CurrentUser = Depends(get_current_user)):
    return _cancel_free_rsvp(ticket_id, current_user)


@router.get("/mine")
def get_my_tickets(current_user: CurrentUser = Depends(get_current_user)):
    now_utc = datetime.now(timezone.utc)

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT
                t.ticket_id::text,
                t.event_id::text,
                t.status,
                COALESCE(t.qr_signature, t.qr_hmac_signature) AS qr_token,
                t.promo_media_consent,
                t.purchased_at,
                t.checked_in_at,
                e.title,
                COALESCE(to_jsonb(e)->>'venue_name', to_jsonb(e)->>'location_name', 'Red Deer, AB') AS venue_name,
                COALESCE(to_jsonb(e)->>'category_tag', to_jsonb(e)->>'category', 'Social') AS category_tag,
                to_jsonb(e)->>'description' AS description,
                COALESCE(e.ticket_price_cents, 0) AS ticket_price_cents,
                e.ends_at,
                e.cancelled_at,
                e.cancellation_reason,
                COALESCE(to_jsonb(e)->>'starts_at', to_jsonb(e)->>'start_time') AS starts_at
            FROM public.tickets t
            JOIN public.events e ON e.event_id = t.event_id
            WHERE t.user_id = %s
            ORDER BY COALESCE(t.checked_in_at, t.purchased_at) DESC;
            """,
            (current_user.user_id,),
        )
        rows = cur.fetchall()

        cur.execute(
            """
            SELECT
                e.event_id::text,
                e.title,
                COALESCE(to_jsonb(e)->>'venue_name', to_jsonb(e)->>'location_name', 'Red Deer, AB') AS venue_name,
                e.ends_at,
                e.cancelled_at,
                COALESCE(to_jsonb(e)->>'starts_at', to_jsonb(e)->>'start_time') AS starts_at,
                COUNT(t.ticket_id) FILTER (WHERE t.status IN ('issued', 'checked_in'))::int AS total_passes,
                COUNT(t.ticket_id) FILTER (WHERE t.status = 'checked_in')::int AS checked_in_count
            FROM public.events e
            LEFT JOIN public.tickets t ON t.event_id = e.event_id
            WHERE e.host_id = %s
            GROUP BY e.event_id
            ORDER BY e.ends_at DESC;
            """,
            (current_user.user_id,),
        )
        hosted_events = cur.fetchall()

        memory_event_ids = []
        for r in rows:
            if r["status"] in ("cancelled", "refunded"):
                continue
            if r["status"] == "checked_in" or _is_event_ended(r.get("ends_at"), r.get("starts_at"), now_utc):
                memory_event_ids.append(r["event_id"])

        memories_by_event = {}
        co_attendees_by_event = defaultdict(list)

        if memory_event_ids:
            cur.execute("SELECT to_regclass('public.event_memories') IS NOT NULL AS exists;")
            if bool(cur.fetchone()["exists"]):
                cur.execute(
                    """
                    SELECT event_id::text, photo_url, caption, updated_at
                    FROM public.event_memories
                    WHERE user_id = %s AND event_id = ANY(%s::uuid[]);
                    """,
                    (current_user.user_id, memory_event_ids),
                )
                for m in cur.fetchall():
                    memories_by_event[m["event_id"]] = m

            cur.execute(
                """
                SELECT
                    t.event_id::text,
                    u.user_id::text,
                    u.full_name,
                    u.avatar_url
                FROM public.tickets t
                JOIN public.users u ON u.user_id = t.user_id
                WHERE t.event_id = ANY(%s::uuid[])
                  AND t.user_id != %s
                  AND t.status IN ('checked_in', 'issued')
                ORDER BY
                    CASE WHEN t.status = 'checked_in' THEN 0 ELSE 1 END,
                    COALESCE(t.checked_in_at, t.purchased_at) DESC;
                """,
                (memory_event_ids, current_user.user_id),
            )
            for co in cur.fetchall():
                bucket = co_attendees_by_event[co["event_id"]]
                if len(bucket) < 5:
                    bucket.append(
                        {
                            "user_id": co["user_id"],
                            "full_name": co["full_name"] or "Red Deer Member",
                            "avatar_url": co["avatar_url"],
                        }
                    )

    owner_id = str(current_user.user_id)
    private_memory_paths = []
    for m in memories_by_event.values():
        raw_url = m.get("photo_url")
        if isinstance(raw_url, str) and raw_url.startswith("private://"):
            path = raw_url[len("private://") :].lstrip("/")
            if is_owned_private_path(path, owner_id):
                private_memory_paths.append(path)
            else:
                print(f"[tickets.mine] Blocked signing unowned memory path '{path}' for user={owner_id}")

    signed_memory_map = (
        create_signed_urls(GALLERY_BUCKET, private_memory_paths)
        if private_memory_paths
        else {}
    )

    upcoming = []
    memories = []
    cancelled = []
    for row in rows:
        if row["status"] in ("cancelled", "refunded"):
            cancelled.append({**row, "short_code": extract_short_code(row.get("qr_token"))})
            continue
        is_checked_in = row["status"] == "checked_in"
        is_expired = (not is_checked_in) and _is_event_ended(
            row.get("ends_at"), row.get("starts_at"), now_utc
        )
        item = {
            **row,
            "short_code": extract_short_code(row.get("qr_token")),
            "is_expired": is_expired,
        }
        if is_checked_in or is_expired:
            mem = memories_by_event.get(row["event_id"])
            item["memory_photo_url"] = (
                _hydrate_memory_photo_url(mem["photo_url"], signed_memory_map, owner_id)
                if mem
                else None
            )
            item["memory_caption"] = mem["caption"] if mem else None
            item["co_attendees"] = co_attendees_by_event.get(row["event_id"], [])
            memories.append(item)
        else:
            upcoming.append(item)

    memories.sort(key=_memory_sort_ts, reverse=True)

    return {
        "upcoming": upcoming,
        "memories": memories,
        "cancelled": cancelled,
        "hosted_events": hosted_events,
    }


@router.post("/memories/{event_id}/photo")
def upload_event_memory_photo(
    event_id: UUID,
    file: UploadFile = File(...),
    current_user: CurrentUser = Depends(get_current_user),
):
    _enforce_memory_upload_rate_limit(str(current_user.user_id))

    now_utc = datetime.now(timezone.utc)
    current_saved_ref = ""
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        _require_memory_eligible_ticket(cur, event_id, current_user.user_id, now_utc)
        cur.execute(
            """
            SELECT photo_url
            FROM public.event_memories
            WHERE event_id = %s AND user_id = %s;
            """,
            (event_id, current_user.user_id),
        )
        existing_mem = cur.fetchone()
        if existing_mem and isinstance(existing_mem.get("photo_url"), str):
            current_saved_ref = existing_mem["photo_url"].strip()

    raw_bytes = _read_memory_upload(file)
    compressed, mime_type, ext = compress_image_bytes(
        raw_bytes, max_width=1440, max_height=1440, quality=80
    )

    # Alternate between two slots (_a / _b) so picking a new photo never overwrites the saved one
    # if the user backs out without saving, while bounding draft storage to 1 object per event.
    slot_a_marker = f"/memories/{event_id}_a."
    draft_slot = "b" if slot_a_marker in current_saved_ref else "a"

    object_path = f"{current_user.user_id}/memories/{event_id}_{draft_slot}.{ext}"
    alt_ext = "jpg" if ext == "webp" else "webp"
    alt_path = f"{current_user.user_id}/memories/{event_id}_{draft_slot}.{alt_ext}"

    upload_storage_object(GALLERY_BUCKET, object_path, compressed, mime_type)
    delete_storage_object(GALLERY_BUCKET, alt_path)

    signed_map = create_signed_urls(GALLERY_BUCKET, [object_path])
    signed_url = signed_map.get(object_path)
    if not signed_url:
        delete_storage_object(GALLERY_BUCKET, object_path)
        raise HTTPException(status_code=502, detail="Could not generate memory photo URL.")

    return {
        "photo_url": signed_url,
        "storage_ref": f"private://{object_path}",
        "size_kb": max(1, round(len(compressed) / 1024)),
    }


@router.put("/memories/{event_id}")
def upsert_event_memory(
    event_id: UUID,
    body: EventMemoryPayload,
    current_user: CurrentUser = Depends(get_current_user),
):
    raw_photo_url = (body.photo_url or "").strip() or None
    caption = (body.caption or "").strip() or None

    if not raw_photo_url and not caption:
        raise HTTPException(status_code=400, detail="Add a photo or short note to save a memory.")

    stored_photo_ref = None
    if raw_photo_url is not None:
        bucket, object_path = validate_user_owned_storage_ref(
            raw_photo_url,
            current_user.user_id,
            (GALLERY_BUCKET, AVATAR_BUCKET, LEGACY_AVATAR_BUCKET),
        )
        stored_photo_ref = f"private://{object_path}" if bucket == GALLERY_BUCKET else raw_photo_url

    now_utc = datetime.now(timezone.utc)
    old_photo_url = None

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        ticket = _require_memory_eligible_ticket(cur, event_id, current_user.user_id, now_utc)

        cur.execute(
            """
            SELECT photo_url FROM public.event_memories
            WHERE event_id = %s AND user_id = %s;
            """,
            (event_id, current_user.user_id),
        )
        existing_mem = cur.fetchone()
        if existing_mem:
            old_photo_url = existing_mem.get("photo_url")

        cur.execute(
            """
            INSERT INTO public.event_memories (ticket_id, event_id, user_id, photo_url, caption, updated_at)
            VALUES (%s, %s, %s, %s, %s, NOW())
            ON CONFLICT (event_id, user_id)
            DO UPDATE SET
                photo_url = EXCLUDED.photo_url,
                caption = EXCLUDED.caption,
                updated_at = NOW()
            RETURNING memory_id::text, event_id::text, photo_url, caption, updated_at;
            """,
            (ticket["ticket_id"], event_id, current_user.user_id, stored_photo_ref, caption),
        )
        saved = cur.fetchone()
        conn.commit()

    if old_photo_url and old_photo_url != stored_photo_ref:
        try:
            _delete_memory_storage_object(old_photo_url)
        except Exception:
            pass

    hydrated_saved = dict(saved)
    owner_id = str(current_user.user_id)
    if isinstance(hydrated_saved.get("photo_url"), str) and hydrated_saved["photo_url"].startswith("private://"):
        path = hydrated_saved["photo_url"][len("private://") :].lstrip("/")
        if is_owned_private_path(path, owner_id):
            signed_map = create_signed_urls(GALLERY_BUCKET, [path])
            hydrated_saved["photo_url"] = signed_map.get(path) or None
        else:
            hydrated_saved["photo_url"] = None

    return {"memory": hydrated_saved}


@router.delete("/memories/{event_id}")
def delete_event_memory(event_id: UUID, current_user: CurrentUser = Depends(get_current_user)):
    old_photo_url = None
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            DELETE FROM public.event_memories
            WHERE event_id = %s AND user_id = %s
            RETURNING photo_url;
            """,
            (event_id, current_user.user_id),
        )
        deleted = cur.fetchone()
        if deleted:
            old_photo_url = deleted.get("photo_url")
        conn.commit()

    if old_photo_url:
        try:
            _delete_memory_storage_object(old_photo_url)
        except Exception:
            pass

    # Clean up any unsubmitted draft slot for this (user, event)
    for slot in ("a", "b"):
        for ext in ("webp", "jpg"):
            candidate = f"{current_user.user_id}/memories/{event_id}_{slot}.{ext}"
            if old_photo_url != f"private://{candidate}":
                delete_storage_object(GALLERY_BUCKET, candidate)

    return {"deleted": True}


@router.get("/event/{event_id}/attendees")
def get_event_attendees(event_id: UUID, host: CurrentUser = Depends(require_host)):
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT host_id::text, title FROM public.events WHERE event_id = %s;",
            (event_id,),
        )
        event = cur.fetchone()
        if not event:
            raise HTTPException(status_code=404, detail="Event not found.")
        if event["host_id"] != str(host.user_id) and host.role != "admin":
            raise HTTPException(status_code=403, detail="You are not the host of this event.")

        cur.execute(
            """
            SELECT
                t.ticket_id::text,
                t.user_id::text,
                t.status,
                COALESCE(t.qr_signature, t.qr_hmac_signature) AS qr_signature,
                t.purchased_at,
                t.checked_in_at,
                u.full_name AS attendee_name,
                u.avatar_url,
                (COALESCE(u.is_verified, FALSE) OR COALESCE(u.is_liveness_verified, FALSE)) AS is_verified
            FROM public.tickets t
            JOIN public.users u ON u.user_id = t.user_id
            WHERE t.event_id = %s
            ORDER BY
                CASE WHEN t.status = 'issued' THEN 0 ELSE 1 END,
                t.purchased_at DESC;
            """,
            (event_id,),
        )
        rows = cur.fetchall()

    attendees = [
        {
            "ticket_id": r["ticket_id"],
            "user_id": r["user_id"],
            "attendee_name": r["attendee_name"] or "Red Deer Member",
            "avatar_url": r["avatar_url"],
            "is_verified": bool(r["is_verified"]),
            "status": r["status"],
            "short_code": extract_short_code(r.get("qr_signature")),
            "purchased_at": r["purchased_at"],
            "checked_in_at": r["checked_in_at"],
        }
        for r in rows
    ]

    return {"event_title": event["title"], "attendees": attendees}


@router.post("/scan")
def scan_door_qr(body: DoorScanRequest, host: CurrentUser = Depends(require_host)):
    parts = body.qr_token.strip().split(".")
    if len(parts) != 2:
        raise HTTPException(status_code=400, detail="Malformed QR token format.")

    try:
        ticket_id = UUID(parts[0])
        provided_sig = parts[1]
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid ticket UUID in QR token.")

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT
                t.ticket_id, t.event_id, t.user_id, t.status, t.checked_in_at,
                e.host_id, e.title AS event_title, e.cancelled_at,
                u.full_name AS attendee_name,
                (COALESCE(u.is_verified, FALSE) OR COALESCE(u.is_liveness_verified, FALSE)) AS is_verified
            FROM public.tickets t
            JOIN public.events e ON e.event_id = t.event_id
            JOIN public.users u ON u.user_id = t.user_id
            WHERE t.ticket_id = %s
            FOR UPDATE OF t;
            """,
            (ticket_id,),
        )
        record = cur.fetchone()
        if not record:
            raise HTTPException(status_code=404, detail="Ticket does not exist.")
        if str(record["host_id"]) != str(host.user_id) and host.role != "admin":
            raise HTTPException(status_code=403, detail="You are not the host of this event.")
        if record["cancelled_at"] is not None:
            raise HTTPException(status_code=400, detail="This event has been cancelled.")

        if not verify_qr_signature(
            record["ticket_id"], record["event_id"], record["user_id"], provided_sig
        ):
            raise HTTPException(status_code=401, detail="Invalid or forged QR signature.")

        if record["status"] == "checked_in":
            raise HTTPException(
                status_code=409,
                detail=f"Duplicate scan rejected: already checked in at {record['checked_in_at']}.",
            )
        if record["status"] != "issued":
            raise HTTPException(status_code=400, detail=f"Ticket cannot be scanned (status={record['status']}).")

        cur.execute(
            """
            UPDATE public.tickets
            SET status = 'checked_in', checked_in_at = NOW()
            WHERE ticket_id = %s
            RETURNING checked_in_at;
            """,
            (ticket_id,),
        )
        checked_in = cur.fetchone()
        conn.commit()

    return {
        "valid": True,
        "ticket_id": str(record["ticket_id"]),
        "user_id": str(record["user_id"]),
        "event_title": record["event_title"],
        "attendee_name": record["attendee_name"],
        "is_verified": bool(record["is_verified"]),
        "is_liveness_verified": bool(record["is_verified"]),
        "checked_in_at": checked_in["checked_in_at"],
    }


@router.post("/checkin/{ticket_id}")
def manual_checkin(ticket_id: UUID, host: CurrentUser = Depends(require_host)):
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT
                t.ticket_id, t.event_id, t.user_id, t.status, t.checked_in_at,
                e.host_id, e.title AS event_title, e.cancelled_at,
                u.full_name AS attendee_name
            FROM public.tickets t
            JOIN public.events e ON e.event_id = t.event_id
            JOIN public.users u ON u.user_id = t.user_id
            WHERE t.ticket_id = %s
            FOR UPDATE OF t;
            """,
            (ticket_id,),
        )
        record = cur.fetchone()
        if not record:
            raise HTTPException(status_code=404, detail="Ticket does not exist.")
        if str(record["host_id"]) != str(host.user_id) and host.role != "admin":
            raise HTTPException(status_code=403, detail="You are not the host of this event.")
        if record["cancelled_at"] is not None:
            raise HTTPException(status_code=400, detail="This event has been cancelled.")

        if record["status"] == "checked_in":
            raise HTTPException(status_code=409, detail="Attendee is already checked in.")
        if record["status"] != "issued":
            raise HTTPException(status_code=400, detail=f"Ticket cannot be checked in (status={record['status']}).")

        cur.execute(
            """
            UPDATE public.tickets
            SET status = 'checked_in', checked_in_at = NOW()
            WHERE ticket_id = %s
            RETURNING checked_in_at;
            """,
            (ticket_id,),
        )
        checked_in = cur.fetchone()
        conn.commit()

    return {
        "valid": True,
        "ticket_id": str(record["ticket_id"]),
        "user_id": str(record["user_id"]),
        "event_title": record["event_title"],
        "attendee_name": record["attendee_name"],
        "checked_in_at": checked_in["checked_in_at"],
    }