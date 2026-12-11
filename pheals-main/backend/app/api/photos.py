import os
import uuid
from pathlib import Path
from typing import Optional

import psycopg
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from psycopg.rows import dict_row
from pydantic import BaseModel

from app.api.auth import CurrentUser, get_current_user, validate_user_owned_storage_ref
from app.storage_utils import (
    AVATAR_BUCKET,
    GALLERY_BUCKET,
    compress_image_bytes,
    delete_storage_object,
    extract_storage_path_from_public_url,
    get_public_url,
    hydrate_photo_rows,
    upload_storage_object,
)

BASE_DIR = Path(__file__).resolve().parents[3]
for env_candidate in [
    BASE_DIR / ".env",
    BASE_DIR / "backend" / ".env",
    BASE_DIR / "frontend" / ".env",
]:
    if env_candidate.exists():
        load_dotenv(dotenv_path=env_candidate, override=False)

DATABASE_URL = os.getenv("SUPABASE_DB_URL") or os.getenv("DATABASE_URL") or ""
LEGACY_AVATAR_BUCKET = "avatars"
MAX_UPLOAD_BYTES = 10 * 1024 * 1024

router = APIRouter(prefix="/photos", tags=["User Photos"])


class PhotoCreatePayload(BaseModel):
    photo_url: str


class AvatarUpdatePayload(BaseModel):
    avatar_url: Optional[str] = None


def _read_image_upload(file: UploadFile) -> bytes:
    try:
        raw_bytes = file.file.read(MAX_UPLOAD_BYTES + 1)
    finally:
        try:
            file.file.close()
        except Exception:
            pass
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Image file is empty.")
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=400, detail="Image exceeds 10 MB limit.")
    return raw_bytes


def _delete_public_avatar_if_present(
    avatar_url: Optional[str], exclude_bucket: Optional[str] = None, exclude_path: Optional[str] = None
) -> None:
    if not avatar_url:
        return
    for bucket in (AVATAR_BUCKET, LEGACY_AVATAR_BUCKET):
        old_path = extract_storage_path_from_public_url(avatar_url, bucket)
        if old_path:
            if bucket == exclude_bucket and old_path == exclude_path:
                return
            delete_storage_object(bucket, old_path)
            return


def _delete_gallery_object(
    user_id: str,
    storage_path: Optional[str],
    photo_url: Optional[str],
    exclude_storage_path: Optional[str] = None,
) -> None:
    expected_prefix = f"{user_id}/"
    cleaned_sp = (storage_path or "").strip().lstrip("/")
    if cleaned_sp:
        if cleaned_sp.startswith(expected_prefix) and cleaned_sp != exclude_storage_path:
            delete_storage_object(GALLERY_BUCKET, cleaned_sp)
        return

    raw_url = (photo_url or "").strip()
    if not raw_url:
        return
    if raw_url.startswith("private://"):
        path = raw_url[len("private://") :].lstrip("/")
        if path.startswith(expected_prefix) and path != exclude_storage_path:
            delete_storage_object(GALLERY_BUCKET, path)
        return
    for bucket in (AVATAR_BUCKET, LEGACY_AVATAR_BUCKET):
        old_path = extract_storage_path_from_public_url(raw_url, bucket)
        if old_path and old_path.startswith(expected_prefix):
            delete_storage_object(bucket, old_path)
            return


