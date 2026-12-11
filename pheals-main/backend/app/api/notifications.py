import json
import os
from pathlib import Path
from typing import Any, Iterable, List, Literal, Optional
from uuid import UUID

import psycopg
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException, Query
from psycopg.rows import dict_row

from app.api.auth import CurrentUser, get_current_user

ROOT_ENV = Path(__file__).resolve().parents[3] / ".env"
BACKEND_ENV = Path(__file__).resolve().parents[2] / ".env"
load_dotenv(dotenv_path=ROOT_ENV if ROOT_ENV.exists() else BACKEND_ENV)

DATABASE_URL = os.getenv("SUPABASE_DB_URL") or os.getenv("DATABASE_URL") or ""

router = APIRouter(prefix="/notifications", tags=["Notifications"])

NotificationCategory = Literal["all", "events", "messages"]

EVENT_TYPES = ("host_new_event", "event_cancelled")
MESSAGE_TYPES = ("dm_message", "group_chat_message")


def _as_uuid(val: Any) -> UUID:
    return val if isinstance(val, UUID) else UUID(str(val))


def _truncate_preview(text: Optional[str], max_len: int = 140) -> str:
    cleaned = " ".join((text or "").split())
    if len(cleaned) <= max_len:
        return cleaned
    return cleaned[: max_len - 1].rstrip() + "…"


def _require_database_url() -> str:
    if not DATABASE_URL:
        raise HTTPException(status_code=503, detail="Database service is not configured.")
    return DATABASE_URL


def _category_types(category: NotificationCategory) -> Optional[List[str]]:
    if category == "events":
        return list(EVENT_TYPES)
    if category == "messages":
        return list(MESSAGE_TYPES)
    return None


def _count_unread(cur, user_id: UUID) -> int:
    cur.execute(
        """
        SELECT COUNT(*)::int AS cnt
        FROM public.notifications
        WHERE user_id = %s AND is_read = FALSE;
        """,
        (user_id,),
    )
    row = cur.fetchone()
    return int(row["cnt"] or 0) if row else 0


# --- Shared Non-Fatal Notification Triggers (called by chat.py & events.py) ---

def mark_dedup_notifications_read(user_id: Any, dedup_key: str) -> None:
    if not DATABASE_URL or not dedup_key:
        return
    try:
        uid = _as_uuid(user_id)
        with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
            cur.execute(
                """
                UPDATE public.notifications
                SET is_read = TRUE,
                    read_at = COALESCE(read_at, NOW())
                WHERE user_id = %s
                  AND dedup_key = %s
                  AND is_read = FALSE;
                """,
                (uid, dedup_key),
            )
            conn.commit()
    except Exception as exc:
        print(f"[notifications.mark_dedup_read] Skipped ({dedup_key}): {exc}")


