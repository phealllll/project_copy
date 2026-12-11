import json
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import List, Optional, Tuple
from urllib.parse import unquote, urlparse
from uuid import UUID

import httpx
import psycopg
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, UploadFile
from psycopg import sql
from psycopg.rows import dict_row
from pydantic import BaseModel, Field, field_validator

from app.services.liveness import (
    MAX_IMAGE_BYTES,
    LivenessCheckError,
    ensure_liveness_ready,
    format_challenge_prompts,
    generate_challenge_steps,
    verify_liveness_challenge,
)
from app.storage_utils import (
    AVATAR_BUCKET,
    GALLERY_BUCKET,
    delete_storage_object,
    extract_storage_path_from_public_url,
    hydrate_photo_rows,
)

BASE_DIR = Path(__file__).resolve().parents[3]
for env_candidate in [
    BASE_DIR / ".env",
    BASE_DIR / "backend" / ".env",
    BASE_DIR / "frontend" / ".env",
]:
    if env_candidate.exists():
        load_dotenv(dotenv_path=env_candidate, override=False)

router = APIRouter(prefix="/auth", tags=["Auth"])

SUPABASE_URL = (
    os.getenv("SUPABASE_URL")
    or os.getenv("VITE_SUPABASE_URL")
    or ""
).strip().rstrip("/")
PARSED_SUPABASE_URL = urlparse(SUPABASE_URL) if SUPABASE_URL else urlparse("")

SUPABASE_KEY = (
    os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    or os.getenv("SUPABASE_ANON_KEY")
    or os.getenv("SUPABASE_KEY")
    or os.getenv("VITE_SUPABASE_ANON_KEY")
    or ""
).strip()

DATABASE_URL = os.getenv("SUPABASE_DB_URL") or os.getenv("DATABASE_URL") or ""
LEGACY_AVATAR_BUCKET = "avatars"

CHALLENGE_TTL_SECONDS = 90
MAX_VERIFY_FAILED_PER_HOUR = int(os.getenv("VERIFY_MAX_ATTEMPTS_PER_HOUR", "5"))
MAX_VERIFY_STARTS_PER_HOUR = int(os.getenv("VERIFY_MAX_STARTS_PER_HOUR", "20"))

ALLOWED_GENDERS = {
    "male": "Male",
    "female": "Female",
    "other": "Other",
    "prefer not to disclose": "Prefer not to disclose",
}

VERIFY_FAIL_MSG = (
    "Verification unsuccessful. Ensure even lighting, use a live camera, and follow each prompt carefully."
)


def _require_supabase_url() -> str:
    if not SUPABASE_URL or not PARSED_SUPABASE_URL.hostname:
        raise HTTPException(
            status_code=503,
            detail="Authentication service is not configured on the server (missing SUPABASE_URL).",
        )
    return SUPABASE_URL


def _require_database_url() -> str:
    if not DATABASE_URL:
        raise HTTPException(
            status_code=503,
            detail="Database service is not configured on the server.",
        )
    return DATABASE_URL


def fail_verification(
    reason: str,
    status_code: int = 422,
    user_message: Optional[str] = None,
) -> None:
    print(f"[verify-selfie] REJECTED -> {reason}")
    if status_code == 503:
        raise HTTPException(
            status_code=503,
            detail=user_message
            or "Identity verification service is temporarily unavailable. Please try again shortly.",
        )
    if status_code == 413:
        raise HTTPException(
            status_code=413,
            detail=user_message or "Each selfie image must be 2 MB or smaller.",
        )
    raise HTTPException(status_code=422, detail=user_message or VERIFY_FAIL_MSG)


def _fully_unquote(value: str) -> str:
    prev = value or ""
    for _ in range(3):
        curr = unquote(prev)
        if curr == prev:
            break
        prev = curr
    return prev


def _has_unsafe_path_segments(path: str) -> bool:
    decoded = _fully_unquote(path)
    if "\\" in decoded or "\x00" in decoded or "\r" in decoded or "\n" in decoded:
        return True
    segments = [seg for seg in decoded.split("/") if seg]
    return any(seg in (".", "..") for seg in segments)


def is_own_supabase_storage_url(url: str) -> bool:
    if not url or not PARSED_SUPABASE_URL.hostname:
        return False
    try:
        parsed = urlparse(url.strip())
    except Exception:
        return False

    if parsed.scheme != PARSED_SUPABASE_URL.scheme:
        return False
    if parsed.username is not None or parsed.password is not None:
        return False
    if (parsed.hostname or "").lower() != PARSED_SUPABASE_URL.hostname.lower():
        return False
    if parsed.port != PARSED_SUPABASE_URL.port:
        return False

    decoded_path = _fully_unquote(parsed.path or "")
    if not decoded_path.startswith("/storage/v1/object/"):
        return False
    if _has_unsafe_path_segments(decoded_path):
        return False
    return True


