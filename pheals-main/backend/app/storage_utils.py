import os
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from urllib.parse import unquote

import cv2
import httpx
import numpy as np
from dotenv import load_dotenv
from fastapi import HTTPException

BASE_DIR = Path(__file__).resolve().parents[2]
for env_candidate in [
    BASE_DIR / ".env",
    BASE_DIR / "backend" / ".env",
    BASE_DIR / "frontend" / ".env",
]:
    if env_candidate.exists():
        load_dotenv(dotenv_path=env_candidate, override=False)

SUPABASE_URL = (
    os.getenv("SUPABASE_URL")
    or os.getenv("VITE_SUPABASE_URL")
    or ""
).strip().rstrip("/")

SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()

GALLERY_BUCKET = "user-gallery"
AVATAR_BUCKET = "user-avatars"
LEGACY_AVATAR_BUCKET = "avatars"
MAX_RAW_IMAGE_BYTES = 15 * 1024 * 1024  # 15 MB pre-compression cap
SIGNED_URL_TTL_SECONDS = 1800  # 30 minutes


def _require_supabase_url() -> str:
    if not SUPABASE_URL:
        raise HTTPException(
            status_code=503,
            detail="Missing SUPABASE_URL in .env for photo storage.",
        )
    return SUPABASE_URL


def _require_service_key() -> str:
    if not SUPABASE_SERVICE_ROLE_KEY:
        raise HTTPException(
            status_code=503,
            detail="Missing SUPABASE_SERVICE_ROLE_KEY in .env for private photo storage.",
        )
    return SUPABASE_SERVICE_ROLE_KEY


def _service_headers(extra: Optional[Dict[str, str]] = None) -> Dict[str, str]:
    key = _require_service_key()
    headers = {
        "Authorization": f"Bearer {key}",
        "apikey": key,
    }
    if extra:
        headers.update(extra)
    return headers


def _fully_unquote(value: str) -> str:
    prev = value or ""
    for _ in range(3):
        curr = unquote(prev)
        if curr == prev:
            break
        prev = curr
    return prev


def is_safe_storage_path(object_path: Optional[str]) -> bool:
    if not object_path or not isinstance(object_path, str):
        return False
    cleaned = object_path.strip().lstrip("/")
    if not cleaned:
        return False
    decoded = _fully_unquote(cleaned)
    if "\\" in decoded or "\x00" in decoded or "\r" in decoded or "\n" in decoded:
        return False
    segments = [seg for seg in decoded.split("/") if seg]
    if not segments or any(seg in (".", "..") for seg in segments):
        return False
    return True


def is_owned_private_path(object_path: Optional[str], owner_user_id: Optional[str]) -> bool:
    """Confirm a private storage path is traversal-safe and rooted under `<owner_user_id>/`."""
    if not owner_user_id or not is_safe_storage_path(object_path):
        return False
    cleaned = str(object_path).strip().lstrip("/")
    decoded = _fully_unquote(cleaned)
    expected_prefix = f"{str(owner_user_id).strip()}/"
    return decoded.startswith(expected_prefix) and len(decoded) > len(expected_prefix)


def compress_image_bytes(
    raw_bytes: bytes,
    max_width: int = 1080,
    max_height: int = 1350,
    quality: int = 78,
) -> Tuple[bytes, str, str]:
    """Decode, resize preserving aspect ratio, and encode to WebP (JPEG fallback)."""
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded image is empty.")
    if len(raw_bytes) > MAX_RAW_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Image exceeds 15 MB pre-compression limit.")

    arr = np.frombuffer(raw_bytes, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=400, detail="Could not decode image. Use JPG, PNG, or WebP.")

    h, w = img.shape[:2]
    scale = min(1.0, max_width / float(w), max_height / float(h))
    if scale < 1.0:
        new_w = max(1, int(round(w * scale)))
        new_h = max(1, int(round(h * scale)))
        img = cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_AREA)

    ok, encoded = cv2.imencode(".webp", img, [int(cv2.IMWRITE_WEBP_QUALITY), int(quality)])
    if ok:
        return encoded.tobytes(), "image/webp", "webp"

    ok, encoded = cv2.imencode(".jpg", img, [int(cv2.IMWRITE_JPEG_QUALITY), int(quality)])
    if ok:
        return encoded.tobytes(), "image/jpeg", "jpg"

    raise HTTPException(status_code=500, detail="Could not compress image.")


def upload_storage_object(bucket: str, object_path: str, data: bytes, content_type: str) -> str:
    sb_url = _require_supabase_url()
    url = f"{sb_url}/storage/v1/object/{bucket}/{object_path}"
    resp = httpx.post(
        url,
        headers=_service_headers({"Content-Type": content_type, "x-upsert": "true"}),
        content=data,
        timeout=20.0,
    )
    if resp.status_code not in (200, 201):
        print(f"[storage.upload] {bucket}/{object_path} -> {resp.status_code}: {resp.text}")
        raise HTTPException(status_code=502, detail="Could not upload image to storage.")
    return object_path


