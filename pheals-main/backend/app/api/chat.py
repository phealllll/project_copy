import asyncio
import os
import traceback
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional, Set, Tuple
from uuid import UUID

import jwt
import psycopg
from dotenv import load_dotenv
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from psycopg.rows import dict_row
from pydantic import BaseModel, Field

from app.api.auth import CurrentUser, get_current_user, require_host
from app.api.notifications import notify_dm_recipient, notify_group_chat_members

ROOT_ENV = Path(__file__).resolve().parents[3] / ".env"
BACKEND_ENV = Path(__file__).resolve().parents[2] / ".env"
load_dotenv(dotenv_path=ROOT_ENV if ROOT_ENV.exists() else BACKEND_ENV)

DATABASE_URL = os.getenv("SUPABASE_DB_URL") or os.getenv("DATABASE_URL") or ""
SUPABASE_JWT_SECRET = (os.getenv("SUPABASE_JWT_SECRET") or "").strip()
PRE_REPLY_MESSAGE_LIMIT = 2

router = APIRouter(prefix="/chat", tags=["Real-Time Event Group Chat & Direct Messages"])

_ws_bg_tasks: Set[asyncio.Task] = set()


def _spawn_ws_bg(coro) -> None:
    task = asyncio.create_task(coro)
    _ws_bg_tasks.add(task)
    task.add_done_callback(_ws_bg_tasks.discard)


class ModerationRequest(BaseModel):
    target_user_id: UUID
    action: Literal["muted", "kicked", "unmuted"]
    reason: str = Field(default="Host moderation", max_length=250)


class SendMessageRequest(BaseModel):
    content: Optional[str] = Field(default=None, max_length=2000)
    body: Optional[str] = Field(default=None, max_length=2000)


class ReactionRequest(BaseModel):
    emoji: str = Field(min_length=1, max_length=16)


class StartDirectChatRequest(BaseModel):
    target_user_id: UUID
    event_id: Optional[UUID] = None


class BlockDirectChatRequest(BaseModel):
    blocked: bool = True
    report_spam: bool = False
    reason: Optional[str] = Field(default=None, max_length=250)


class ShareProfileRequest(BaseModel):
    shared: bool = True


class MuteChatRequest(BaseModel):
    muted: bool = True
    duration_hours: Optional[int] = Field(default=None, ge=1, le=720)


class ChatRoomManager:
    def __init__(self):
        self.rooms: dict[str, list[Tuple[WebSocket, str]]] = defaultdict(list)

    async def connect(self, event_id: str, ws: WebSocket, user_id: str):
        await ws.accept()
        self.rooms[event_id].append((ws, user_id))

    def disconnect(self, event_id: str, ws: WebSocket):
        self.rooms[event_id] = [
            entry for entry in self.rooms[event_id] if entry[0] is not ws
        ]

    async def evict_user(self, event_id: str, user_id: str):
        targets = [ws for ws, uid in list(self.rooms[event_id]) if uid == user_id]
        for ws in targets:
            try:
                await ws.send_json({"error": "You have been removed from this event chat."})
                await ws.close(code=4003)
            except Exception:
                pass
            finally:
                self.disconnect(event_id, ws)

    async def broadcast(self, event_id: str, payload: dict):
        for ws, _ in list(self.rooms[event_id]):
            try:
                await ws.send_json(payload)
            except Exception:
                self.disconnect(event_id, ws)


manager = ChatRoomManager()


def _as_uuid(val: Any) -> UUID:
    return val if isinstance(val, UUID) else UUID(str(val))


def _extract_message_text(req: SendMessageRequest, max_len: int = 1000) -> str:
    text = (req.content if req.content is not None else req.body) or ""
    text = text.strip()
    if not text:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")
    if len(text) > max_len:
        raise HTTPException(status_code=400, detail=f"Message must be {max_len} characters or fewer.")
    return text


def _clean_emoji(raw: str) -> str:
    emoji = (raw or "").strip()
    if not emoji or len(emoji) > 16 or any(ch.isspace() for ch in emoji):
        raise HTTPException(status_code=400, detail="Invalid emoji reaction.")
    return emoji


def _mark_dedup_read_on_cur(cur, user_id: UUID, dedup_key: str) -> None:
    cur.execute("SAVEPOINT sp_mark_notif_read;")
    try:
        cur.execute(
            """
            UPDATE public.notifications
            SET is_read = TRUE,
                read_at = COALESCE(read_at, NOW())
            WHERE user_id = %s
              AND dedup_key = %s
              AND is_read = FALSE;
            """,
            (user_id, dedup_key),
        )
        cur.execute("RELEASE SAVEPOINT sp_mark_notif_read;")
    except psycopg.Error as exc:
        cur.execute("ROLLBACK TO SAVEPOINT sp_mark_notif_read;")
        print(f"[chat.mark_read] Skipped ({dedup_key}): {exc}")


def _fetch_lobby_reactions_map(cur, message_ids: List[int], viewer_id: UUID) -> Dict[str, List[Dict[str, Any]]]:
    if not message_ids:
        return {}
    cur.execute(
        """
        SELECT message_id::text AS message_id,
               emoji,
               COUNT(*)::int AS count,
               BOOL_OR(user_id = %s) AS reacted_by_me
        FROM public.chat_message_reactions
        WHERE message_id = ANY(%s)
        GROUP BY message_id, emoji
        ORDER BY MIN(created_at) ASC;
        """,
        (viewer_id, message_ids),
    )
    grouped: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for row in cur.fetchall():
        grouped[row["message_id"]].append(
            {
                "emoji": row["emoji"],
                "count": int(row["count"]),
                "reacted_by_me": bool(row["reacted_by_me"]),
            }
        )
    return grouped