def validate_user_owned_storage_ref(
    ref: str,
    user_id: str,
    allowed_buckets: Tuple[str, ...],
) -> Tuple[str, str]:
    cleaned = (ref or "").strip()
    if not cleaned:
        raise HTTPException(status_code=400, detail="Storage reference is required.")

    expected_prefix = f"{user_id}/"

    if cleaned.startswith("private://"):
        if GALLERY_BUCKET not in allowed_buckets:
            raise HTTPException(status_code=400, detail="Invalid storage bucket for this field.")
        object_path = cleaned[len("private://") :].lstrip("/")
        decoded_obj = _fully_unquote(object_path)
        if (
            _has_unsafe_path_segments(object_path)
            or not decoded_obj.startswith(expected_prefix)
            or len(decoded_obj) <= len(expected_prefix)
        ):
            raise HTTPException(status_code=400, detail="Invalid or unauthorized photo path.")
        return GALLERY_BUCKET, object_path

    if not is_own_supabase_storage_url(cleaned):
        raise HTTPException(
            status_code=400,
            detail="Only photos hosted in Pheals storage are allowed.",
        )

    parsed = urlparse(cleaned)
    decoded_path = _fully_unquote(parsed.path or "")
    remainder = decoded_path[len("/storage/v1/object/") :]
    parts = remainder.split("/", 2)
    if len(parts) != 3:
        raise HTTPException(status_code=400, detail="Malformed storage photo URL.")

    access_mode, bucket, object_path = parts
    if access_mode not in ("public", "authenticated", "sign"):
        raise HTTPException(status_code=400, detail="Unsupported storage URL format.")
    if bucket not in allowed_buckets:
        raise HTTPException(status_code=400, detail="Invalid storage bucket.")
    if (
        _has_unsafe_path_segments(object_path)
        or not object_path.startswith(expected_prefix)
        or len(object_path) <= len(expected_prefix)
    ):
        raise HTTPException(status_code=400, detail="Invalid or unauthorized photo path.")

    return bucket, object_path


def _read_upload_bytes(upload: UploadFile, label: str) -> bytes:
    try:
        raw = upload.file.read(MAX_IMAGE_BYTES + 1)
    finally:
        try:
            upload.file.close()
        except Exception:
            pass
    if not raw:
        fail_verification(f"Image '{label}' was empty")
    if len(raw) > MAX_IMAGE_BYTES:
        fail_verification(f"Image '{label}' exceeded 2 MB", status_code=413)
    return raw


def _download_storage_object(bucket: str, obj_path: str) -> Optional[bytes]:
    sb_url = _require_supabase_url()
    auth_headers = (
        {"apikey": SUPABASE_KEY, "Authorization": f"Bearer {SUPABASE_KEY}"}
        if SUPABASE_KEY
        else {}
    )
    candidates = [
        f"{sb_url}/storage/v1/object/authenticated/{bucket}/{obj_path}",
        f"{sb_url}/storage/v1/object/public/{bucket}/{obj_path}",
    ]
    for target_url in candidates:
        if not is_own_supabase_storage_url(target_url):
            continue
        try:
            resp = httpx.get(
                target_url,
                headers=auth_headers,
                follow_redirects=False,
                timeout=15.0,
            )
            if resp.status_code == 200 and resp.content:
                return resp.content
        except Exception as exc:
            print(f"[verify-selfie] Error fetching {bucket}/{obj_path}: {exc}")
    return None


def fetch_stored_avatar_and_gallery_photos(
    user_id: str,
) -> Tuple[Optional[bytes], bool, List[Tuple[str, bytes]]]:
    avatar_ref = ""
    avatar_target: Optional[Tuple[str, str]] = None
    gallery_targets: List[Tuple[str, str, str]] = []

    if DATABASE_URL:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
            cur.execute("SELECT avatar_url FROM public.users WHERE user_id = %s;", (user_id,))
            user_row = cur.fetchone()
            avatar_ref = (user_row.get("avatar_url") or "").strip() if user_row else ""
            if avatar_ref:
                try:
                    avatar_target = validate_user_owned_storage_ref(
                        avatar_ref,
                        user_id,
                        (AVATAR_BUCKET, LEGACY_AVATAR_BUCKET, GALLERY_BUCKET),
                    )
                except HTTPException:
                    print(f"[verify-selfie] Ignored invalid avatar_url for user={user_id}")

            cur.execute(
                """
                SELECT photo_id::text AS photo_id, photo_url, storage_path
                FROM public.user_photos
                WHERE user_id = %s
                ORDER BY created_at DESC;
                """,
                (user_id,),
            )
            for row in cur.fetchall():
                pid = row["photo_id"]
                sp = (row.get("storage_path") or "").strip().lstrip("/")
                decoded_sp = _fully_unquote(sp)
                if (
                    sp
                    and not _has_unsafe_path_segments(sp)
                    and decoded_sp.startswith(f"{user_id}/")
                    and len(decoded_sp) > len(f"{user_id}/")
                ):
                    gallery_targets.append((pid, GALLERY_BUCKET, sp))
                    continue

                raw_url = (row.get("photo_url") or "").strip()
                if not raw_url:
                    continue
                try:
                    bucket, obj_path = validate_user_owned_storage_ref(
                        raw_url,
                        user_id,
                        (GALLERY_BUCKET, AVATAR_BUCKET, LEGACY_AVATAR_BUCKET),
                    )
                    gallery_targets.append((pid, bucket, obj_path))
                except HTTPException:
                    print(f"[verify-selfie] Ignored invalid photo_url for user={user_id}")

    has_avatar_ref = bool(avatar_ref)
    avatar_bytes = (
        _download_storage_object(avatar_target[0], avatar_target[1])
        if avatar_target
        else None
    )

    gallery_photos: List[Tuple[str, bytes]] = []
    for pid, bucket, obj_path in gallery_targets:
        data = _download_storage_object(bucket, obj_path)
        if data:
            gallery_photos.append((pid, data))

    return avatar_bytes, has_avatar_ref, gallery_photos


def _delete_avatar_object(avatar_url: Optional[str]) -> None:
    if not avatar_url:
        return
    for bucket in (AVATAR_BUCKET, LEGACY_AVATAR_BUCKET):
        old_path = extract_storage_path_from_public_url(avatar_url, bucket)
        if old_path:
            delete_storage_object(bucket, old_path)
            return