def delete_storage_object(bucket: str, object_path: Optional[str]) -> None:
    if not object_path or not SUPABASE_SERVICE_ROLE_KEY or not SUPABASE_URL:
        return
    cleaned = object_path.lstrip("/")
    if not cleaned:
        return
    try:
        url = f"{SUPABASE_URL}/storage/v1/object/{bucket}/{cleaned}"
        resp = httpx.delete(url, headers=_service_headers(), timeout=10.0)
        if resp.status_code not in (200, 204, 404):
            print(f"[storage.delete] {bucket}/{cleaned} -> {resp.status_code}: {resp.text}")
    except Exception as exc:
        print(f"[storage.delete] Cleanup skipped for {bucket}/{cleaned}: {exc}")


def get_public_url(bucket: str, object_path: str) -> str:
    sb_url = _require_supabase_url()
    return f"{sb_url}/storage/v1/object/public/{bucket}/{object_path.lstrip('/')}"


def extract_storage_path_from_public_url(url: Optional[str], bucket: str) -> Optional[str]:
    if not url:
        return None
    marker = f"/storage/v1/object/public/{bucket}/"
    if marker not in url:
        return None
    raw_path = url.split(marker, 1)[1].split("?", 1)[0]
    return unquote(raw_path).lstrip("/") or None


def create_signed_urls(
    bucket: str,
    paths: List[str],
    expires_in: int = SIGNED_URL_TTL_SECONDS,
) -> Dict[str, str]:
    unique_paths = [
        p.lstrip("/")
        for p in dict.fromkeys(paths)
        if p and isinstance(p, str) and is_safe_storage_path(p)
    ]
    if not unique_paths or not SUPABASE_SERVICE_ROLE_KEY or not SUPABASE_URL:
        return {}

    url = f"{SUPABASE_URL}/storage/v1/object/sign/{bucket}"
    try:
        resp = httpx.post(
            url,
            headers=_service_headers({"Content-Type": "application/json"}),
            json={"expiresIn": int(expires_in), "paths": unique_paths},
            timeout=15.0,
        )
        if resp.status_code != 200:
            print(f"[storage.sign] {bucket} -> {resp.status_code}: {resp.text}")
            return {}

        signed_map: Dict[str, str] = {}
        for item in resp.json():
            path = item.get("path")
            signed_rel = item.get("signedURL")
            if path and signed_rel:
                if signed_rel.startswith("http://") or signed_rel.startswith("https://"):
                    signed_map[path] = signed_rel
                else:
                    signed_map[path] = f"{SUPABASE_URL}/storage/v1{signed_rel}"
        return signed_map
    except Exception as exc:
        print(f"[storage.sign] Error signing URLs: {exc}")
        return {}


def hydrate_photo_rows(
    rows: List[dict],
    expires_in: int = SIGNED_URL_TTL_SECONDS,
    owner_user_id: Optional[str] = None,
) -> List[dict]:
    """Attach fresh signed URLs for verified owner-scoped private user-gallery paths."""
    private_paths: List[str] = []
    valid_path_by_idx: Dict[int, str] = {}

    for idx, row in enumerate(rows):
        sp = row.get("storage_path")
        if not sp and isinstance(row.get("photo_url"), str) and row["photo_url"].startswith("private://"):
            sp = row["photo_url"].replace("private://", "", 1)
        if not sp:
            continue

        cleaned = str(sp).strip().lstrip("/")
        expected_owner = owner_user_id or row.get("user_id")
        if expected_owner is not None:
            if not is_owned_private_path(cleaned, str(expected_owner)):
                print(
                    f"[storage.hydrate] Blocked unauthorized private path '{cleaned}' for owner={expected_owner}"
                )
                continue
        elif not is_safe_storage_path(cleaned):
            print(f"[storage.hydrate] Blocked unsafe private path '{cleaned}'")
            continue

        valid_path_by_idx[idx] = cleaned
        private_paths.append(cleaned)

    signed_map = create_signed_urls(GALLERY_BUCKET, private_paths, expires_in=expires_in)

    hydrated: List[dict] = []
    for idx, row in enumerate(rows):
        item = dict(row)
        raw_sp = item.get("storage_path")
        is_private_ref = bool(raw_sp) or (
            isinstance(item.get("photo_url"), str) and item["photo_url"].startswith("private://")
        )
        valid_sp = valid_path_by_idx.get(idx)

        if valid_sp:
            item["photo_url"] = signed_map.get(valid_sp, "")
            item["is_private"] = True
        elif is_private_ref:
            item["photo_url"] = ""
            item["is_private"] = True
        else:
            item["is_private"] = False

        item.pop("storage_path", None)
        hydrated.append(item)
    return hydrated