@router.get("")
def list_photos(user: CurrentUser = Depends(get_current_user)):
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT photo_id::text, photo_url, storage_path, is_verified_photo, created_at
            FROM public.user_photos
            WHERE user_id = %s
            ORDER BY created_at DESC;
            """,
            (user.user_id,),
        )
        raw_photos = cur.fetchall()

        if len(raw_photos) >= 3:
            cur.execute(
                """
                UPDATE public.users
                SET matching_unlocked = TRUE
                WHERE user_id = %s AND COALESCE(matching_unlocked, FALSE) = FALSE;
                """,
                (user.user_id,),
            )

        cur.execute(
            """
            SELECT avatar_url,
                   (COALESCE(is_verified, FALSE) OR COALESCE(is_liveness_verified, FALSE)) AS is_verified
            FROM public.users
            WHERE user_id = %s;
            """,
            (user.user_id,),
        )
        user_row = cur.fetchone()
        has_avatar = bool(user_row and user_row.get("avatar_url"))
        is_verified = bool(user_row["is_verified"]) if user_row else False

        revoked = False
        if not has_avatar and is_verified:
            cur.execute(
                """
                UPDATE public.users
                SET is_verified = FALSE,
                    is_liveness_verified = FALSE,
                    verified_at = NULL
                WHERE user_id = %s;
                """,
                (user.user_id,),
            )
            cur.execute(
                "UPDATE public.user_photos SET is_verified_photo = FALSE WHERE user_id = %s;",
                (user.user_id,),
            )
            is_verified = False
            revoked = True

        conn.commit()

    return {
        "photos": hydrate_photo_rows(raw_photos, owner_user_id=str(user.user_id)),
        "is_verified": is_verified,
        "revoked": revoked,
    }


@router.put("/avatar/upload")
def upload_avatar(
    file: UploadFile = File(...),
    user: CurrentUser = Depends(get_current_user),
):
    raw_bytes = _read_image_upload(file)
    compressed, mime_type, ext = compress_image_bytes(
        raw_bytes, max_width=512, max_height=512, quality=82
    )
    object_path = f"{user.user_id}/avatar-{uuid.uuid4().hex}.{ext}"
    upload_storage_object(AVATAR_BUCKET, object_path, compressed, mime_type)
    new_avatar_url = get_public_url(AVATAR_BUCKET, object_path)

    old_avatar_url = None
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT avatar_url,
                   (COALESCE(is_verified, FALSE) OR COALESCE(is_liveness_verified, FALSE)) AS was_verified
            FROM public.users
            WHERE user_id = %s;
            """,
            (user.user_id,),
        )
        current_row = cur.fetchone()
        was_verified = bool(current_row["was_verified"]) if current_row else False
        old_avatar_url = current_row["avatar_url"] if current_row else None

        cur.execute(
            """
            UPDATE public.users
            SET avatar_url = %s,
                is_verified = FALSE,
                is_liveness_verified = FALSE,
                verified_at = NULL
            WHERE user_id = %s;
            """,
            (new_avatar_url, user.user_id),
        )
        cur.execute(
            "UPDATE public.user_photos SET is_verified_photo = FALSE WHERE user_id = %s;",
            (user.user_id,),
        )
        conn.commit()

    _delete_public_avatar_if_present(
        old_avatar_url, exclude_bucket=AVATAR_BUCKET, exclude_path=object_path
    )

    return {
        "avatar_url": new_avatar_url,
        "size_kb": max(1, round(len(compressed) / 1024)),
        "is_verified": False,
        "revoked": was_verified,
    }