def _check_verification_rate_limits(cur, user_id: str, check_starts: bool = False) -> None:
    cur.execute(
        """
        SELECT
            COUNT(*) FILTER (WHERE status = 'failed')::int AS recent_failures,
            COUNT(*) FILTER (
                WHERE status = 'consumed'
                  AND consumed_at >= NOW() - INTERVAL '10 minutes'
            )::int AS recent_in_flight,
            COUNT(*)::int AS recent_starts
        FROM public.verification_challenges
        WHERE user_id = %s
          AND created_at >= NOW() - INTERVAL '1 hour';
        """,
        (user_id,),
    )
    counts = cur.fetchone() or {}
    recent_failures = int(counts.get("recent_failures") or 0)
    recent_in_flight = int(counts.get("recent_in_flight") or 0)
    recent_starts = int(counts.get("recent_starts") or 0)

    if recent_failures >= MAX_VERIFY_FAILED_PER_HOUR:
        raise HTTPException(
            status_code=429,
            detail="Too many failed verification attempts. Please wait an hour and try again.",
        )
    if recent_failures + recent_in_flight >= MAX_VERIFY_FAILED_PER_HOUR:
        raise HTTPException(
            status_code=429,
            detail="Too many verification attempts are in progress or failed recently. Please wait and try again.",
        )
    if check_starts and recent_starts >= MAX_VERIFY_STARTS_PER_HOUR:
        raise HTTPException(
            status_code=429,
            detail="Too many verification sessions started recently. Please wait a bit and try again.",
        )


class CurrentUser(BaseModel):
    id: str
    user_id: str = ""
    email: str = ""
    full_name: str = ""
    role: str = "attendee"
    avatar_url: Optional[str] = None
    bio: Optional[str] = None
    gender: Optional[str] = None
    ethnicity: List[str] = []
    show_gender: bool = True
    show_ethnicity: bool = True
    privacy_mode: bool = False
    is_verified: bool = False
    is_liveness_verified: bool = False
    organization_name: Optional[str] = None
    verified_venue_badge: bool = False
    interests: List[str] = []

    def __getitem__(self, key: str):
        return getattr(self, key)

    def get(self, key: str, default=None):
        return getattr(self, key, default)