def _fetch_dm_reactions_map(cur, message_ids: List[UUID], viewer_id: UUID) -> Dict[str, List[Dict[str, Any]]]:
    if not message_ids:
        return {}
    cur.execute(
        """
        SELECT message_id::text AS message_id,
               emoji,
               COUNT(*)::int AS count,
               BOOL_OR(user_id = %s) AS reacted_by_me
        FROM public.direct_message_reactions
        WHERE message_id = ANY(%s)
        GROUP BY message_id, emoji
        ORDER BY MIN(created_at) ASC;
        """,
        (viewer_id, message_ids),
    )
    grouped: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    for row in cur.fetchall():
        grouped[row["message_id"]].append(
            {
                "emoji": row["emoji"],
                "count": int(row["count"]),
                "reacted_by_me": bool(row["reacted_by_me"]),
            }
        )
    return grouped


def _serialize_dm_thread(row: Dict[str, Any], viewer_str: str) -> Dict[str, Any]:
    initiated_by = row["initiated_by"]
    is_blocked = row["blocked_by"] is not None
    is_accepted = row["accepted_at"] is not None or initiated_by is None
    is_recipient = initiated_by is not None and initiated_by != viewer_str
    initiator_msg_count = int(row["initiator_msg_count"] or 0)
    remaining_before_reply = (
        None
        if (is_accepted or is_recipient or is_blocked)
        else max(0, PRE_REPLY_MESSAGE_LIMIT - initiator_msg_count)
    )
    can_send = (not is_blocked) and (is_accepted or is_recipient or initiator_msg_count < PRE_REPLY_MESSAGE_LIMIT)

    viewer_is_a = row.get("user_a") == viewer_str
    viewer_shared_profile = bool(
        row.get("profile_shared_by_a") if viewer_is_a else row.get("profile_shared_by_b")
    )
    other_shared_profile = bool(
        row.get("profile_shared_by_b") if viewer_is_a else row.get("profile_shared_by_a")
    )

    return {
        "thread_id": row["thread_id"],
        "other_user_id": row["other_user_id"],
        "other_full_name": row["other_full_name"],
        "other_avatar_url": row["other_avatar_url"],
        "other_is_verified": bool(row["other_is_verified"]),
        "other_privacy_mode": bool(row.get("other_privacy_mode", False)),
        "viewer_shared_profile": viewer_shared_profile,
        "other_shared_profile": other_shared_profile,
        "origin_event_id": row["origin_event_id"],
        "origin_event_title": row["origin_event_title"],
        "initiated_by": initiated_by,
        "accepted_at": row["accepted_at"],
        "is_accepted": is_accepted,
        "is_recipient": is_recipient,
        "needs_safety_banner": (not is_accepted) and is_recipient and (not is_blocked),
        "remaining_before_reply": remaining_before_reply,
        "can_send": can_send,
        "blocked_by": row["blocked_by"],
        "is_blocked": is_blocked,
        "blocked_by_me": row["blocked_by"] == viewer_str,
        "reported_by_me": row["reported_by"] == viewer_str,
        "notifications_muted": bool(row.get("notifications_muted", False)),
        "notifications_muted_until": row.get("notifications_muted_until"),
        "created_at": row["created_at"],
        "last_message_at": row["last_message_created_at"] or row["last_message_at"],
        "last_message_body": row["last_message_body"],
        "last_message_sender_id": row["last_message_sender_id"],
    }


def _fetch_enriched_dm_thread(cur, thread_id: UUID, viewer_id: UUID) -> Optional[Dict[str, Any]]:
    cur.execute(
        """
        SELECT dt.thread_id::text,
               dt.user_a::text,
               dt.user_b::text,
               COALESCE(dt.profile_shared_by_a, FALSE) AS profile_shared_by_a,
               COALESCE(dt.profile_shared_by_b, FALSE) AS profile_shared_by_b,
               COALESCE(other.privacy_mode, FALSE) AS other_privacy_mode,
               dt.origin_event_id::text,
               e.title AS origin_event_title,
               dt.initiated_by::text,
               dt.accepted_at,
               dt.blocked_by::text,
               dt.reported_by::text,
               dt.created_at,
               dt.last_message_at,
               other.user_id::text AS other_user_id,
               COALESCE(other.full_name, 'Red Deer Member') AS other_full_name,
               other.avatar_url AS other_avatar_url,
               (COALESCE(other.is_verified, FALSE) OR COALESCE(other.is_liveness_verified, FALSE)) AS other_is_verified,
               (cmute.target_id IS NOT NULL) AS notifications_muted,
               cmute.muted_until AS notifications_muted_until,
               lm.content AS last_message_body,
               lm.sender_id::text AS last_message_sender_id,
               lm.created_at AS last_message_created_at,
               (
                 SELECT COUNT(*)::int
                 FROM public.direct_messages dm_cnt
                 WHERE dm_cnt.thread_id = dt.thread_id
                   AND dm_cnt.sender_id = dt.initiated_by
               ) AS initiator_msg_count
        FROM public.direct_threads dt
        JOIN public.users other
          ON other.user_id = CASE WHEN dt.user_a = %s THEN dt.user_b ELSE dt.user_a END
        LEFT JOIN public.events e ON e.event_id = dt.origin_event_id
        LEFT JOIN public.chat_mutes cmute
          ON cmute.user_id = %s
         AND cmute.chat_type = 'dm'
         AND cmute.target_id = dt.thread_id
         AND (cmute.muted_until IS NULL OR cmute.muted_until > NOW())
        LEFT JOIN LATERAL (
            SELECT dm.content, dm.sender_id, dm.created_at
            FROM public.direct_messages dm
            WHERE dm.thread_id = dt.thread_id
            ORDER BY dm.created_at DESC
            LIMIT 1
        ) lm ON TRUE
        WHERE dt.thread_id = %s
          AND (dt.user_a = %s OR dt.user_b = %s);
        """,
        (viewer_id, viewer_id, thread_id, viewer_id, viewer_id),
    )
    row = cur.fetchone()
    if not row:
        return None
    return _serialize_dm_thread(row, str(viewer_id))