@router.put("/avatar")
def update_avatar(payload: AvatarUpdatePayload, user: CurrentUser = Depends(get_current_user)):
    avatar_url = (payload.avatar_url or "").strip() or None
    if avatar_url is not None:
        validate_user_owned_storage_ref(avatar_url, user.user_id, (AVATAR_BUCKET,))

    old_avatar_url = None
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT avatar_url,
                   (COALESCE(is_verified, FALSE) OR COALESCE(is_liveness_verified, FALSE)) AS was_verified
            FROM public.users
            WHERE user_id = %s;
            """,
            (user.user_id,),
        )
        current_row = cur.fetchone()
        was_verified = bool(current_row["was_verified"]) if current_row else False
        old_avatar_url = current_row["avatar_url"] if current_row else None
        avatar_changed = old_avatar_url != avatar_url

        revoked = False
        if avatar_url is None or avatar_changed:
            cur.execute(
                """
                UPDATE public.users
                SET avatar_url = %s,
                    is_verified = FALSE,
                    is_liveness_verified = FALSE,
                    verified_at = NULL
                WHERE user_id = %s;
                """,
                (avatar_url, user.user_id),
            )
            cur.execute(
                "UPDATE public.user_photos SET is_verified_photo = FALSE WHERE user_id = %s;",
                (user.user_id,),
            )
            revoked = was_verified
        else:
            cur.execute(
                "UPDATE public.users SET avatar_url = %s WHERE user_id = %s;",
                (avatar_url, user.user_id),
            )

        cur.execute(
            """
            SELECT (COALESCE(is_verified, FALSE) OR COALESCE(is_liveness_verified, FALSE)) AS is_verified
            FROM public.users
            WHERE user_id = %s;
            """,
            (user.user_id,),
        )
        user_row = cur.fetchone()
        is_verified = bool(user_row["is_verified"]) if user_row else False
        conn.commit()

    if avatar_changed:
        _delete_public_avatar_if_present(old_avatar_url)

    return {
        "avatar_url": avatar_url,
        "is_verified": is_verified,
        "revoked": revoked,
    }


@router.delete("/avatar")
def delete_avatar(user: CurrentUser = Depends(get_current_user)):
    old_avatar_url = None
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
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

        cur.execute(
            """
            UPDATE public.users
            SET avatar_url = NULL,
                is_verified = FALSE,
                is_liveness_verified = FALSE,
                verified_at = NULL
            WHERE user_id = %s;
            """,
            (user.user_id,),
        )
        cur.execute(
            "UPDATE public.user_photos SET is_verified_photo = FALSE WHERE user_id = %s;",
            (user.user_id,),
        )
        conn.commit()

    _delete_public_avatar_if_present(old_avatar_url)

    return {
        "avatar_url": None,
        "is_verified": False,
        "revoked": was_verified,
    }


@router.post("/upload")
def upload_gallery_photo(
    file: UploadFile = File(...),
    user: CurrentUser = Depends(get_current_user),
):
    raw_bytes = _read_image_upload(file)
    compressed, mime_type, ext = compress_image_bytes(
        raw_bytes, max_width=1080, max_height=1350, quality=78
    )

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT COUNT(*) AS cnt FROM public.user_photos WHERE user_id = %s;",
            (user.user_id,),
        )
        current_count = int(cur.fetchone()["cnt"] or 0)
        if current_count >= 6:
            raise HTTPException(status_code=400, detail="Maximum of 6 photos allowed.")

        object_path = f"{user.user_id}/{uuid.uuid4().hex}.{ext}"
        upload_storage_object(GALLERY_BUCKET, object_path, compressed, mime_type)

        cur.execute(
            """
            INSERT INTO public.user_photos (user_id, photo_url, storage_path)
            VALUES (%s, %s, %s)
            RETURNING photo_id::text, photo_url, storage_path, is_verified_photo, created_at;
            """,
            (user.user_id, f"private://{object_path}", object_path),
        )
        saved = cur.fetchone()

        if current_count + 1 >= 3:
            cur.execute(
                "UPDATE public.users SET matching_unlocked = TRUE WHERE user_id = %s;",
                (user.user_id,),
            )

        conn.commit()

    hydrated = hydrate_photo_rows([saved], owner_user_id=str(user.user_id))[0]
    return {
        "photo": hydrated,
        "size_kb": max(1, round(len(compressed) / 1024)),
    }


@router.post("")
def add_photo(payload: PhotoCreatePayload, user: CurrentUser = Depends(get_current_user)):
    photo_url = (payload.photo_url or "").strip()
    bucket, object_path = validate_user_owned_storage_ref(
        photo_url, user.user_id, (GALLERY_BUCKET, AVATAR_BUCKET)
    )
    storage_path = object_path if bucket == GALLERY_BUCKET else None
    stored_url = f"private://{object_path}" if bucket == GALLERY_BUCKET else photo_url

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT COUNT(*) AS cnt FROM public.user_photos WHERE user_id = %s;",
            (user.user_id,),
        )
        current_count = int(cur.fetchone()["cnt"] or 0)
        if current_count >= 6:
            raise HTTPException(status_code=400, detail="Maximum of 6 photos allowed.")

        cur.execute(
            """
            INSERT INTO public.user_photos (user_id, photo_url, storage_path)
            VALUES (%s, %s, %s)
            RETURNING photo_id::text, photo_url, storage_path, is_verified_photo, created_at;
            """,
            (user.user_id, stored_url, storage_path),
        )
        photo = cur.fetchone()

        if current_count + 1 >= 3:
            cur.execute(
                """
                UPDATE public.users
                SET matching_unlocked = TRUE
                WHERE user_id = %s;
                """,
                (user.user_id,),
            )

        conn.commit()

    return {"photo": hydrate_photo_rows([photo], owner_user_id=str(user.user_id))[0]}


@router.put("/{photo_id}/upload")
def replace_gallery_photo_upload(
    photo_id: str,
    file: UploadFile = File(...),
    user: CurrentUser = Depends(get_current_user),
):
    raw_bytes = _read_image_upload(file)
    compressed, mime_type, ext = compress_image_bytes(
        raw_bytes, max_width=1080, max_height=1350, quality=78
    )

    old_storage_path = None
    old_photo_url = None
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT photo_id, photo_url, storage_path
            FROM public.user_photos
            WHERE photo_id = %s AND user_id = %s;
            """,
            (photo_id, user.user_id),
        )
        existing = cur.fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Photo not found.")
        old_storage_path = existing["storage_path"]
        old_photo_url = existing["photo_url"]

        object_path = f"{user.user_id}/{uuid.uuid4().hex}.{ext}"
        upload_storage_object(GALLERY_BUCKET, object_path, compressed, mime_type)

        cur.execute(
            """
            UPDATE public.user_photos
            SET photo_url = %s, storage_path = %s, is_verified_photo = FALSE
            WHERE photo_id = %s AND user_id = %s
            RETURNING photo_id::text, photo_url, storage_path, is_verified_photo, created_at;
            """,
            (f"private://{object_path}", object_path, photo_id, user.user_id),
        )
        updated = cur.fetchone()

        cur.execute(
            """
            SELECT (COALESCE(is_verified, FALSE) OR COALESCE(is_liveness_verified, FALSE)) AS is_verified
            FROM public.users
            WHERE user_id = %s;
            """,
            (user.user_id,),
        )
        user_row = cur.fetchone()
        is_verified = bool(user_row["is_verified"]) if user_row else False
        conn.commit()

    _delete_gallery_object(
        user.user_id, old_storage_path, old_photo_url, exclude_storage_path=object_path
    )

    return {
        "photo": hydrate_photo_rows([updated], owner_user_id=str(user.user_id))[0],
        "size_kb": max(1, round(len(compressed) / 1024)),
        "is_verified": is_verified,
        "revoked": False,
    }