class ProfileUpdate(BaseModel):
    full_name: Optional[str] = Field(default=None, min_length=1, max_length=120)
    avatar_url: Optional[str] = Field(default=None, max_length=500)
    bio: Optional[str] = Field(default=None, max_length=500)
    gender: Optional[str] = Field(default=None, max_length=40)
    ethnicity: Optional[List[str]] = None
    show_gender: Optional[bool] = None
    show_ethnicity: Optional[bool] = None
    privacy_mode: Optional[bool] = None
    interests: Optional[List[str]] = None

    @field_validator("gender")
    @classmethod
    def validate_gender(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            return None
        canonical = ALLOWED_GENDERS.get(cleaned.lower())
        if not canonical:
            raise ValueError("Gender must be Male, Female, Other, or Prefer not to disclose.")
        return canonical

    @field_validator("ethnicity")
    @classmethod
    def validate_ethnicity(cls, v: Optional[List[str]]) -> Optional[List[str]]:
        if v is None:
            return None
        cleaned: List[str] = []
        seen = set()
        for item in v:
            tag = (item or "").strip()
            if not tag:
                continue
            if len(tag) > 60:
                raise ValueError("Each ethnicity tag must be 60 characters or fewer.")
            low = tag.lower()
            if low == "prefer not to disclose":
                return ["Prefer not to disclose"]
            if low not in seen:
                seen.add(low)
                cleaned.append(tag)
        if len(cleaned) > 4:
            raise ValueError("You can select up to 4 ethnicity tags.")
        return cleaned


def get_current_user(authorization: str = Header(None)) -> CurrentUser:
    sb_url = _require_supabase_url()
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing Bearer token")
    token = authorization.split(" ", 1)[1]

    headers = {"Authorization": f"Bearer {token}"}
    if SUPABASE_KEY:
        headers["apikey"] = SUPABASE_KEY

    try:
        resp = httpx.get(f"{sb_url}/auth/v1/user", headers=headers, timeout=10.0)
    except httpx.HTTPError as exc:
        print(f"[auth] Supabase user lookup failed: {exc}")
        raise HTTPException(status_code=503, detail="Authentication service temporarily unavailable.") from exc

    if resp.status_code != 200:
        raise HTTPException(status_code=401, detail="Invalid authentication token")

    sb_user = resp.json()
    meta = sb_user.get("user_metadata") or {}
    user_id = str(sb_user["id"])
    email = sb_user.get("email", "")
    full_name = (
        meta.get("full_name")
        or meta.get("name")
        or (email.split("@")[0] if email else "Member")
    )

    role = "attendee"
    avatar_url = None
    bio = None
    gender = None
    ethnicity: List[str] = []
    show_gender = True
    show_ethnicity = True
    privacy_mode = False
    is_verified = False
    organization_name = None
    verified_venue_badge = False
    interests: List[str] = []

    if DATABASE_URL:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    INSERT INTO public.users (user_id, email, full_name, role)
                    VALUES (%s, %s, %s, 'attendee')
                    ON CONFLICT (user_id) DO NOTHING;
                    """,
                    (user_id, email, full_name),
                )
                cur.execute(
                    """
                    SELECT u.full_name,
                           u.role,
                           u.avatar_url,
                           u.bio,
                           u.gender,
                           COALESCE(u.ethnicity, '{}') AS ethnicity,
                           COALESCE(u.show_gender, TRUE) AS show_gender,
                           COALESCE(u.show_ethnicity, TRUE) AS show_ethnicity,
                           COALESCE(u.privacy_mode, FALSE) AS privacy_mode,
                           (COALESCE(u.is_verified, FALSE) OR COALESCE(u.is_liveness_verified, FALSE)) AS is_verified,
                           h.organization_name,
                           COALESCE(h.verified_venue_badge, FALSE) AS verified_venue_badge
                    FROM public.users u
                    LEFT JOIN public.hosts h ON h.host_id = u.user_id
                    WHERE u.user_id = %s;
                    """,
                    (user_id,),
                )
                row = cur.fetchone()
                if row:
                    full_name = row["full_name"] or full_name
                    role = row["role"] or "attendee"
                    avatar_url = row["avatar_url"]
                    bio = row["bio"]
                    gender = row["gender"]
                    ethnicity = list(row["ethnicity"] or [])
                    show_gender = bool(row["show_gender"])
                    show_ethnicity = bool(row["show_ethnicity"])
                    privacy_mode = bool(row["privacy_mode"])
                    is_verified = bool(row["is_verified"])
                    organization_name = row["organization_name"]
                    verified_venue_badge = bool(row["verified_venue_badge"])

                cur.execute(
                    "SELECT interest_tag FROM public.user_interests WHERE user_id = %s;",
                    (user_id,),
                )
                interests = [r["interest_tag"] for r in cur.fetchall()]
            conn.commit()

    return CurrentUser(
        id=user_id,
        user_id=user_id,
        email=email,
        full_name=full_name,
        role=role,
        avatar_url=avatar_url,
        bio=bio,
        gender=gender,
        ethnicity=ethnicity,
        show_gender=show_gender,
        show_ethnicity=show_ethnicity,
        privacy_mode=privacy_mode,
        is_verified=is_verified,
        is_liveness_verified=is_verified,
        organization_name=organization_name,
        verified_venue_badge=verified_venue_badge,
        interests=interests,
    )


def require_host(user: CurrentUser = Depends(get_current_user)) -> CurrentUser:
    if user.role not in ("host", "admin"):
        raise HTTPException(
            status_code=403,
            detail="This portal is restricted to verified Pheals Hosts.",
        )
    return user


@router.get("/me")
def get_me(user: CurrentUser = Depends(get_current_user)):
    return user.model_dump()


@router.get("/host/me")
def get_host_me(host: CurrentUser = Depends(require_host)):
    return host.model_dump()


@router.patch("/profile")
def update_profile(payload: ProfileUpdate, user: CurrentUser = Depends(get_current_user)):
    fields = payload.model_fields_set
    updates = []
    params = []
    avatar_being_updated = "avatar_url" in fields
    next_avatar_url = (payload.avatar_url or "").strip() or None if avatar_being_updated else None

    if avatar_being_updated and next_avatar_url is not None:
        validate_user_owned_storage_ref(next_avatar_url, user.user_id, (AVATAR_BUCKET,))

    if "full_name" in fields and payload.full_name is not None:
        updates.append("full_name = %s")
        params.append(payload.full_name.strip())
    if avatar_being_updated:
        updates.append("avatar_url = %s")
        params.append(next_avatar_url)
    if "bio" in fields:
        updates.append("bio = %s")
        params.append(payload.bio.strip() if payload.bio and payload.bio.strip() else None)
    if "gender" in fields:
        updates.append("gender = %s")
        params.append(payload.gender)
    if "ethnicity" in fields:
        updates.append("ethnicity = %s")
        params.append(payload.ethnicity or [])
    if "show_gender" in fields and payload.show_gender is not None:
        updates.append("show_gender = %s")
        params.append(bool(payload.show_gender))
    if "show_ethnicity" in fields and payload.show_ethnicity is not None:
        updates.append("show_ethnicity = %s")
        params.append(bool(payload.show_ethnicity))
    if "privacy_mode" in fields and payload.privacy_mode is not None:
        updates.append("privacy_mode = %s")
        params.append(bool(payload.privacy_mode))

    old_avatar_url = None
    avatar_changed = False
    revoked = False

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            if avatar_being_updated:
                cur.execute(
                    """
                    SELECT avatar_url,
                           (COALESCE(is_verified, FALSE) OR COALESCE(is_liveness_verified, FALSE)) AS was_verified
                    FROM public.users
                    WHERE user_id = %s;
                    """,
                    (user.user_id,),
                )
                row = cur.fetchone()
                old_avatar_url = row["avatar_url"] if row else None
                was_verified = bool(row["was_verified"]) if row else False
                avatar_changed = old_avatar_url != next_avatar_url
                if avatar_changed:
                    updates.extend(
                        [
                            "is_verified = FALSE",
                            "is_liveness_verified = FALSE",
                            "verified_at = NULL",
                        ]
                    )
                    revoked = was_verified

            if updates:
                params.append(user.user_id)
                cur.execute(
                    f"UPDATE public.users SET {', '.join(updates)} WHERE user_id = %s;",
                    params,
                )

            if avatar_changed:
                cur.execute(
                    "UPDATE public.user_photos SET is_verified_photo = FALSE WHERE user_id = %s;",
                    (user.user_id,),
                )

            if payload.interests is not None:
                cur.execute(
                    "DELETE FROM public.user_interests WHERE user_id = %s;",
                    (user.user_id,),
                )
                for tag in payload.interests:
                    clean_tag = (tag or "").strip()
                    if clean_tag:
                        cur.execute(
                            """
                            INSERT INTO public.user_interests (user_id, interest_tag)
                            VALUES (%s, %s)
                            ON CONFLICT DO NOTHING;
                            """,
                            (user.user_id, clean_tag),
                        )
        conn.commit()

    if avatar_changed and old_avatar_url:
        _delete_avatar_object(old_avatar_url)

    return {"status": "updated", "revoked": revoked}


@router.get("/users/{target_user_id}")
def get_member_profile(
    target_user_id: UUID,
    viewer: CurrentUser = Depends(get_current_user),
):
    viewer_uuid = UUID(str(viewer.user_id))
    is_self = viewer_uuid == target_user_id
    user_a, user_b = (
        (viewer_uuid, target_user_id)
        if str(viewer_uuid) < str(target_user_id)
        else (target_user_id, viewer_uuid)
    )

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT user_id::text,
                   COALESCE(full_name, 'Red Deer Member') AS full_name,
                   avatar_url,
                   bio,
                   gender,
                   COALESCE(ethnicity, '{}') AS ethnicity,
                   COALESCE(show_gender, TRUE) AS show_gender,
                   COALESCE(show_ethnicity, TRUE) AS show_ethnicity,
                   COALESCE(privacy_mode, FALSE) AS privacy_mode,
                   (COALESCE(is_verified, FALSE) OR COALESCE(is_liveness_verified, FALSE)) AS is_verified
            FROM public.users
            WHERE user_id = %s;
            """,
            (target_user_id,),
        )
        target = cur.fetchone()
        if not target:
            raise HTTPException(status_code=404, detail="Member not found.")

        dm_row = None
        if not is_self:
            cur.execute(
                """
                SELECT thread_id::text,
                       user_a::text,
                       user_b::text,
                       blocked_by::text,
                       COALESCE(profile_shared_by_a, FALSE) AS profile_shared_by_a,
                       COALESCE(profile_shared_by_b, FALSE) AS profile_shared_by_b
                FROM public.direct_threads
                WHERE user_a = %s AND user_b = %s;
                """,
                (user_a, user_b),
            )
            dm_row = cur.fetchone()

            if dm_row and dm_row["blocked_by"] is not None:
                raise HTTPException(status_code=403, detail="This profile is unavailable.")

            if not dm_row:
                cur.execute(
                    """
                    SELECT 1
                    FROM public.events e
                    WHERE (
                        e.host_id = %s
                        OR EXISTS (
                            SELECT 1 FROM public.tickets t1
                            WHERE t1.event_id = e.event_id
                              AND t1.user_id = %s
                              AND t1.status IN ('issued', 'checked_in')
                        )
                    )
                    AND (
                        e.host_id = %s
                        OR EXISTS (
                            SELECT 1 FROM public.tickets t2
                            WHERE t2.event_id = e.event_id
                              AND t2.user_id = %s
                              AND t2.status IN ('issued', 'checked_in')
                        )
                    )
                    LIMIT 1;
                    """,
                    (viewer_uuid, viewer_uuid, target_user_id, target_user_id),
                )
                if not cur.fetchone():
                    raise HTTPException(
                        status_code=403,
                        detail="You can only view profiles of members who share an event or direct chat with you.",
                    )

        target_shared_with_viewer = False
        viewer_shared_with_target = False
        if dm_row:
            target_is_a = dm_row["user_a"] == str(target_user_id)
            target_shared_with_viewer = bool(
                dm_row["profile_shared_by_a"] if target_is_a else dm_row["profile_shared_by_b"]
            )
            viewer_shared_with_target = bool(
                dm_row["profile_shared_by_b"] if target_is_a else dm_row["profile_shared_by_a"]
            )

        privacy_mode = bool(target["privacy_mode"])
        is_unlocked = is_self or (not privacy_mode) or target_shared_with_viewer

        interests: List[str] = []
        photos: List[dict] = []
        if is_unlocked:
            cur.execute(
                "SELECT interest_tag FROM public.user_interests WHERE user_id = %s;",
                (target_user_id,),
            )
            interests = [r["interest_tag"] for r in cur.fetchall()]

            cur.execute(
                """
                SELECT photo_id::text, photo_url, storage_path, is_verified_photo, created_at
                FROM public.user_photos
                WHERE user_id = %s
                ORDER BY created_at DESC;
                """,
                (target_user_id,),
            )
            photos = hydrate_photo_rows(cur.fetchall(), owner_user_id=str(target_user_id))

    visible_gender = (
        target["gender"] if (is_unlocked and (is_self or target["show_gender"])) else None
    )
    visible_ethnicity = (
        list(target["ethnicity"] or [])
        if (is_unlocked and (is_self or target["show_ethnicity"]))
        else []
    )

    return {
        "user_id": target["user_id"],
        "full_name": target["full_name"],
        "avatar_url": target["avatar_url"],
        "is_verified": bool(target["is_verified"]),
        "privacy_mode": privacy_mode,
        "profile_locked": not is_unlocked,
        "dm_thread_id": dm_row["thread_id"] if dm_row else None,
        "target_shared_profile": target_shared_with_viewer,
        "viewer_shared_profile": viewer_shared_with_target,
        "bio": target["bio"] if is_unlocked else None,
        "gender": visible_gender,
        "ethnicity": visible_ethnicity,
        "interests": interests,
        "photos": photos,
    }