def _find_shared_event(cur, user_id: UUID, target_user_id: UUID, preferred_event_id: Optional[UUID]) -> Optional[UUID]:
    if preferred_event_id is not None:
        cur.execute(
            """
            SELECT e.event_id
            FROM public.events e
            WHERE e.event_id = %s
              AND (
                e.host_id = %s
                OR EXISTS (
                  SELECT 1 FROM public.tickets t1
                  WHERE t1.event_id = e.event_id AND t1.user_id = %s AND t1.status IN ('issued', 'checked_in')
                )
              )
              AND (
                e.host_id = %s
                OR EXISTS (
                  SELECT 1 FROM public.tickets t2
                  WHERE t2.event_id = e.event_id AND t2.user_id = %s AND t2.status IN ('issued', 'checked_in')
                )
              )
            LIMIT 1;
            """,
            (preferred_event_id, user_id, user_id, target_user_id, target_user_id),
        )
        row = cur.fetchone()
        return _as_uuid(row["event_id"]) if row else None

    cur.execute(
        """
        SELECT e.event_id
        FROM public.events e
        WHERE (
            e.host_id = %s
            OR EXISTS (
              SELECT 1 FROM public.tickets t1
              WHERE t1.event_id = e.event_id AND t1.user_id = %s AND t1.status IN ('issued', 'checked_in')
            )
          )
          AND (
            e.host_id = %s
            OR EXISTS (
              SELECT 1 FROM public.tickets t2
              WHERE t2.event_id = e.event_id AND t2.user_id = %s AND t2.status IN ('issued', 'checked_in')
            )
          )
        ORDER BY e.created_at DESC
        LIMIT 1;
        """,
        (user_id, user_id, target_user_id, target_user_id),
    )
    row = cur.fetchone()
    return _as_uuid(row["event_id"]) if row else None


def _verify_chat_access(event_id: UUID, raw_user_id: Any) -> dict:
    user_id = _as_uuid(raw_user_id)
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT e.event_id, e.host_id, e.title AS event_title, e.capacity,
                       u.full_name, u.avatar_url, u.role,
                       COALESCE(u.is_liveness_verified, FALSE) AS is_liveness_verified,
                       (COALESCE(u.is_verified, FALSE) OR COALESCE(u.is_liveness_verified, FALSE)) AS is_verified
                FROM public.events e
                JOIN public.users u ON u.user_id = %s
                WHERE e.event_id = %s;
                """,
                (user_id, event_id),
            )
            ctx = cur.fetchone()
            if not ctx:
                raise HTTPException(status_code=404, detail="Event not found.")

            cur.execute("SELECT chat_id FROM public.group_chats WHERE event_id = %s;", (event_id,))
            chat_row = cur.fetchone()
            if not chat_row:
                cur.execute(
                    """
                    INSERT INTO public.group_chats (event_id)
                    VALUES (%s)
                    RETURNING chat_id;
                    """,
                    (event_id,),
                )
                chat_row = cur.fetchone()
                conn.commit()

            chat_id = chat_row["chat_id"]
            is_host = (
                (ctx["host_id"] is not None and _as_uuid(ctx["host_id"]) == user_id)
                or ctx["role"] == "admin"
            )

            cur.execute(
                "SELECT action FROM public.chat_moderation WHERE chat_id = %s AND user_id = %s;",
                (chat_id, user_id),
            )
            mod = cur.fetchone()
            if not is_host and mod and mod["action"] == "kicked":
                raise HTTPException(status_code=403, detail="You have been removed from this event chat.")

            if not is_host:
                cur.execute(
                    """
                    SELECT 1 FROM public.tickets
                    WHERE event_id = %s AND user_id = %s AND status IN ('issued', 'checked_in');
                    """,
                    (event_id, user_id),
                )
                if not cur.fetchone():
                    raise HTTPException(status_code=403, detail="Pass required to enter this event chat.")

            cur.execute(
                """
                SELECT COUNT(DISTINCT t.user_id)::int AS member_count
                FROM public.tickets t
                LEFT JOIN public.chat_moderation cm
                  ON cm.chat_id = %s AND cm.user_id = t.user_id AND cm.action = 'kicked'
                WHERE t.event_id = %s
                  AND t.status IN ('issued', 'checked_in')
                  AND cm.user_id IS NULL;
                """,
                (chat_id, event_id),
            )
            member_count = int(cur.fetchone()["member_count"] or 0)

            return {
                "event_id": event_id,
                "event_title": ctx["event_title"] or "Event Chat",
                "chat_id": chat_id,
                "host_id": ctx["host_id"],
                "capacity": int(ctx["capacity"]) if ctx["capacity"] is not None else None,
                "member_count": member_count,
                "is_host": is_host,
                "is_muted": (not is_host) and bool(mod and mod["action"] == "muted"),
                "full_name": ctx["full_name"] or "Red Deer Member",
                "avatar_url": ctx["avatar_url"],
                "is_verified": bool(ctx["is_verified"]),
                "is_liveness_verified": bool(ctx["is_liveness_verified"]),
            }


def _insert_lobby_message_sync(event_id: UUID, me: UUID, text: str) -> Tuple[dict, Any, str]:
    ctx = _verify_chat_access(event_id, me)
    if ctx["is_muted"]:
        raise HTTPException(status_code=403, detail="You are muted by the event host.")

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO public.chat_messages (chat_id, sender_id, body)
                VALUES (%s, %s, %s)
                RETURNING message_id::text, sent_at;
                """,
                (ctx["chat_id"], me, text),
            )
            saved = cur.fetchone()
            _mark_dedup_read_on_cur(cur, me, f"group_chat:{event_id}")
        conn.commit()

    payload = {
        "message_id": saved["message_id"],
        "sender_id": str(me),
        "sender_name": ctx["full_name"],
        "avatar_url": ctx["avatar_url"],
        "is_host": ctx["is_host"],
        "is_verified": ctx["is_verified"],
        "is_liveness_verified": ctx["is_liveness_verified"],
        "body": text,
        "content": text,
        "reactions": [],
        "is_pinned": False,
        "sent_at": saved["sent_at"].isoformat(),
        "created_at": saved["sent_at"].isoformat(),
    }
    return payload, ctx["chat_id"], ctx["event_title"]