def notify_dm_recipient(
    thread_id: Any,
    sender_id: Any,
    sender_name: str,
    recipient_id: Any,
    message_text: str,
) -> None:
    """Create or bump a grouped unread DM notification unless the recipient muted this thread."""
    if not DATABASE_URL:
        return
    try:
        tid = _as_uuid(thread_id)
        sid = _as_uuid(sender_id)
        rid = _as_uuid(recipient_id)
        if sid == rid:
            return

        clean_sender = (sender_name or "Red Deer Member").strip() or "Red Deer Member"
        preview = _truncate_preview(message_text, 140)
        dedup_key = f"dm:{tid}"
        single_title = f"New message from {clean_sender}"
        grouped_title = f"New messages from {clean_sender}"
        metadata_json = json.dumps(
            {
                "thread_id": str(tid),
                "sender_id": str(sid),
                "sender_name": clean_sender,
            }
        )

        with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT 1
                FROM public.chat_mutes
                WHERE user_id = %s
                  AND chat_type = 'dm'
                  AND target_id = %s
                  AND (muted_until IS NULL OR muted_until > NOW())
                LIMIT 1;
                """,
                (rid, tid),
            )
            if cur.fetchone():
                return

            cur.execute(
                """
                INSERT INTO public.notifications (
                    user_id, type, title, body, link_path, metadata, dedup_key, unread_count
                )
                VALUES (%s, 'dm_message', %s, %s, %s, %s::jsonb, %s, 1)
                ON CONFLICT (user_id, dedup_key) WHERE is_read = FALSE AND dedup_key IS NOT NULL
                DO UPDATE SET
                    title = %s,
                    body = EXCLUDED.body,
                    metadata = EXCLUDED.metadata,
                    unread_count = public.notifications.unread_count + 1,
                    updated_at = NOW();
                """,
                (
                    rid,
                    single_title,
                    preview,
                    f"/chat?dm={tid}",
                    metadata_json,
                    dedup_key,
                    grouped_title,
                ),
            )
            conn.commit()
    except Exception as exc:
        print(f"[notifications.dm] Error notifying recipient for thread={thread_id}: {exc}")


def notify_group_chat_members(
    event_id: Any,
    chat_id: Any,
    event_title: str,
    sender_id: Any,
    sender_name: str,
    message_text: str,
) -> None:
    """Create or bump one grouped unread notification per event for non-muted, non-kicked members."""
    if not DATABASE_URL:
        return
    try:
        eid = _as_uuid(event_id)
        cid = _as_uuid(chat_id)
        sid = _as_uuid(sender_id)

        clean_event = (event_title or "Event Chat").strip() or "Event Chat"
        clean_sender = (sender_name or "Red Deer Member").strip() or "Red Deer Member"
        preview = _truncate_preview(f"{clean_sender}: {message_text}", 140)
        dedup_key = f"group_chat:{eid}"
        single_title = clean_event
        grouped_title = clean_event
        metadata_json = json.dumps(
            {
                "event_id": str(eid),
                "event_title": clean_event,
                "sender_id": str(sid),
                "sender_name": clean_sender,
            }
        )

        with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
            cur.execute(
                """
                WITH eligible_recipients AS (
                    SELECT DISTINCT recipient_id
                    FROM (
                        SELECT e.host_id AS recipient_id
                        FROM public.events e
                        WHERE e.event_id = %s
                          AND e.host_id IS NOT NULL
                        UNION
                        SELECT t.user_id AS recipient_id
                        FROM public.tickets t
                        WHERE t.event_id = %s
                          AND t.status IN ('issued', 'checked_in')
                    ) members
                    WHERE recipient_id <> %s
                      AND NOT EXISTS (
                          SELECT 1
                          FROM public.chat_moderation cm
                          WHERE cm.chat_id = %s
                            AND cm.user_id = members.recipient_id
                            AND cm.action = 'kicked'
                      )
                      AND NOT EXISTS (
                          SELECT 1
                          FROM public.chat_mutes m
                          WHERE m.user_id = members.recipient_id
                            AND m.chat_type = 'group'
                            AND m.target_id = %s
                            AND (m.muted_until IS NULL OR m.muted_until > NOW())
                      )
                )
                INSERT INTO public.notifications (
                    user_id, type, title, body, link_path, metadata, dedup_key, unread_count
                )
                SELECT
                    er.recipient_id,
                    'group_chat_message',
                    %s,
                    %s,
                    %s,
                    %s::jsonb,
                    %s,
                    1
                FROM eligible_recipients er
                JOIN public.users u ON u.user_id = er.recipient_id
                ON CONFLICT (user_id, dedup_key) WHERE is_read = FALSE AND dedup_key IS NOT NULL
                DO UPDATE SET
                    title = %s,
                    body = EXCLUDED.body,
                    metadata = EXCLUDED.metadata,
                    unread_count = public.notifications.unread_count + 1,
                    updated_at = NOW();
                """,
                (
                    eid,
                    eid,
                    sid,
                    cid,
                    eid,
                    single_title,
                    preview,
                    f"/chat?event={eid}",
                    metadata_json,
                    dedup_key,
                    grouped_title,
                ),
            )
            conn.commit()
    except Exception as exc:
        print(f"[notifications.group_chat] Error notifying event={event_id}: {exc}")


def notify_host_followers_new_event(
    host_id: Any,
    host_name: str,
    event_id: Any,
    event_title: str,
    venue_name: Optional[str] = None,
    starts_at_iso: Optional[str] = None,
) -> None:
    """Notify every user following host_id that a new event was published."""
    if not DATABASE_URL:
        return
    try:
        hid = _as_uuid(host_id)
        eid = _as_uuid(event_id)
        clean_host = (host_name or "A host you follow").strip() or "A host you follow"
        clean_event = (event_title or "New Event").strip() or "New Event"
        clean_venue = (venue_name or "Red Deer, AB").strip() or "Red Deer, AB"
        dedup_key = f"host_event:{eid}"
        title = f"{clean_host} posted a new event"
        body = _truncate_preview(f"{clean_event} at {clean_venue}", 160)
        metadata_json = json.dumps(
            {
                "event_id": str(eid),
                "host_id": str(hid),
                "host_name": clean_host,
                "event_title": clean_event,
                "venue_name": clean_venue,
                "starts_at": starts_at_iso,
            }
        )

        with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO public.notifications (
                    user_id, type, title, body, link_path, metadata, dedup_key, unread_count
                )
                SELECT
                    hf.follower_id,
                    'host_new_event',
                    %s,
                    %s,
                    %s,
                    %s::jsonb,
                    %s,
                    1
                FROM public.host_follows hf
                JOIN public.users u ON u.user_id = hf.follower_id
                WHERE hf.host_id = %s
                  AND hf.follower_id <> %s
                ON CONFLICT (user_id, dedup_key) WHERE is_read = FALSE AND dedup_key IS NOT NULL
                DO NOTHING;
                """,
                (
                    title,
                    body,
                    f"/events/{eid}",
                    metadata_json,
                    dedup_key,
                    hid,
                    hid,
                ),
            )
            conn.commit()
    except Exception as exc:
        print(f"[notifications.host_new_event] Error notifying followers of host={host_id}: {exc}")