@router.put("/{photo_id}")
def update_photo(photo_id: str, payload: PhotoCreatePayload, user: CurrentUser = Depends(get_current_user)):
    photo_url = (payload.photo_url or "").strip()
    bucket, object_path = validate_user_owned_storage_ref(
        photo_url, user.user_id, (GALLERY_BUCKET, AVATAR_BUCKET)
    )
    new_storage_path = object_path if bucket == GALLERY_BUCKET else None
    stored_url = f"private://{object_path}" if bucket == GALLERY_BUCKET else photo_url

    old_storage_path = None
    old_photo_url = None
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT photo_url, storage_path FROM public.user_photos WHERE photo_id = %s AND user_id = %s;",
            (photo_id, user.user_id),
        )
        existing = cur.fetchone()
        if not existing:
            raise HTTPException(status_code=404, detail="Photo not found.")
        old_storage_path = existing["storage_path"]
        old_photo_url = existing["photo_url"]

        cur.execute(
            """
            UPDATE public.user_photos
            SET photo_url = %s, storage_path = %s, is_verified_photo = FALSE
            WHERE photo_id = %s AND user_id = %s
            RETURNING photo_id::text, photo_url, storage_path, is_verified_photo, created_at;
            """,
            (stored_url, new_storage_path, photo_id, user.user_id),
        )
        updated = cur.fetchone()

        cur.execute(
            """
            SELECT (COALESCE(is_verified, FALSE) OR COALESCE(is_liveness_verified, FALSE)) AS is_verified
            FROM public.users
            WHERE user_id = %s;
            """,
            (user.user_id,),
        )
        user_row = cur.fetchone()
        is_verified = bool(user_row["is_verified"]) if user_row else False
        conn.commit()

    _delete_gallery_object(
        user.user_id, old_storage_path, old_photo_url, exclude_storage_path=new_storage_path
    )

    return {
        "photo": hydrate_photo_rows([updated], owner_user_id=str(user.user_id))[0],
        "is_verified": is_verified,
        "revoked": False,
    }


@router.delete("/{photo_id}")
def delete_photo(photo_id: str, user: CurrentUser = Depends(get_current_user)):
    deleted_storage_path = None
    deleted_photo_url = None
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT COUNT(*) AS cnt FROM public.user_photos WHERE user_id = %s;",
            (user.user_id,),
        )
        existing_count = int(cur.fetchone()["cnt"] or 0)
        if existing_count <= 1:
            raise HTTPException(
                status_code=400,
                detail="At least one photo must remain on your profile.",
            )

        cur.execute(
            """
            DELETE FROM public.user_photos
            WHERE photo_id = %s AND user_id = %s
            RETURNING photo_id::text, photo_url, storage_path;
            """,
            (photo_id, user.user_id),
        )
        deleted_row = cur.fetchone()
        if not deleted_row:
            raise HTTPException(status_code=404, detail="Photo not found.")
        deleted_storage_path = deleted_row["storage_path"]
        deleted_photo_url = deleted_row["photo_url"]

        cur.execute(
            "SELECT COUNT(*) AS total_count FROM public.user_photos WHERE user_id = %s;",
            (user.user_id,),
        )
        total_count = int(cur.fetchone()["total_count"] or 0)

        cur.execute(
            """
            SELECT avatar_url,
                   (COALESCE(is_verified, FALSE) OR COALESCE(is_liveness_verified, FALSE)) AS is_verified
            FROM public.users
            WHERE user_id = %s;
            """,
            (user.user_id,),
        )
        user_row = cur.fetchone()
        has_avatar = bool(user_row and user_row.get("avatar_url"))
        is_verified = bool(user_row["is_verified"]) if user_row else False

        revoked = False
        if not has_avatar and is_verified:
            cur.execute(
                """
                UPDATE public.users
                SET is_verified = FALSE,
                    is_liveness_verified = FALSE,
                    verified_at = NULL
                WHERE user_id = %s;
                """,
                (user.user_id,),
            )
            cur.execute(
                "UPDATE public.user_photos SET is_verified_photo = FALSE WHERE user_id = %s;",
                (user.user_id,),
            )
            is_verified = False
            revoked = True

        conn.commit()

    _delete_gallery_object(user.user_id, deleted_storage_path, deleted_photo_url)

    return {
        "deleted": True,
        "remaining_count": total_count,
        "is_verified": is_verified,
        "revoked": revoked,
    }