def _insert_ws_message_sync(ctx: dict, user_id: UUID, text: str) -> Tuple[str, Optional[dict]]:
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            if not ctx["is_host"]:
                cur.execute(
                    "SELECT action FROM public.chat_moderation WHERE chat_id = %s AND user_id = %s;",
                    (ctx["chat_id"], user_id),
                )
                mod = cur.fetchone()
                if mod and mod["action"] == "kicked":
                    return "kicked", None
                if mod and mod["action"] == "muted":
                    return "muted", None

            cur.execute(
                """
                INSERT INTO public.chat_messages (chat_id, sender_id, body)
                VALUES (%s, %s, %s)
                RETURNING message_id::text, sent_at;
                """,
                (ctx["chat_id"], user_id, text),
            )
            saved = cur.fetchone()
            _mark_dedup_read_on_cur(cur, user_id, f"group_chat:{ctx['event_id']}")
        conn.commit()

    return "ok", {
        "message_id": saved["message_id"],
        "sender_id": str(user_id),
        "sender_name": ctx["full_name"],
        "avatar_url": ctx["avatar_url"],
        "is_host": ctx["is_host"],
        "is_verified": ctx["is_verified"],
        "is_liveness_verified": ctx["is_liveness_verified"],
        "body": text,
        "content": text,
        "reactions": [],
        "sent_at": saved["sent_at"].isoformat(),
        "created_at": saved["sent_at"].isoformat(),
    }


def _apply_moderation_sync(event_id: UUID, host: CurrentUser, body: ModerationRequest) -> Tuple[UUID, str]:
    host_id = _as_uuid(host.user_id)
    target_id = _as_uuid(body.target_user_id)

    if target_id == host_id:
        raise HTTPException(status_code=400, detail="You cannot moderate yourself.")

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT event_id, host_id FROM public.events WHERE event_id = %s;",
                (event_id,),
            )
            ev = cur.fetchone()
            if not ev:
                raise HTTPException(status_code=404, detail="Event not found.")
            if str(ev["host_id"]) != str(host_id) and host.role != "admin":
                raise HTTPException(status_code=403, detail="Not authorized to moderate this event chat.")
            if ev["host_id"] is not None and _as_uuid(ev["host_id"]) == target_id:
                raise HTTPException(status_code=400, detail="You cannot moderate the event host.")

            cur.execute("SELECT chat_id FROM public.group_chats WHERE event_id = %s;", (event_id,))
            chat = cur.fetchone()
            if not chat:
                cur.execute(
                    "INSERT INTO public.group_chats (event_id) VALUES (%s) RETURNING chat_id;",
                    (event_id,),
                )
                chat = cur.fetchone()

            if body.action == "unmuted":
                cur.execute(
                    "DELETE FROM public.chat_moderation WHERE chat_id = %s AND user_id = %s;",
                    (chat["chat_id"], target_id),
                )
            else:
                cur.execute(
                    """
                    INSERT INTO public.chat_moderation (chat_id, user_id, action, reason)
                    VALUES (%s, %s, %s, %s)
                    ON CONFLICT (chat_id, user_id) DO UPDATE SET
                        action = EXCLUDED.action,
                        reason = EXCLUDED.reason,
                        created_at = NOW();
                    """,
                    (chat["chat_id"], target_id, body.action, body.reason),
                )
        conn.commit()
    return target_id, body.action


@router.get("/mutes")
def list_my_chat_mutes(current_user: CurrentUser = Depends(get_current_user)):
    me = _as_uuid(current_user.user_id)
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT chat_type, target_id::text, muted_until
            FROM public.chat_mutes
            WHERE user_id = %s
              AND (muted_until IS NULL OR muted_until > NOW());
            """,
            (me,),
        )
        rows = cur.fetchall()

    dm_thread_ids = [r["target_id"] for r in rows if r["chat_type"] == "dm"]
    event_ids = [r["target_id"] for r in rows if r["chat_type"] == "group"]
    return {
        "dm_thread_ids": dm_thread_ids,
        "event_ids": event_ids,
        "mutes": rows,
    }


@router.get("/dm/threads")
def list_direct_threads(current_user: CurrentUser = Depends(get_current_user)):
    try:
        viewer_id = _as_uuid(current_user.user_id)
        viewer_str = str(viewer_id)
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT dt.thread_id::text,
                       dt.user_a::text,
                       dt.user_b::text,
                       COALESCE(dt.profile_shared_by_a, FALSE) AS profile_shared_by_a,
                       COALESCE(dt.profile_shared_by_b, FALSE) AS profile_shared_by_b,
                       COALESCE(other.privacy_mode, FALSE) AS other_privacy_mode,
                       dt.origin_event_id::text,
                       e.title AS origin_event_title,
                       dt.initiated_by::text,
                       dt.accepted_at,
                       dt.blocked_by::text,
                       dt.reported_by::text,
                       dt.created_at,
                       dt.last_message_at,
                       other.user_id::text AS other_user_id,
                       COALESCE(other.full_name, 'Red Deer Member') AS other_full_name,
                       other.avatar_url AS other_avatar_url,
                       (COALESCE(other.is_verified, FALSE) OR COALESCE(other.is_liveness_verified, FALSE)) AS other_is_verified,
                       (cmute.target_id IS NOT NULL) AS notifications_muted,
                       cmute.muted_until AS notifications_muted_until,
                       lm.content AS last_message_body,
                       lm.sender_id::text AS last_message_sender_id,
                       lm.created_at AS last_message_created_at,
                       (
                         SELECT COUNT(*)::int
                         FROM public.direct_messages dm_cnt
                         WHERE dm_cnt.thread_id = dt.thread_id
                           AND dm_cnt.sender_id = dt.initiated_by
                       ) AS initiator_msg_count
                FROM public.direct_threads dt
                JOIN public.users other
                  ON other.user_id = CASE WHEN dt.user_a = %s THEN dt.user_b ELSE dt.user_a END
                LEFT JOIN public.events e ON e.event_id = dt.origin_event_id
                LEFT JOIN public.chat_mutes cmute
                  ON cmute.user_id = %s
                 AND cmute.chat_type = 'dm'
                 AND cmute.target_id = dt.thread_id
                 AND (cmute.muted_until IS NULL OR cmute.muted_until > NOW())
                LEFT JOIN LATERAL (
                    SELECT dm.content, dm.sender_id, dm.created_at
                    FROM public.direct_messages dm
                    WHERE dm.thread_id = dt.thread_id
                    ORDER BY dm.created_at DESC
                    LIMIT 1
                ) lm ON TRUE
                WHERE dt.user_a = %s OR dt.user_b = %s
                ORDER BY COALESCE(lm.created_at, dt.last_message_at) DESC;
                """,
                (viewer_id, viewer_id, viewer_id, viewer_id),
            )
            rows = cur.fetchall()
        return {"threads": [_serialize_dm_thread(r, viewer_str) for r in rows]}
    except HTTPException:
        raise
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail=f"Direct messaging database error: {exc.diag.message_primary or exc}")
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Could not load direct threads: {exc}")