def notify_attendees_event_cancelled(
    event_id: Any,
    event_title: str,
    venue_name: Optional[str],
    reason: Optional[str],
    recipient_user_ids: Iterable[Any],
) -> None:
    """Create an in-app cancellation notification for every affected ticket holder."""
    if not DATABASE_URL:
        return
    try:
        eid = _as_uuid(event_id)
        unique_ids = list({str(_as_uuid(uid)) for uid in recipient_user_ids if uid})
        if not unique_ids:
            return

        clean_event = (event_title or "Event").strip() or "Event"
        clean_venue = (venue_name or "Red Deer, AB").strip() or "Red Deer, AB"
        clean_reason = (reason or "").strip() or None
        dedup_key = f"event_cancel:{eid}"
        title = f"Event Cancelled: {clean_event}"
        body_raw = (
            f"{clean_event} ({clean_venue}) was cancelled. Reason: {clean_reason}"
            if clean_reason
            else f"{clean_event} ({clean_venue}) was cancelled by the host. Check My Passes for refund details."
        )
        body = _truncate_preview(body_raw, 180)
        metadata_json = json.dumps(
            {
                "event_id": str(eid),
                "event_title": clean_event,
                "venue_name": clean_venue,
                "reason": clean_reason,
            }
        )

        with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO public.notifications (
                    user_id, type, title, body, link_path, metadata, dedup_key, unread_count
                )
                SELECT
                    u.user_id,
                    'event_cancelled',
                    %s,
                    %s,
                    '/tickets',
                    %s::jsonb,
                    %s,
                    1
                FROM UNNEST(%s::uuid[]) AS rec(uid)
                JOIN public.users u ON u.user_id = rec.uid
                ON CONFLICT (user_id, dedup_key) WHERE is_read = FALSE AND dedup_key IS NOT NULL
                DO NOTHING;
                """,
                (title, body, metadata_json, dedup_key, unique_ids),
            )
            conn.commit()
    except Exception as exc:
        print(f"[notifications.event_cancelled] Error notifying attendees of event={event_id}: {exc}")


# --- REST API Endpoints ---

@router.get("")
def list_notifications(
    category: NotificationCategory = Query(default="all"),
    unread_only: bool = Query(default=False),
    limit: int = Query(default=40, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    current_user: CurrentUser = Depends(get_current_user),
):
    db_url = _require_database_url()
    me = _as_uuid(current_user.user_id)
    types_filter = _category_types(category)

    with psycopg.connect(db_url, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT
                notification_id::text,
                type,
                title,
                body,
                link_path,
                metadata,
                unread_count,
                is_read,
                read_at,
                created_at,
                updated_at
            FROM public.notifications
            WHERE user_id = %s
              AND (%s::text[] IS NULL OR type = ANY(%s::text[]))
              AND (%s = FALSE OR is_read = FALSE)
            ORDER BY updated_at DESC
            LIMIT %s OFFSET %s;
            """,
            (me, types_filter, types_filter, unread_only, limit, offset),
        )
        rows = cur.fetchall()
        unread_count = _count_unread(cur, me)

    return {
        "notifications": rows,
        "unread_count": unread_count,
        "category": category,
    }


