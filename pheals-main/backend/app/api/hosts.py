import os
from pathlib import Path
from typing import Optional
from uuid import UUID

import psycopg
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, Header, HTTPException, status
from psycopg.rows import dict_row
from pydantic import BaseModel, Field, field_validator

from app.api.auth import CurrentUser, get_current_user, require_host

ROOT_ENV = Path(__file__).resolve().parents[3] / ".env"
BACKEND_ENV = Path(__file__).resolve().parents[2] / ".env"
load_dotenv(dotenv_path=ROOT_ENV if ROOT_ENV.exists() else BACKEND_ENV)

DATABASE_URL = os.getenv("SUPABASE_DB_URL") or os.getenv("DATABASE_URL") or ""

router = APIRouter(prefix="/hosts", tags=["Host Profiles & Reviews"])


def _clean_http_url(value: Optional[str], label: str = "URL") -> Optional[str]:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if not (cleaned.startswith("https://") or cleaned.startswith("http://")):
        raise ValueError(f"{label} must start with http:// or https://")
    return cleaned


def _clean_handle(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    cleaned = value.strip().lstrip("@")
    if not cleaned:
        return None
    if len(cleaned) > 60 or any(ch.isspace() for ch in cleaned):
        raise ValueError("Instagram handle cannot contain spaces")
    return cleaned


def get_optional_user(authorization: Optional[str] = Header(None)) -> Optional[CurrentUser]:
    if not authorization or not authorization.startswith("Bearer "):
        return None
    try:
        return get_current_user(authorization=authorization)
    except HTTPException:
        return None


class HostProfileUpdateRequest(BaseModel):
    organization_name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    bio: Optional[str] = Field(default=None, max_length=600)
    avatar_url: Optional[str] = Field(default=None, max_length=500)
    website_url: Optional[str] = Field(default=None, max_length=300)
    instagram_handle: Optional[str] = Field(default=None, max_length=60)

    @field_validator("avatar_url")
    @classmethod
    def validate_avatar_url(cls, v: Optional[str]) -> Optional[str]:
        return _clean_http_url(v, "Avatar URL")

    @field_validator("website_url")
    @classmethod
    def validate_website_url(cls, v: Optional[str]) -> Optional[str]:
        return _clean_http_url(v, "Website URL")

    @field_validator("instagram_handle")
    @classmethod
    def validate_instagram(cls, v: Optional[str]) -> Optional[str]:
        return _clean_handle(v)


class HostReviewRequest(BaseModel):
    event_id: UUID
    rating: int = Field(ge=1, le=5)
    comment: Optional[str] = Field(default=None, max_length=600)


def _fetch_host_summary(cur, host_id: UUID, viewer_id: Optional[UUID] = None):
    cur.execute(
        """
        SELECT
            h.host_id::text,
            h.organization_name,
            h.bio,
            h.avatar_url,
            h.website_url,
            h.instagram_handle,
            COALESCE(h.verified_venue_badge, FALSE) AS verified_venue_badge,
            (
                SELECT COUNT(*)::int
                FROM public.events e
                WHERE e.host_id = h.host_id
                  AND e.cancelled_at IS NULL
            ) AS total_events,
            (
                SELECT COUNT(*)::int
                FROM public.events e
                WHERE e.host_id = h.host_id
                  AND e.cancelled_at IS NULL
                  AND e.ends_at >= NOW()
            ) AS upcoming_count,
            (
                SELECT COUNT(*)::int
                FROM public.events e
                WHERE e.host_id = h.host_id
                  AND e.cancelled_at IS NULL
                  AND e.ends_at < NOW()
            ) AS past_count,
            (
                SELECT COUNT(*)::int
                FROM public.host_reviews r
                WHERE r.host_id = h.host_id
            ) AS review_count,
            (
                SELECT ROUND(AVG(r.rating)::numeric, 1)::float
                FROM public.host_reviews r
                WHERE r.host_id = h.host_id
            ) AS avg_rating,
            (
                SELECT COUNT(*)::int
                FROM public.host_follows hf
                WHERE hf.host_id = h.host_id
            ) AS follower_count,
            (
                %s::uuid IS NOT NULL
                AND EXISTS (
                    SELECT 1
                    FROM public.host_follows hf
                    WHERE hf.host_id = h.host_id
                      AND hf.follower_id = %s::uuid
                )
            ) AS is_following
        FROM public.hosts h
        WHERE h.host_id = %s;
        """,
        (viewer_id, viewer_id, host_id),
    )
    return cur.fetchone()


def _fetch_host_reviews(cur, host_id: UUID):
    cur.execute(
        """
        SELECT
            r.review_id::text,
            r.event_id::text,
            r.reviewer_id::text,
            r.rating,
            r.comment,
            r.created_at,
            r.updated_at,
            e.title AS event_title,
            e.starts_at AS event_starts_at,
            COALESCE(u.full_name, 'Red Deer Member') AS reviewer_name,
            u.avatar_url AS reviewer_avatar_url,
            (COALESCE(u.is_verified, FALSE) OR COALESCE(u.is_liveness_verified, FALSE)) AS reviewer_is_verified
        FROM public.host_reviews r
        JOIN public.events e ON e.event_id = r.event_id
        JOIN public.users u ON u.user_id = r.reviewer_id
        WHERE r.host_id = %s
        ORDER BY r.updated_at DESC
        LIMIT 50;
        """,
        (host_id,),
    )
    return cur.fetchall()


@router.get("/me")
def get_my_host_profile(host: CurrentUser = Depends(require_host)):
    host_uuid = UUID(str(host.user_id))
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        summary = _fetch_host_summary(cur, host_uuid, viewer_id=None)
        if not summary:
            raise HTTPException(status_code=404, detail="Host profile not found.")
        reviews = _fetch_host_reviews(cur, host_uuid)
    return {"host": summary, "reviews": reviews}


@router.patch("/me")
def update_my_host_profile(
    body: HostProfileUpdateRequest,
    host: CurrentUser = Depends(require_host),
):
    fields = body.model_fields_set
    if not fields:
        raise HTTPException(status_code=400, detail="No fields provided to update.")

    host_uuid = UUID(str(host.user_id))
    updates = []
    params = []

    if "organization_name" in fields and body.organization_name is not None:
        updates.append("organization_name = %s")
        params.append(body.organization_name.strip())
    if "bio" in fields:
        updates.append("bio = %s")
        params.append(body.bio.strip() if body.bio and body.bio.strip() else None)
    if "avatar_url" in fields:
        updates.append("avatar_url = %s")
        params.append(body.avatar_url)
    if "website_url" in fields:
        updates.append("website_url = %s")
        params.append(body.website_url)
    if "instagram_handle" in fields:
        updates.append("instagram_handle = %s")
        params.append(body.instagram_handle)

    if not updates:
        raise HTTPException(status_code=400, detail="No valid fields provided to update.")

    params.append(host_uuid)
    try:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
            cur.execute(
                f"UPDATE public.hosts SET {', '.join(updates)} WHERE host_id = %s RETURNING host_id;",
                params,
            )
            if not cur.fetchone():
                raise HTTPException(status_code=404, detail="Host profile not found.")
            conn.commit()
            summary = _fetch_host_summary(cur, host_uuid, viewer_id=None)
    except HTTPException:
        raise
    except psycopg.Error as exc:
        err_msg = getattr(getattr(exc, "diag", None), "message_primary", None) or str(exc)
        raise HTTPException(status_code=400, detail=f"Could not update host profile: {err_msg}")

    return {"host": summary}


@router.get("/following")
def list_followed_hosts(current_user: CurrentUser = Depends(get_current_user)):
    follower_uuid = UUID(str(current_user.user_id))
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT
                h.host_id::text,
                h.organization_name,
                h.bio,
                h.avatar_url,
                COALESCE(h.verified_venue_badge, FALSE) AS verified_venue_badge,
                hf.created_at AS followed_at,
                (
                    SELECT COUNT(*)::int
                    FROM public.events e
                    WHERE e.host_id = h.host_id
                      AND e.cancelled_at IS NULL
                      AND e.ends_at >= NOW()
                ) AS upcoming_count,
                (
                    SELECT COUNT(*)::int
                    FROM public.host_follows hf2
                    WHERE hf2.host_id = h.host_id
                ) AS follower_count,
                TRUE AS is_following
            FROM public.host_follows hf
            JOIN public.hosts h ON h.host_id = hf.host_id
            WHERE hf.follower_id = %s
            ORDER BY hf.created_at DESC;
            """,
            (follower_uuid,),
        )
        hosts = cur.fetchall()

    return {
        "count": len(hosts),
        "host_ids": [h["host_id"] for h in hosts],
        "hosts": hosts,
    }


@router.post("/{host_id}/follow")
def follow_host(
    host_id: UUID,
    current_user: CurrentUser = Depends(get_current_user),
):
    follower_uuid = UUID(str(current_user.user_id))
    if follower_uuid == host_id:
        raise HTTPException(status_code=400, detail="You cannot follow your own host profile.")

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute("SELECT host_id FROM public.hosts WHERE host_id = %s;", (host_id,))
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Host not found.")

        cur.execute(
            """
            INSERT INTO public.host_follows (follower_id, host_id)
            VALUES (%s, %s)
            ON CONFLICT (follower_id, host_id) DO NOTHING;
            """,
            (follower_uuid, host_id),
        )
        cur.execute(
            "SELECT COUNT(*)::int AS cnt FROM public.host_follows WHERE host_id = %s;",
            (host_id,),
        )
        follower_count = int(cur.fetchone()["cnt"] or 0)
        conn.commit()

    return {
        "host_id": str(host_id),
        "is_following": True,
        "follower_count": follower_count,
    }


@router.delete("/{host_id}/follow")
def unfollow_host(
    host_id: UUID,
    current_user: CurrentUser = Depends(get_current_user),
):
    follower_uuid = UUID(str(current_user.user_id))

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute("SELECT host_id FROM public.hosts WHERE host_id = %s;", (host_id,))
        if not cur.fetchone():
            raise HTTPException(status_code=404, detail="Host not found.")

        cur.execute(
            """
            DELETE FROM public.host_follows
            WHERE follower_id = %s AND host_id = %s;
            """,
            (follower_uuid, host_id),
        )
        cur.execute(
            "SELECT COUNT(*)::int AS cnt FROM public.host_follows WHERE host_id = %s;",
            (host_id,),
        )
        follower_count = int(cur.fetchone()["cnt"] or 0)
        conn.commit()

    return {
        "host_id": str(host_id),
        "is_following": False,
        "follower_count": follower_count,
    }


@router.get("/{host_id}")
def get_public_host_profile(
    host_id: UUID,
    viewer: Optional[CurrentUser] = Depends(get_optional_user),
):
    viewer_uuid = UUID(str(viewer.user_id)) if viewer else None

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        summary = _fetch_host_summary(cur, host_id, viewer_id=viewer_uuid)
        if not summary:
            raise HTTPException(status_code=404, detail="Host not found.")

        cur.execute(
            """
            SELECT
                e.event_id::text,
                e.host_id::text,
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
                (e.ends_at < NOW()) AS is_past,
                h.organization_name AS host_name,
                COALESCE(h.verified_venue_badge, FALSE) AS verified_venue_badge,
                COUNT(t.ticket_id) FILTER (WHERE t.status IN ('issued', 'checked_in'))::int AS tickets_sold,
                COUNT(t.ticket_id) FILTER (WHERE t.status = 'checked_in')::int AS checked_in_count
            FROM public.events e
            JOIN public.hosts h ON h.host_id = e.host_id
            LEFT JOIN public.tickets t ON t.event_id = e.event_id
            WHERE e.host_id = %s
              AND e.cancelled_at IS NULL
            GROUP BY e.event_id, h.organization_name, h.verified_venue_badge
            ORDER BY e.starts_at DESC;
            """,
            (host_id,),
        )
        all_events = cur.fetchall()
        reviews = _fetch_host_reviews(cur, host_id)

        eligible_events = []
        if viewer_uuid and viewer_uuid != host_id:
            cur.execute(
                """
                SELECT
                    e.event_id::text,
                    e.title,
                    e.starts_at,
                    r.rating AS existing_rating,
                    r.comment AS existing_comment
                FROM public.tickets t
                JOIN public.events e ON e.event_id = t.event_id
                LEFT JOIN public.host_reviews r
                  ON r.event_id = e.event_id AND r.reviewer_id = %s
                WHERE t.user_id = %s
                  AND e.host_id = %s
                  AND e.cancelled_at IS NULL
                  AND t.status = 'checked_in'
                ORDER BY e.starts_at DESC;
                """,
                (viewer_uuid, viewer_uuid, host_id),
            )
            eligible_events = cur.fetchall()

    upcoming_events = [e for e in all_events if not e["is_past"]]
    upcoming_events.reverse()
    past_events = [e for e in all_events if e["is_past"]]

    return {
        "host": summary,
        "is_following": bool(summary.get("is_following", False)),
        "follower_count": int(summary.get("follower_count") or 0),
        "upcoming_events": upcoming_events,
        "past_events": past_events,
        "reviews": reviews,
        "eligible_events": eligible_events,
    }


@router.post("/{host_id}/reviews", status_code=status.HTTP_201_CREATED)
def upsert_host_review(
    host_id: UUID,
    body: HostReviewRequest,
    current_user: CurrentUser = Depends(get_current_user),
):
    reviewer_uuid = UUID(str(current_user.user_id))
    if reviewer_uuid == host_id:
        raise HTTPException(status_code=400, detail="You cannot review your own host profile.")

    clean_comment = body.comment.strip() if body.comment and body.comment.strip() else None

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT event_id, host_id, title FROM public.events WHERE event_id = %s;",
            (body.event_id,),
        )
        ev = cur.fetchone()
        if not ev or str(ev["host_id"]) != str(host_id):
            raise HTTPException(status_code=404, detail="Event does not belong to this host.")

        cur.execute(
            """
            SELECT 1
            FROM public.tickets
            WHERE event_id = %s AND user_id = %s AND status = 'checked_in'
            LIMIT 1;
            """,
            (body.event_id, reviewer_uuid),
        )
        if not cur.fetchone():
            raise HTTPException(
                status_code=403,
                detail="Only guests who checked in at this event can leave a review.",
            )

        cur.execute(
            """
            INSERT INTO public.host_reviews (host_id, event_id, reviewer_id, rating, comment, updated_at)
            VALUES (%s, %s, %s, %s, %s, NOW())
            ON CONFLICT (event_id, reviewer_id)
            DO UPDATE SET
                rating = EXCLUDED.rating,
                comment = EXCLUDED.comment,
                updated_at = NOW()
            RETURNING review_id::text, event_id::text, rating, comment, created_at, updated_at;
            """,
            (host_id, body.event_id, reviewer_uuid, body.rating, clean_comment),
        )
        saved = cur.fetchone()
        conn.commit()
        summary = _fetch_host_summary(cur, host_id, viewer_id=reviewer_uuid)
        reviews = _fetch_host_reviews(cur, host_id)

    return {
        "review": saved,
        "host": summary,
        "reviews": reviews,
    }