@router.post("/dm/start")
def start_direct_thread(
    req: StartDirectChatRequest,
    current_user: CurrentUser = Depends(get_current_user),
):
    try:
        me = _as_uuid(current_user.user_id)
        target = _as_uuid(req.target_user_id)
        if me == target:
            raise HTTPException(status_code=400, detail="You cannot start a direct chat with yourself.")

        user_a, user_b = (me, target) if str(me) < str(target) else (target, me)

        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
            cur.execute("SELECT 1 FROM public.users WHERE user_id = %s;", (target,))
            if not cur.fetchone():
                raise HTTPException(status_code=404, detail="Member not found.")

            cur.execute(
                "SELECT thread_id FROM public.direct_threads WHERE user_a = %s AND user_b = %s;",
                (user_a, user_b),
            )
            existing = cur.fetchone()
            if existing:
                thread = _fetch_enriched_dm_thread(cur, _as_uuid(existing["thread_id"]), me)
                return {"thread": thread, "created": False}

            shared_event_id = _find_shared_event(cur, me, target, req.event_id)
            if not shared_event_id:
                raise HTTPException(
                    status_code=403,
                    detail="You can only start a private chat with someone who shares an event pass with you.",
                )

            cur.execute(
                """
                INSERT INTO public.direct_threads (user_a, user_b, origin_event_id, initiated_by)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (user_a, user_b) DO NOTHING;
                """,
                (user_a, user_b, shared_event_id, me),
            )
            conn.commit()

            cur.execute(
                "SELECT thread_id FROM public.direct_threads WHERE user_a = %s AND user_b = %s;",
                (user_a, user_b),
            )
            created_row = cur.fetchone()
            thread = _fetch_enriched_dm_thread(cur, _as_uuid(created_row["thread_id"]), me)
            return {"thread": thread, "created": True}
    except HTTPException:
        raise
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail=f"Direct messaging database error: {exc.diag.message_primary or exc}")
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Could not start private chat: {exc}")


@router.get("/dm/{thread_id}/messages")
def get_direct_messages(
    thread_id: UUID,
    current_user: CurrentUser = Depends(get_current_user),
):
    try:
        me = _as_uuid(current_user.user_id)
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
            thread = _fetch_enriched_dm_thread(cur, thread_id, me)
            if not thread:
                raise HTTPException(status_code=404, detail="Direct conversation not found.")

            cur.execute(
                """
                SELECT dm.message_id::text,
                       dm.thread_id::text,
                       dm.sender_id::text,
                       COALESCE(u.full_name, 'Red Deer Member') AS sender_name,
                       u.avatar_url,
                       (COALESCE(u.is_verified, FALSE) OR COALESCE(u.is_liveness_verified, FALSE)) AS is_verified,
                       dm.content,
                       dm.content AS body,
                       dm.created_at,
                       dm.created_at AS sent_at
                FROM public.direct_messages dm
                JOIN public.users u ON u.user_id = dm.sender_id
                WHERE dm.thread_id = %s
                ORDER BY dm.created_at DESC
                LIMIT 150;
                """,
                (thread_id,),
            )
            messages = cur.fetchall()
            messages.reverse()
            msg_ids = [UUID(m["message_id"]) for m in messages]
            reactions_map = _fetch_dm_reactions_map(cur, msg_ids, me)
            for m in messages:
                m["reactions"] = reactions_map.get(m["message_id"], [])

            _mark_dedup_read_on_cur(cur, me, f"dm:{thread_id}")
            conn.commit()
        return {"thread": thread, "messages": messages}
    except HTTPException:
        raise
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail=f"Direct messaging database error: {exc.diag.message_primary or exc}")
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Could not load messages: {exc}")