@router.get("/unread-count")
def get_unread_notification_count(current_user: CurrentUser = Depends(get_current_user)):
    db_url = _require_database_url()
    me = _as_uuid(current_user.user_id)
    with psycopg.connect(db_url, row_factory=dict_row) as conn, conn.cursor() as cur:
        unread_count = _count_unread(cur, me)
    return {"unread_count": unread_count}


@router.patch("/{notification_id}/read")
def mark_notification_read(
    notification_id: UUID,
    current_user: CurrentUser = Depends(get_current_user),
):
    db_url = _require_database_url()
    me = _as_uuid(current_user.user_id)

    with psycopg.connect(db_url, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            UPDATE public.notifications
            SET is_read = TRUE,
                read_at = COALESCE(read_at, NOW())
            WHERE notification_id = %s
              AND user_id = %s
            RETURNING notification_id::text;
            """,
            (notification_id, me),
        )
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Notification not found.")
        conn.commit()
        unread_count = _count_unread(cur, me)

    return {
        "notification_id": str(notification_id),
        "is_read": True,
        "unread_count": unread_count,
    }


@router.post("/read-all")
def mark_all_notifications_read(
    category: NotificationCategory = Query(default="all"),
    current_user: CurrentUser = Depends(get_current_user),
):
    db_url = _require_database_url()
    me = _as_uuid(current_user.user_id)
    types_filter = _category_types(category)

    with psycopg.connect(db_url, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            UPDATE public.notifications
            SET is_read = TRUE,
                read_at = COALESCE(read_at, NOW())
            WHERE user_id = %s
              AND is_read = FALSE
              AND (%s::text[] IS NULL OR type = ANY(%s::text[]));
            """,
            (me, types_filter, types_filter),
        )
        marked_read = cur.rowcount or 0
        conn.commit()
        unread_count = _count_unread(cur, me)

    return {
        "marked_read": marked_read,
        "unread_count": unread_count,
    }


@router.delete("/{notification_id}")
def delete_notification(
    notification_id: UUID,
    current_user: CurrentUser = Depends(get_current_user),
):
    db_url = _require_database_url()
    me = _as_uuid(current_user.user_id)

    with psycopg.connect(db_url, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            DELETE FROM public.notifications
            WHERE notification_id = %s
              AND user_id = %s
            RETURNING notification_id::text;
            """,
            (notification_id, me),
        )
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Notification not found.")
        conn.commit()
        unread_count = _count_unread(cur, me)

    return {
        "deleted": True,
        "notification_id": str(notification_id),
        "unread_count": unread_count,
    }