@router.post("/verify-selfie/start")
def start_selfie_verification(user: CurrentUser = Depends(get_current_user)):
    db_url = _require_database_url()

    if user.is_verified:
        return {
            "already_verified": True,
            "challenge_id": None,
            "steps": [],
            "prompts": [],
            "expires_at": None,
        }

    if not (user.avatar_url or "").strip():
        raise HTTPException(
            status_code=422,
            detail="Add a profile avatar photo first to continue.",
        )

    steps = generate_challenge_steps()
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=CHALLENGE_TTL_SECONDS)

    with psycopg.connect(db_url, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            # Serialize concurrent verification start requests for the same user
            cur.execute(
                """
                SELECT
                    (COALESCE(is_verified, FALSE) OR COALESCE(is_liveness_verified, FALSE)) AS is_verified,
                    avatar_url
                FROM public.users
                WHERE user_id = %s
                FOR UPDATE;
                """,
                (user.user_id,),
            )
            locked_user = cur.fetchone()
            if not locked_user:
                raise HTTPException(status_code=404, detail="User account not found.")
            if locked_user["is_verified"]:
                return {
                    "already_verified": True,
                    "challenge_id": None,
                    "steps": [],
                    "prompts": [],
                    "expires_at": None,
                }
            if not (locked_user.get("avatar_url") or "").strip():
                raise HTTPException(
                    status_code=422,
                    detail="Add a profile avatar photo first to continue.",
                )

            _check_verification_rate_limits(cur, user.user_id, check_starts=True)

            cur.execute(
                """
                UPDATE public.verification_challenges
                SET status = 'expired'
                WHERE user_id = %s
                  AND status = 'pending';
                """,
                (user.user_id,),
            )
            cur.execute(
                """
                INSERT INTO public.verification_challenges (user_id, steps, status, expires_at)
                VALUES (%s, %s::jsonb, 'pending', %s)
                RETURNING challenge_id::text AS challenge_id, expires_at;
                """,
                (user.user_id, json.dumps(steps), expires_at),
            )
            row = cur.fetchone()
        conn.commit()

    return {
        "already_verified": False,
        "challenge_id": row["challenge_id"],
        "steps": steps,
        "prompts": format_challenge_prompts(steps),
        "expires_at": row["expires_at"].isoformat(),
        "ttl_seconds": CHALLENGE_TTL_SECONDS,
    }


@router.post("/verify-selfie")
def verify_selfie(
    challenge_id: UUID = Form(...),
    step_0: UploadFile = File(...),
    step_1: UploadFile = File(...),
    step_2: UploadFile = File(...),
    user: CurrentUser = Depends(get_current_user),
):
    _require_supabase_url()
    db_url = _require_database_url()

    if user.is_verified:
        return {
            "verified": True,
            "already_verified": True,
            "message": "Identity already verified.",
        }

    # Ensure ONNX models are loaded BEFORE consuming the single-use challenge
    try:
        ensure_liveness_ready()
    except LivenessCheckError as exc:
        fail_verification(exc.reason, status_code=exc.status_code, user_message=exc.user_message)

    frame_0 = _read_upload_bytes(step_0, "step_0")
    frame_1 = _read_upload_bytes(step_1, "step_1")
    frame_2 = _read_upload_bytes(step_2, "step_2")

    avatar_bytes, has_avatar_ref, gallery_photos = fetch_stored_avatar_and_gallery_photos(
        user.user_id
    )
    if not has_avatar_ref:
        raise HTTPException(
            status_code=422,
            detail="Add a profile avatar photo first to continue.",
        )
    if not avatar_bytes:
        raise HTTPException(
            status_code=422,
            detail="Could not load your saved profile avatar. Try re-uploading your profile picture.",
        )

    # Serialize per-user verification claims, enforce failure + in-flight cap, and claim atomically
    with psycopg.connect(db_url, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    (COALESCE(is_verified, FALSE) OR COALESCE(is_liveness_verified, FALSE)) AS is_verified
                FROM public.users
                WHERE user_id = %s
                FOR UPDATE;
                """,
                (user.user_id,),
            )
            locked_user = cur.fetchone()
            if not locked_user:
                raise HTTPException(status_code=404, detail="User account not found.")
            if locked_user["is_verified"]:
                return {
                    "verified": True,
                    "already_verified": True,
                    "message": "Identity already verified.",
                }

            _check_verification_rate_limits(cur, user.user_id, check_starts=False)

            cur.execute(
                """
                UPDATE public.verification_challenges
                SET status = 'consumed',
                    consumed_at = NOW()
                WHERE challenge_id = %s
                  AND user_id = %s
                  AND status = 'pending'
                  AND expires_at > NOW()
                RETURNING steps;
                """,
                (challenge_id, user.user_id),
            )
            challenge_row = cur.fetchone()
        conn.commit()

    if not challenge_row:
        raise HTTPException(
            status_code=400,
            detail="Verification session expired or already used. Please start a new check.",
        )

    raw_steps = challenge_row["steps"]
    expected_steps = json.loads(raw_steps) if isinstance(raw_steps, str) else list(raw_steps)

    try:
        result = verify_liveness_challenge(
            expected_steps=expected_steps,
            frames_bytes=[frame_0, frame_1, frame_2],
            avatar_bytes=avatar_bytes,
            gallery_photos=gallery_photos,
        )
    except LivenessCheckError as exc:
        with psycopg.connect(db_url) as conn, conn.cursor() as cur:
            if exc.status_code == 503:
                cur.execute(
                    """
                    UPDATE public.verification_challenges
                    SET status = 'pending',
                        consumed_at = NULL
                    WHERE challenge_id = %s
                      AND expires_at > NOW();
                    """,
                    (challenge_id,),
                )
            else:
                cur.execute(
                    "UPDATE public.verification_challenges SET status = 'failed' WHERE challenge_id = %s;",
                    (challenge_id,),
                )
            conn.commit()
        fail_verification(exc.reason, status_code=exc.status_code, user_message=exc.user_message)

    matched_photo_ids = list(result.get("matched_photo_ids") or [])
    print(
        f"[verify-selfie] PASSED user={user.user_id} steps={expected_steps} "
        f"pad_min={result['min_pad_real_prob']} cross_min={result['min_cross_frame_similarity']} "
        f"avatar_sim={result['avatar_similarity']} gallery_matches={len(matched_photo_ids)}"
    )

    with psycopg.connect(db_url) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                UPDATE public.users
                SET is_verified = TRUE,
                    is_liveness_verified = TRUE,
                    verification_photo_url = NULL,
                    verified_at = NOW()
                WHERE user_id = %s;
                """,
                (user.user_id,),
            )
            cur.execute(
                """
                UPDATE public.user_photos
                SET is_verified_photo = FALSE
                WHERE user_id = %s;
                """,
                (user.user_id,),
            )
            if matched_photo_ids:
                cur.execute(
                    """
                    UPDATE public.user_photos
                    SET is_verified_photo = TRUE
                    WHERE user_id = %s AND photo_id = ANY(%s::uuid[]);
                    """,
                    (user.user_id, matched_photo_ids),
                )
        conn.commit()

    return {
        "verified": True,
        "verified_gallery_count": len(matched_photo_ids),
        "message": "Identity verified.",
    }


def _table_has_column(cur, table_name: str, column_name: str) -> bool:
    cur.execute(
        """
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = %s
          AND column_name = %s
        LIMIT 1;
        """,
        (table_name, column_name),
    )
    return cur.fetchone() is not None


def _safe_delete_eq(cur, table_name: str, column_name: str, value) -> None:
    if _table_has_column(cur, table_name, column_name):
        cur.execute(
            sql.SQL("DELETE FROM public.{} WHERE {} = %s;").format(
                sql.Identifier(table_name),
                sql.Identifier(column_name),
            ),
            (value,),
        )


def _safe_delete_any(cur, table_name: str, column_name: str, values: list) -> None:
    if values and _table_has_column(cur, table_name, column_name):
        cur.execute(
            sql.SQL("DELETE FROM public.{} WHERE {} = ANY(%s);").format(
                sql.Identifier(table_name),
                sql.Identifier(column_name),
            ),
            (values,),
        )


@router.delete("/account")
def delete_account(user: CurrentUser = Depends(get_current_user)):
    sb_url = _require_supabase_url()
    service_role_key = (os.getenv("SUPABASE_SERVICE_ROLE_KEY") or "").strip()
    if not service_role_key:
        raise HTTPException(
            status_code=503,
            detail="Account deletion is temporarily unavailable (missing service role configuration).",
        )

    storage_to_delete: List[Tuple[str, str]] = []
    user_uuid = UUID(str(user.user_id))

    if DATABASE_URL:
        with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
            with conn.cursor() as cur:
                if _table_has_column(cur, "events", "host_id"):
                    cur.execute(
                        """
                        SELECT COUNT(*) AS cnt
                        FROM public.events
                        WHERE host_id = %s
                          AND cancelled_at IS NULL
                          AND (ends_at IS NULL OR ends_at > NOW());
                        """,
                        (user_uuid,),
                    )
                    upcoming_count = int(cur.fetchone()["cnt"] or 0)
                    if upcoming_count > 0:
                        raise HTTPException(
                            status_code=409,
                            detail=(
                                "Cannot delete your host account while you have upcoming or active events. "
                                "Wait for them to conclude or cancel and refund attendees first."
                            ),
                        )

                cur.execute(
                    "SELECT avatar_url FROM public.users WHERE user_id = %s;",
                    (user_uuid,),
                )
                u_row = cur.fetchone()
                if u_row and u_row.get("avatar_url"):
                    for bucket in (AVATAR_BUCKET, LEGACY_AVATAR_BUCKET):
                        p = extract_storage_path_from_public_url(u_row["avatar_url"], bucket)
                        if p:
                            storage_to_delete.append((bucket, p))
                            break

                if _table_has_column(cur, "user_photos", "user_id"):
                    cur.execute(
                        "SELECT photo_url, storage_path FROM public.user_photos WHERE user_id = %s;",
                        (user_uuid,),
                    )
                    for row in cur.fetchall():
                        sp = (row.get("storage_path") or "").strip().lstrip("/")
                        if sp:
                            storage_to_delete.append((GALLERY_BUCKET, sp))
                        elif row.get("photo_url"):
                            p_url = str(row["photo_url"]).strip()
                            if p_url.startswith("private://"):
                                storage_to_delete.append(
                                    (GALLERY_BUCKET, p_url[len("private://") :].lstrip("/"))
                                )
                            else:
                                for bucket in (AVATAR_BUCKET, LEGACY_AVATAR_BUCKET):
                                    p = extract_storage_path_from_public_url(p_url, bucket)
                                    if p:
                                        storage_to_delete.append((bucket, p))
                                        break

                if _table_has_column(cur, "event_memories", "user_id"):
                    cur.execute(
                        "SELECT photo_url FROM public.event_memories WHERE user_id = %s;",
                        (user_uuid,),
                    )
                    for row in cur.fetchall():
                        raw_mem = (row.get("photo_url") or "").strip()
                        if not raw_mem:
                            continue
                        if raw_mem.startswith("private://"):
                            storage_to_delete.append(
                                (GALLERY_BUCKET, raw_mem[len("private://") :].lstrip("/"))
                            )
                        else:
                            for bucket in (AVATAR_BUCKET, LEGACY_AVATAR_BUCKET):
                                p = extract_storage_path_from_public_url(raw_mem, bucket)
                                if p:
                                    storage_to_delete.append((bucket, p))
                                    break

                if _table_has_column(cur, "hosts", "host_id") and _table_has_column(
                    cur, "hosts", "avatar_url"
                ):
                    cur.execute(
                        "SELECT avatar_url FROM public.hosts WHERE host_id = %s;",
                        (user_uuid,),
                    )
                    h_row = cur.fetchone()
                    if h_row and h_row.get("avatar_url"):
                        p = extract_storage_path_from_public_url(
                            h_row["avatar_url"], "host-avatars"
                        )
                        if p:
                            storage_to_delete.append(("host-avatars", p))

                if _table_has_column(cur, "direct_threads", "thread_id"):
                    cur.execute(
                        """
                        SELECT thread_id
                        FROM public.direct_threads
                        WHERE user_a = %s OR user_b = %s;
                        """,
                        (user_uuid, user_uuid),
                    )
                    thread_ids = [r["thread_id"] for r in cur.fetchall()]
                    if thread_ids:
                        if _table_has_column(
                            cur, "direct_message_reactions", "message_id"
                        ) and _table_has_column(cur, "direct_messages", "thread_id"):
                            cur.execute(
                                """
                                DELETE FROM public.direct_message_reactions
                                WHERE message_id IN (
                                    SELECT message_id FROM public.direct_messages
                                    WHERE thread_id = ANY(%s)
                                );
                                """,
                                (thread_ids,),
                            )
                        _safe_delete_any(cur, "direct_messages", "thread_id", thread_ids)

                if _table_has_column(
                    cur, "chat_message_reactions", "message_id"
                ) and _table_has_column(cur, "chat_messages", "sender_id"):
                    cur.execute(
                        """
                        DELETE FROM public.chat_message_reactions
                        WHERE message_id IN (
                            SELECT message_id FROM public.chat_messages
                            WHERE sender_id = %s
                        );
                        """,
                        (user_uuid,),
                    )

                for table, col in [
                    ("notifications", "user_id"),
                    ("chat_mutes", "user_id"),
                    ("host_follows", "follower_id"),
                    ("host_follows", "host_id"),
                    ("verification_challenges", "user_id"),
                    ("direct_message_reactions", "user_id"),
                    ("direct_messages", "sender_id"),
                    ("direct_threads", "user_a"),
                    ("direct_threads", "user_b"),
                    ("message_reactions", "user_id"),
                    ("chat_message_reactions", "user_id"),
                    ("chat_moderation", "user_id"),
                    ("chat_moderations", "user_id"),
                    ("chat_moderations", "target_user_id"),
                    ("chat_moderations", "moderator_id"),
                    ("chat_messages", "sender_id"),
                    ("chat_messages", "user_id"),
                    ("messages", "sender_id"),
                    ("messages", "user_id"),
                    ("event_memories", "user_id"),
                    ("safety_shares", "user_id"),
                    ("trusted_contacts", "user_id"),
                    ("event_buddy_matches", "user_id"),
                    ("event_buddy_matches", "matched_buddy_id"),
                    ("host_reviews", "reviewer_id"),
                    ("host_reviews", "user_id"),
                    ("host_reviews", "host_id"),
                    ("reviews", "reviewer_id"),
                    ("reviews", "user_id"),
                    ("reviews", "host_id"),
                    ("tickets", "user_id"),
                    ("user_answers", "user_id"),
                    ("user_interests", "user_id"),
                    ("user_photos", "user_id"),
                ]:
                    _safe_delete_eq(cur, table, col, user_uuid)

                # Detach past hosted events instead of deleting them so attendees keep their tickets and memories
                if _table_has_column(cur, "events", "host_id"):
                    cur.execute(
                        "UPDATE public.events SET host_id = NULL WHERE host_id = %s;",
                        (user_uuid,),
                    )

                _safe_delete_eq(cur, "hosts", "host_id", user_uuid)
                cur.execute("DELETE FROM public.users WHERE user_id = %s;", (user_uuid,))
            conn.commit()

    for bucket, obj_path in set(storage_to_delete):
        try:
            delete_storage_object(bucket, obj_path)
        except Exception as exc:
            print(f"[delete-account] Storage cleanup warning ({bucket}/{obj_path}: {exc})")

    try:
        auth_resp = httpx.delete(
            f"{sb_url}/auth/v1/admin/users/{user.user_id}",
            headers={
                "apikey": service_role_key,
                "Authorization": f"Bearer {service_role_key}",
            },
            timeout=15.0,
        )
    except httpx.HTTPError as exc:
        print(f"[delete-account] CRITICAL: Auth admin delete request failed for {user.user_id}: {exc}")
        raise HTTPException(
            status_code=502,
            detail="Profile data was deleted, but authentication account removal failed. Please retry or contact support.",
        ) from exc

    if auth_resp.status_code not in (200, 204, 404):
        print(
            f"[delete-account] CRITICAL: Auth admin delete returned {auth_resp.status_code} "
            f"for {user.user_id}: {auth_resp.text[:300]}"
        )
        raise HTTPException(
            status_code=502,
            detail="Profile data was deleted, but authentication account removal failed. Please retry or contact support.",
        )

    return {"status": "deleted"}