@router.post("/dm/{thread_id}/messages")
def send_direct_message(
    thread_id: UUID,
    req: SendMessageRequest,
    background_tasks: BackgroundTasks,
    current_user: CurrentUser = Depends(get_current_user),
):
    try:
        me = _as_uuid(current_user.user_id)
        text = _extract_message_text(req, max_len=2000)

        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT dt.thread_id, dt.user_a, dt.user_b, dt.blocked_by, dt.initiated_by, dt.accepted_at,
                       COALESCE(u.full_name, 'Red Deer Member') AS full_name,
                       u.avatar_url,
                       (COALESCE(u.is_verified, FALSE) OR COALESCE(u.is_liveness_verified, FALSE)) AS is_verified
                FROM public.direct_threads dt
                JOIN public.users u ON u.user_id = %s
                WHERE dt.thread_id = %s
                  AND (dt.user_a = %s OR dt.user_b = %s)
                FOR UPDATE OF dt;
                """,
                (me, thread_id, me, me),
            )
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Direct conversation not found.")
            if row["blocked_by"] is not None:
                raise HTTPException(status_code=403, detail="This conversation is currently blocked.")

            recipient_id = (
                _as_uuid(row["user_b"]) if _as_uuid(row["user_a"]) == me else _as_uuid(row["user_a"])
            )

            if row["accepted_at"] is None and row["initiated_by"] is not None:
                if _as_uuid(row["initiated_by"]) == me:
                    cur.execute(
                        """
                        SELECT COUNT(*)::int AS sent_count
                        FROM public.direct_messages
                        WHERE thread_id = %s AND sender_id = %s;
                        """,
                        (thread_id, me),
                    )
                    if int(cur.fetchone()["sent_count"] or 0) >= PRE_REPLY_MESSAGE_LIMIT:
                        raise HTTPException(
                            status_code=429,
                            detail="You can send up to 2 messages until they reply or accept.",
                        )
                else:
                    cur.execute(
                        "UPDATE public.direct_threads SET accepted_at = NOW() WHERE thread_id = %s;",
                        (thread_id,),
                    )

            cur.execute(
                """
                INSERT INTO public.direct_messages (thread_id, sender_id, content)
                VALUES (%s, %s, %s)
                RETURNING message_id::text, created_at;
                """,
                (thread_id, me, text),
            )
            saved = cur.fetchone()
            cur.execute(
                "UPDATE public.direct_threads SET last_message_at = %s WHERE thread_id = %s;",
                (saved["created_at"], thread_id),
            )
            _mark_dedup_read_on_cur(cur, me, f"dm:{thread_id}")
            conn.commit()
            updated_thread = _fetch_enriched_dm_thread(cur, thread_id, me)

        background_tasks.add_task(
            notify_dm_recipient,
            thread_id,
            me,
            row["full_name"],
            recipient_id,
            text,
        )

        return {
            "thread": updated_thread,
            "message": {
                "message_id": saved["message_id"],
                "thread_id": str(thread_id),
                "sender_id": str(me),
                "sender_name": row["full_name"],
                "avatar_url": row["avatar_url"],
                "is_verified": bool(row["is_verified"]),
                "content": text,
                "body": text,
                "reactions": [],
                "created_at": saved["created_at"].isoformat(),
                "sent_at": saved["created_at"].isoformat(),
            },
        }
    except HTTPException:
        raise
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail=f"Direct messaging database error: {exc.diag.message_primary or exc}")
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Could not send message: {exc}")


@router.post("/dm/{thread_id}/messages/{message_id}/react")
def react_to_direct_message(
    thread_id: UUID,
    message_id: UUID,
    req: ReactionRequest,
    current_user: CurrentUser = Depends(get_current_user),
):
    me = _as_uuid(current_user.user_id)
    emoji = _clean_emoji(req.emoji)

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT thread_id, blocked_by
            FROM public.direct_threads
            WHERE thread_id = %s AND (user_a = %s OR user_b = %s);
            """,
            (thread_id, me, me),
        )
        thread_row = cur.fetchone()
        if not thread_row:
            raise HTTPException(status_code=404, detail="Direct conversation not found.")
        if thread_row["blocked_by"] is not None:
            raise HTTPException(status_code=403, detail="This conversation is currently blocked.")

        cur.execute(
            "SELECT 1 FROM public.direct_messages WHERE message_id = %s AND thread_id = %s;",
            (message_id, thread_id),
        )
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Message not found.")

        cur.execute(
            """
            DELETE FROM public.direct_message_reactions
            WHERE message_id = %s AND user_id = %s AND emoji = %s
            RETURNING 1;
            """,
            (message_id, me, emoji),
        )
        if not cur.fetchone():
            cur.execute(
                """
                INSERT INTO public.direct_message_reactions (message_id, user_id, emoji)
                VALUES (%s, %s, %s)
                ON CONFLICT DO NOTHING;
                """,
                (message_id, me, emoji),
            )
        conn.commit()
        reactions_map = _fetch_dm_reactions_map(cur, [message_id], me)

    return {
        "message_id": str(message_id),
        "reactions": reactions_map.get(str(message_id), []),
    }


@router.post("/dm/{thread_id}/accept")
def accept_direct_thread(
    thread_id: UUID,
    current_user: CurrentUser = Depends(get_current_user),
):
    try:
        me = _as_uuid(current_user.user_id)
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT thread_id, blocked_by
                FROM public.direct_threads
                WHERE thread_id = %s AND (user_a = %s OR user_b = %s);
                """,
                (thread_id, me, me),
            )
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Direct conversation not found.")
            if row["blocked_by"] is not None:
                raise HTTPException(status_code=403, detail="Unblock this conversation before accepting.")

            cur.execute(
                "UPDATE public.direct_threads SET accepted_at = COALESCE(accepted_at, NOW()) WHERE thread_id = %s;",
                (thread_id,),
            )
            conn.commit()
            thread = _fetch_enriched_dm_thread(cur, thread_id, me)
        return {"thread": thread}
    except HTTPException:
        raise
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail=f"Direct messaging database error: {exc.diag.message_primary or exc}")
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Could not accept conversation: {exc}")


@router.post("/dm/{thread_id}/block")
def toggle_direct_block(
    thread_id: UUID,
    req: BlockDirectChatRequest,
    current_user: CurrentUser = Depends(get_current_user),
):
    try:
        me = _as_uuid(current_user.user_id)
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT thread_id, blocked_by
                FROM public.direct_threads
                WHERE thread_id = %s AND (user_a = %s OR user_b = %s);
                """,
                (thread_id, me, me),
            )
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Direct conversation not found.")

            blocked_by = _as_uuid(row["blocked_by"]) if row["blocked_by"] is not None else None

            if req.blocked:
                if blocked_by is not None and blocked_by != me:
                    raise HTTPException(status_code=403, detail="This conversation is already blocked.")
                if req.report_spam:
                    cur.execute(
                        """
                        UPDATE public.direct_threads
                        SET blocked_by = %s,
                            reported_by = %s,
                            report_reason = %s
                        WHERE thread_id = %s;
                        """,
                        (me, me, req.reason or "Reported spam or unwanted messages", thread_id),
                    )
                else:
                    cur.execute(
                        "UPDATE public.direct_threads SET blocked_by = %s WHERE thread_id = %s;",
                        (me, thread_id),
                    )
            else:
                if blocked_by is not None and blocked_by != me:
                    raise HTTPException(status_code=403, detail="Only the member who blocked this chat can unblock it.")
                cur.execute(
                    "UPDATE public.direct_threads SET blocked_by = NULL WHERE thread_id = %s;",
                    (thread_id,),
                )

            conn.commit()
            thread = _fetch_enriched_dm_thread(cur, thread_id, me)
        return {"thread": thread}
    except HTTPException:
        raise
    except psycopg.Error as exc:
        raise HTTPException(status_code=503, detail=f"Direct messaging database error: {exc.diag.message_primary or exc}")
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Could not update block status: {exc}")


@router.post("/dm/{thread_id}/share-profile")
def toggle_direct_profile_share(
    thread_id: UUID,
    req: ShareProfileRequest,
    current_user: CurrentUser = Depends(get_current_user),
):
    try:
        me = _as_uuid(current_user.user_id)
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
            cur.execute(
                """
                SELECT thread_id, user_a, user_b, blocked_by
                FROM public.direct_threads
                WHERE thread_id = %s AND (user_a = %s OR user_b = %s);
                """,
                (thread_id, me, me),
            )
            row = cur.fetchone()
            if not row:
                raise HTTPException(status_code=404, detail="Direct conversation not found.")
            if row["blocked_by"] is not None:
                raise HTTPException(
                    status_code=403,
                    detail="Unblock this conversation before changing profile sharing.",
                )

            if _as_uuid(row["user_a"]) == me:
                cur.execute(
                    "UPDATE public.direct_threads SET profile_shared_by_a = %s WHERE thread_id = %s;",
                    (bool(req.shared), thread_id),
                )
            else:
                cur.execute(
                    "UPDATE public.direct_threads SET profile_shared_by_b = %s WHERE thread_id = %s;",
                    (bool(req.shared), thread_id),
                )

            conn.commit()
            thread = _fetch_enriched_dm_thread(cur, thread_id, me)
        return {"thread": thread}
    except HTTPException:
        raise
    except psycopg.Error as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Direct messaging database error: {exc.diag.message_primary or exc}",
        )
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"Could not update profile sharing: {exc}")


@router.post("/dm/{thread_id}/mute")
def toggle_direct_mute(
    thread_id: UUID,
    req: MuteChatRequest,
    current_user: CurrentUser = Depends(get_current_user),
):
    me = _as_uuid(current_user.user_id)
    muted_until = (
        datetime.now(timezone.utc) + timedelta(hours=req.duration_hours)
        if (req.muted and req.duration_hours is not None)
        else None
    )

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT thread_id
            FROM public.direct_threads
            WHERE thread_id = %s AND (user_a = %s OR user_b = %s);
            """,
            (thread_id, me, me),
        )
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Direct conversation not found.")

        if req.muted:
            cur.execute(
                """
                INSERT INTO public.chat_mutes (user_id, chat_type, target_id, muted_until, updated_at)
                VALUES (%s, 'dm', %s, %s, NOW())
                ON CONFLICT (user_id, chat_type, target_id)
                DO UPDATE SET muted_until = EXCLUDED.muted_until, updated_at = NOW();
                """,
                (me, thread_id, muted_until),
            )
        else:
            cur.execute(
                """
                DELETE FROM public.chat_mutes
                WHERE user_id = %s AND chat_type = 'dm' AND target_id = %s;
                """,
                (me, thread_id),
            )

        conn.commit()
        thread = _fetch_enriched_dm_thread(cur, thread_id, me)

    return {
        "thread": thread,
        "notifications_muted": bool(req.muted),
        "notifications_muted_until": thread["notifications_muted_until"] if thread else None,
    }


@router.post("/{event_id}/mute")
def toggle_group_chat_mute(
    event_id: UUID,
    req: MuteChatRequest,
    current_user: CurrentUser = Depends(get_current_user),
):
    me = _as_uuid(current_user.user_id)
    _verify_chat_access(event_id, me)
    muted_until = (
        datetime.now(timezone.utc) + timedelta(hours=req.duration_hours)
        if (req.muted and req.duration_hours is not None)
        else None
    )

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        if req.muted:
            cur.execute(
                """
                INSERT INTO public.chat_mutes (user_id, chat_type, target_id, muted_until, updated_at)
                VALUES (%s, 'group', %s, %s, NOW())
                ON CONFLICT (user_id, chat_type, target_id)
                DO UPDATE SET muted_until = EXCLUDED.muted_until, updated_at = NOW();
                """,
                (me, event_id, muted_until),
            )
        else:
            cur.execute(
                """
                DELETE FROM public.chat_mutes
                WHERE user_id = %s AND chat_type = 'group' AND target_id = %s;
                """,
                (me, event_id),
            )
        conn.commit()

    return {
        "event_id": str(event_id),
        "notifications_muted": bool(req.muted),
        "notifications_muted_until": muted_until.isoformat() if muted_until else None,
    }


@router.get("/{event_id}/messages")
def get_chat_history(event_id: UUID, current_user: CurrentUser = Depends(get_current_user)):
    me = _as_uuid(current_user.user_id)
    ctx = _verify_chat_access(event_id, me)
    host_uuid = _as_uuid(ctx["host_id"]) if ctx["host_id"] else None

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT m.message_id::text,
                       m.sender_id::text,
                       COALESCE(u.full_name, 'Red Deer Member') AS sender_name,
                       u.avatar_url,
                       (%s::uuid IS NOT NULL AND m.sender_id = %s::uuid) AS is_host,
                       (COALESCE(u.is_verified, FALSE) OR COALESCE(u.is_liveness_verified, FALSE)) AS is_verified,
                       COALESCE(u.is_liveness_verified, FALSE) AS is_liveness_verified,
                       m.body,
                       m.body AS content,
                       m.is_pinned,
                       m.sent_at,
                       m.sent_at AS created_at
                FROM public.chat_messages m
                JOIN public.users u ON u.user_id = m.sender_id
                WHERE m.chat_id = %s
                ORDER BY m.is_pinned DESC, m.sent_at DESC
                LIMIT 100;
                """,
                (host_uuid, host_uuid, ctx["chat_id"]),
            )
            messages = cur.fetchall()
            messages.sort(key=lambda m: (not bool(m["is_pinned"]), m["sent_at"]))
            msg_ids = [int(m["message_id"]) for m in messages]
            reactions_map = _fetch_lobby_reactions_map(cur, msg_ids, me)
            for m in messages:
                m["reactions"] = reactions_map.get(m["message_id"], [])

            moderated_users: Dict[str, str] = {}
            if ctx["is_host"]:
                cur.execute(
                    "SELECT user_id::text, action FROM public.chat_moderation WHERE chat_id = %s;",
                    (ctx["chat_id"],),
                )
                moderated_users = {r["user_id"]: r["action"] for r in cur.fetchall()}

            cur.execute(
                """
                SELECT muted_until
                FROM public.chat_mutes
                WHERE user_id = %s
                  AND chat_type = 'group'
                  AND target_id = %s
                  AND (muted_until IS NULL OR muted_until > NOW())
                LIMIT 1;
                """,
                (me, event_id),
            )
            mute_row = cur.fetchone()

            _mark_dedup_read_on_cur(cur, me, f"group_chat:{event_id}")
        conn.commit()

    return {
        "chat_id": str(ctx["chat_id"]),
        "is_host": ctx["is_host"],
        "is_muted": ctx["is_muted"],
        "notifications_muted": bool(mute_row),
        "notifications_muted_until": mute_row["muted_until"] if mute_row else None,
        "member_count": ctx["member_count"],
        "capacity": ctx["capacity"],
        "moderated_users": moderated_users,
        "messages": messages,
    }


@router.post("/{event_id}/messages")
async def post_chat_message(
    event_id: UUID,
    req: SendMessageRequest,
    background_tasks: BackgroundTasks,
    current_user: CurrentUser = Depends(get_current_user),
):
    me = _as_uuid(current_user.user_id)
    text = _extract_message_text(req, max_len=1000)
    payload, chat_id, event_title = await run_in_threadpool(
        _insert_lobby_message_sync, event_id, me, text
    )
    await manager.broadcast(str(event_id), payload)
    background_tasks.add_task(
        notify_group_chat_members,
        event_id,
        chat_id,
        event_title,
        me,
        payload["sender_name"],
        text,
    )
    return {"message": payload}


@router.post("/{event_id}/messages/{message_id}/react")
def react_to_lobby_message(
    event_id: UUID,
    message_id: int,
    req: ReactionRequest,
    current_user: CurrentUser = Depends(get_current_user),
):
    me = _as_uuid(current_user.user_id)
    ctx = _verify_chat_access(event_id, me)
    if ctx["is_muted"]:
        raise HTTPException(status_code=403, detail="You are muted by the event host.")

    emoji = _clean_emoji(req.emoji)

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT 1 FROM public.chat_messages WHERE message_id = %s AND chat_id = %s;",
            (message_id, ctx["chat_id"]),
        )
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Message not found.")

        cur.execute(
            """
            DELETE FROM public.chat_message_reactions
            WHERE message_id = %s AND user_id = %s AND emoji = %s
            RETURNING 1;
            """,
            (message_id, me, emoji),
        )
        if not cur.fetchone():
            cur.execute(
                """
                INSERT INTO public.chat_message_reactions (message_id, user_id, emoji)
                VALUES (%s, %s, %s)
                ON CONFLICT DO NOTHING;
                """,
                (message_id, me, emoji),
            )
        conn.commit()
        reactions_map = _fetch_lobby_reactions_map(cur, [message_id], me)

    return {
        "message_id": str(message_id),
        "reactions": reactions_map.get(str(message_id), []),
    }


@router.websocket("/ws/{event_id}")
async def event_chat_websocket(websocket: WebSocket, event_id: UUID, token: str = Query(...)):
    if not SUPABASE_JWT_SECRET:
        await websocket.close(code=4003)
        return

    try:
        payload = jwt.decode(
            token, SUPABASE_JWT_SECRET, algorithms=["HS256"], audience="authenticated"
        )
        user_id = _as_uuid(payload["sub"])
        ctx = await run_in_threadpool(_verify_chat_access, event_id, user_id)
    except Exception:
        await websocket.close(code=4003)
        return

    room_key = str(event_id)
    await manager.connect(room_key, websocket, str(user_id))

    try:
        while True:
            data = await websocket.receive_json()
            text = str(data.get("body") or data.get("content") or "").strip()
            if not text or len(text) > 1000:
                continue

            status_flag, msg_payload = await run_in_threadpool(
                _insert_ws_message_sync, ctx, user_id, text
            )
            if status_flag == "kicked":
                await websocket.send_json({"error": "You have been removed from this event chat."})
                await websocket.close(code=4003)
                manager.disconnect(room_key, websocket)
                return
            if status_flag == "muted":
                await websocket.send_json({"error": "You are muted by the event host."})
                continue

            if msg_payload:
                await manager.broadcast(room_key, msg_payload)
                _spawn_ws_bg(
                    run_in_threadpool(
                        notify_group_chat_members,
                        event_id,
                        ctx["chat_id"],
                        ctx["event_title"],
                        user_id,
                        ctx["full_name"],
                        text,
                    )
                )
    except WebSocketDisconnect:
        manager.disconnect(room_key, websocket)


@router.post("/{event_id}/moderate")
async def moderate_chat_member(
    event_id: UUID,
    body: ModerationRequest,
    host: CurrentUser = Depends(require_host),
):
    target_id, action = await run_in_threadpool(_apply_moderation_sync, event_id, host, body)
    if action == "kicked":
        await manager.evict_user(str(event_id), str(target_id))
    return {"status": "moderated", "action": action, "target_user_id": str(target_id)}