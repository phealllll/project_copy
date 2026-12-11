import os
from collections import defaultdict
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from uuid import UUID

import psycopg
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException, Query
from psycopg.rows import dict_row

from app.api.auth import CurrentUser, get_current_user
from app.storage_utils import (
    GALLERY_BUCKET,
    create_signed_urls,
    hydrate_photo_rows,
    is_owned_private_path,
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

router = APIRouter(prefix="/matching", tags=["Event Matching"])

QUICK_SLUG_LABELS = {
    "social_energy": "Energy",
    "dress_code": "Style",
    "group_size": "Crowd",
    "time_of_day": "Best Time",
    "drinking_vibe": "Drinks",
}

QUICK_SLUG_ORDER = ["social_energy", "group_size", "dress_code", "time_of_day", "drinking_vibe"]


def extract_short_code(qr_token: Optional[str]) -> str:
    if not qr_token or "." not in qr_token:
        return "------"
    return qr_token.split(".")[-1][-6:].upper()


def _extract_private_path(photo_row: Dict[str, Any]) -> Optional[str]:
    sp = photo_row.get("storage_path")
    if sp:
        return str(sp).lstrip("/")
    url = photo_row.get("photo_url")
    if isinstance(url, str) and url.startswith("private://"):
        return url.replace("private://", "", 1).lstrip("/")
    return None


def format_answer_display(question: Dict[str, Any], value: Any) -> Optional[Any]:
    input_type = question.get("input_type")
    options = question.get("options") or []

    if input_type == "scale":
        try:
            idx = int(value) - 1
            if 0 <= idx < len(options):
                return str(options[idx])
        except (TypeError, ValueError):
            return None
        return None

    if input_type == "single":
        return str(value) if value else None

    if input_type == "multi":
        if isinstance(value, list) and len(value) > 0:
            return [str(v) for v in value]
        return None

    return None


def build_quick_highlights(
    user_answers: Dict[str, Any],
    questions_by_id: Dict[str, Dict[str, Any]],
) -> List[Dict[str, str]]:
    by_slug: Dict[str, str] = {}
    for q_id, val in user_answers.items():
        q = questions_by_id.get(q_id)
        if not q:
            continue
        slug = q.get("slug")
        if slug in QUICK_SLUG_LABELS:
            formatted = format_answer_display(q, val)
            if isinstance(formatted, str) and formatted:
                by_slug[slug] = formatted

    highlights: List[Dict[str, str]] = []
    for slug in QUICK_SLUG_ORDER:
        if slug in by_slug:
            highlights.append({"label": QUICK_SLUG_LABELS[slug], "value": by_slug[slug]})
        if len(highlights) >= 3:
            break
    return highlights


def score_question(input_type: str, val_a: Any, val_b: Any) -> Tuple[Optional[float], List[str]]:
    if input_type == "scale":
        try:
            a = float(val_a)
            b = float(val_b)
        except (TypeError, ValueError):
            return None, []
        sim = max(0.0, 1.0 - abs(a - b) / 4.0)
        return sim, []

    if input_type == "single":
        if not val_a or not val_b:
            return None, []
        if str(val_a) == str(val_b):
            return 1.0, [str(val_a)]
        return 0.0, []

    if input_type == "multi":
        set_a = {str(x) for x in val_a} if isinstance(val_a, list) else set()
        set_b = {str(x) for x in val_b} if isinstance(val_b, list) else set()
        if not set_a or not set_b:
            return None, []
        shared = set_a & set_b
        union = set_a | set_b
        jaccard = len(shared) / len(union)
        overlap = len(shared) / min(len(set_a), len(set_b))
        sim = 0.5 * jaccard + 0.5 * overlap
        return sim, sorted(shared)

    return None, []


def compute_pair_match(
    my_answers: Dict[str, Any],
    other_answers: Dict[str, Any],
    questions_by_id: Dict[str, Dict[str, Any]],
) -> Optional[Dict[str, Any]]:
    weighted_sum = 0.0
    weight_total = 0.0
    shared_count = 0
    shared_vibes: List[str] = []
    seen_vibes = set()

    for q_id, my_val in my_answers.items():
        if q_id not in other_answers or q_id not in questions_by_id:
            continue
        q = questions_by_id[q_id]
        sim, chips = score_question(q["input_type"], my_val, other_answers[q_id])
        if sim is None:
            continue
        weight = float(q.get("weight") or 1.0)
        weighted_sum += weight * sim
        weight_total += weight
        shared_count += 1
        for chip in chips:
            if chip not in seen_vibes:
                seen_vibes.add(chip)
                shared_vibes.append(chip)

    if shared_count == 0 or weight_total == 0.0:
        return None

    raw = weighted_sum / weight_total
    confidence = shared_count / (shared_count + 4.0)
    final_score = round(100.0 * (confidence * raw + (1.0 - confidence) * 0.5), 1)

    if final_score >= 75.0:
        vibe_label = "Great Match"
    elif final_score >= 60.0:
        vibe_label = "Strong Match"
    else:
        vibe_label = "Shared Interests"

    return {
        "match_score": final_score,
        "vibe_label": vibe_label,
        "is_top_match": final_score >= 75.0,
        "shared_questions": shared_count,
        "shared_vibes": shared_vibes[:6],
    }


def _merge_interests(tag_list: Optional[List[str]], fallback_list: Optional[List[str]]) -> List[str]:
    merged: List[str] = []
    seen = set()
    for src in (tag_list or [], fallback_list or []):
        for item in src:
            clean = (str(item) if item is not None else "").strip()
            if clean and clean.lower() not in seen:
                seen.add(clean.lower())
                merged.append(clean)
    return merged


def fetch_ranked_matches(
    cur,
    user_id: str,
    candidate_ids: List[str],
    min_score: float,
    limit: int,
) -> Dict[str, Any]:
    cur.execute(
        """
        SELECT question_id::text, slug, category, prompt, input_type, options, weight, is_core, display_order
        FROM public.profile_questions
        ORDER BY is_core DESC, display_order ASC;
        """
    )
    questions_by_id = {row["question_id"]: row for row in cur.fetchall()}

    cur.execute(
        """
        SELECT question_id::text, answer_value
        FROM public.user_answers
        WHERE user_id = %s;
        """,
        (user_id,),
    )
    my_answers = {row["question_id"]: row["answer_value"] for row in cur.fetchall()}

    cur.execute(
        """
        SELECT COALESCE(u.matching_unlocked, FALSE) AS matching_unlocked,
               (SELECT COUNT(*)::int FROM public.user_photos p WHERE p.user_id = u.user_id) AS photo_count
        FROM public.users u
        WHERE u.user_id = %s;
        """,
        (user_id,),
    )
    me_row = cur.fetchone()
    matching_unlocked = bool(
        me_row and (me_row["matching_unlocked"] or int(me_row["photo_count"] or 0) >= 3)
    )

    if not my_answers or not candidate_ids or not matching_unlocked:
        return {
            "my_answer_count": len(my_answers),
            "matching_unlocked": matching_unlocked,
            "matches": [],
        }

    cur.execute(
        """
        SELECT CASE WHEN user_a = %s::uuid THEN user_b::text ELSE user_a::text END AS other_id,
               blocked_by IS NOT NULL AS is_blocked,
               CASE
                   WHEN user_a = %s::uuid THEN COALESCE(profile_shared_by_b, FALSE)
                   ELSE COALESCE(profile_shared_by_a, FALSE)
               END AS shared_with_me
        FROM public.direct_threads
        WHERE (user_a = %s::uuid AND user_b = ANY(%s::uuid[]))
           OR (user_b = %s::uuid AND user_a = ANY(%s::uuid[]));
        """,
        (user_id, user_id, user_id, candidate_ids, user_id, candidate_ids),
    )
    blocked_ids = set()
    shared_with_me_ids = set()
    for dm in cur.fetchall():
        if dm["is_blocked"]:
            blocked_ids.add(dm["other_id"])
        if dm["shared_with_me"]:
            shared_with_me_ids.add(dm["other_id"])

    eligible_ids = [cid for cid in candidate_ids if cid not in blocked_ids]
    if not eligible_ids:
        return {
            "my_answer_count": len(my_answers),
            "matching_unlocked": matching_unlocked,
            "matches": [],
        }

    cur.execute(
        """
        WITH ranked_photos AS (
            SELECT user_id, photo_url, storage_path,
                   ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at DESC) AS rn,
                   COUNT(*) OVER (PARTITION BY user_id)::int AS photo_count
            FROM public.user_photos
        ),
        photo_summary AS (
            SELECT user_id,
                   MAX(photo_count) AS photo_count,
                   COALESCE(
                       JSON_AGG(
                           JSON_BUILD_OBJECT('photo_url', photo_url, 'storage_path', storage_path)
                           ORDER BY rn
                       ) FILTER (WHERE rn <= 2),
                       '[]'::json
                   ) AS preview_photo_rows
            FROM ranked_photos
            GROUP BY user_id
        ),
        interest_summary AS (
            SELECT user_id, ARRAY_AGG(interest_tag ORDER BY interest_tag) AS interest_tags
            FROM public.user_interests
            WHERE user_id = ANY(%s::uuid[])
            GROUP BY user_id
        )
        SELECT u.user_id::text,
               u.full_name,
               u.avatar_url,
               u.role,
               u.bio,
               u.gender,
               COALESCE(u.ethnicity, '{}') AS ethnicity,
               COALESCE(u.show_gender, TRUE) AS show_gender,
               COALESCE(u.show_ethnicity, TRUE) AS show_ethnicity,
               COALESCE(u.privacy_mode, FALSE) AS privacy_mode,
               u.interests,
               COALESCE(isum.interest_tags, ARRAY[]::text[]) AS interest_tags,
               (COALESCE(u.is_verified, FALSE) OR COALESCE(u.is_liveness_verified, FALSE)) AS is_verified,
               COALESCE(ps.photo_count, 0) AS photo_count,
               COALESCE(ps.preview_photo_rows, '[]'::json) AS preview_photo_rows,
               a.question_id::text,
               a.answer_value
        FROM public.users u
        JOIN public.user_answers a ON a.user_id = u.user_id
        LEFT JOIN photo_summary ps ON ps.user_id = u.user_id
        LEFT JOIN interest_summary isum ON isum.user_id = u.user_id
        WHERE u.user_id = ANY(%s::uuid[])
          AND u.user_id != %s
          AND (COALESCE(u.matching_unlocked, FALSE) = TRUE OR COALESCE(ps.photo_count, 0) >= 3);
        """,
        (eligible_ids, eligible_ids, user_id),
    )

    rows = cur.fetchall()
    profiles: Dict[str, Dict[str, Any]] = {}
    preview_rows_by_user: Dict[str, List[Dict[str, Any]]] = {}
    photo_counts_by_user: Dict[str, int] = {}
    answers_by_user: Dict[str, Dict[str, Any]] = defaultdict(dict)

    for row in rows:
        uid = row["user_id"]
        if uid not in profiles:
            privacy_mode = bool(row["privacy_mode"])
            is_unlocked = (not privacy_mode) or (uid in shared_with_me_ids)

            raw_interests = row.get("interests") if isinstance(row.get("interests"), list) else []
            tag_interests = row.get("interest_tags") if isinstance(row.get("interest_tags"), list) else []
            interests = _merge_interests(tag_interests, raw_interests) if is_unlocked else []

            visible_gender = row["gender"] if (is_unlocked and row["show_gender"]) else None
            visible_ethnicity = (
                list(row["ethnicity"] or []) if (is_unlocked and row["show_ethnicity"]) else []
            )

            profiles[uid] = {
                "user_id": uid,
                "full_name": row["full_name"] or "Red Deer Member",
                "avatar_url": row["avatar_url"],
                "role": row["role"] or "attendee",
                "privacy_mode": privacy_mode,
                "profile_locked": not is_unlocked,
                "bio": row["bio"] if is_unlocked else None,
                "gender": visible_gender,
                "ethnicity": visible_ethnicity,
                "interests": interests,
                "preview_photos": [],
                "is_verified": bool(row["is_verified"]),
            }
            raw_previews = row.get("preview_photo_rows")
            preview_rows_by_user[uid] = (
                list(raw_previews)[:2] if (is_unlocked and isinstance(raw_previews, list)) else []
            )
            photo_counts_by_user[uid] = int(row["photo_count"] or 0)
        answers_by_user[uid][row["question_id"]] = row["answer_value"]

    ranked: List[Tuple[Tuple[int, float, int], Dict[str, Any]]] = []
    for uid, other_answers in answers_by_user.items():
        result = compute_pair_match(my_answers, other_answers, questions_by_id)
        if not result:
            continue
        if result["match_score"] < min_score:
            continue

        is_unlocked = not profiles[uid]["profile_locked"]
        quick_highlights = (
            build_quick_highlights(other_answers, questions_by_id) if is_unlocked else []
        )
        safe_result = {
            **result,
            "shared_vibes": result["shared_vibes"] if is_unlocked else [],
            "shared_questions": result["shared_questions"] if is_unlocked else 0,
        }

        photo_count = photo_counts_by_user.get(uid, 0)
        visibility_tier = 0 if photo_count <= 1 else 1
        effective_score = result["match_score"] * (0.6 if photo_count <= 1 else 1.0)
        verified_tiebreak = 1 if profiles[uid]["is_verified"] else 0
        sort_key = (visibility_tier, effective_score, verified_tiebreak)

        ranked.append(
            (
                sort_key,
                {
                    **profiles[uid],
                    **safe_result,
                    "answered_count": len(other_answers) if is_unlocked else 0,
                    "quick_highlights": quick_highlights,
                },
            )
        )

    ranked.sort(key=lambda item: item[0], reverse=True)
    top_matches = [item[1] for item in ranked[:limit]]

    private_paths: List[str] = []
    for m in top_matches:
        owner_id = str(m["user_id"])
        for pr in preview_rows_by_user.get(owner_id, []):
            sp = _extract_private_path(pr)
            if sp:
                if is_owned_private_path(sp, owner_id):
                    private_paths.append(sp)
                else:
                    print(
                        f"[matching.preview] Blocked signing unowned private path '{sp}' for owner={owner_id}"
                    )

    signed_map = create_signed_urls(GALLERY_BUCKET, private_paths) if private_paths else {}
    for m in top_matches:
        owner_id = str(m["user_id"])
        urls: List[str] = []
        for pr in preview_rows_by_user.get(owner_id, []):
            sp = _extract_private_path(pr)
            if sp:
                if is_owned_private_path(sp, owner_id):
                    signed = signed_map.get(sp)
                    if signed:
                        urls.append(signed)
            elif pr.get("photo_url"):
                urls.append(str(pr["photo_url"]))
        m["preview_photos"] = urls

    return {
        "my_answer_count": len(my_answers),
        "matching_unlocked": matching_unlocked,
        "matches": top_matches,
    }


@router.get("/buddies")
def get_my_buddy_matches(
    min_score: float = Query(default=0.0, ge=0.0, le=100.0),
    limit: int = Query(default=30, ge=1, le=50),
    user: CurrentUser = Depends(get_current_user),
):
    """Return ranked matches among members who share an event or active direct chat with the user."""
    uid = str(user.user_id)
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT DISTINCT other_id::text AS user_id
            FROM (
                SELECT t2.user_id AS other_id
                FROM public.tickets t1
                JOIN public.tickets t2 ON t2.event_id = t1.event_id
                WHERE t1.user_id = %s::uuid
                  AND t1.status IN ('issued', 'checked_in')
                  AND t2.user_id != %s::uuid
                  AND t2.status IN ('issued', 'checked_in')

                UNION

                SELECT e.host_id AS other_id
                FROM public.tickets t
                JOIN public.events e ON e.event_id = t.event_id
                WHERE t.user_id = %s::uuid
                  AND t.status IN ('issued', 'checked_in')
                  AND e.host_id IS NOT NULL
                  AND e.host_id != %s::uuid

                UNION

                SELECT t.user_id AS other_id
                FROM public.events e
                JOIN public.tickets t ON t.event_id = e.event_id
                WHERE e.host_id = %s::uuid
                  AND t.user_id != %s::uuid
                  AND t.status IN ('issued', 'checked_in')

                UNION

                SELECT CASE WHEN user_a = %s::uuid THEN user_b ELSE user_a END AS other_id
                FROM public.direct_threads
                WHERE (user_a = %s::uuid OR user_b = %s::uuid)
                  AND blocked_by IS NULL
            ) candidates;
            """,
            (uid, uid, uid, uid, uid, uid, uid, uid, uid),
        )
        candidate_ids = [row["user_id"] for row in cur.fetchall()]
        return fetch_ranked_matches(cur, uid, candidate_ids, min_score, limit)


@router.get("/event/{event_id}")
def get_event_buddy_matches(
    event_id: UUID,
    min_score: float = Query(default=0.0, ge=0.0, le=100.0),
    limit: int = Query(default=20, ge=1, le=50),
    user: CurrentUser = Depends(get_current_user),
):
    uid = str(user.user_id)
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn, conn.cursor() as cur:
        cur.execute(
            """
            SELECT COUNT(DISTINCT user_id)::int AS attendee_count
            FROM public.tickets
            WHERE event_id = %s AND status IN ('issued', 'checked_in');
            """,
            (event_id,),
        )
        attendee_count = int((cur.fetchone() or {}).get("attendee_count") or 0)

        cur.execute(
            """
            SELECT ticket_id::text,
                   status,
                   COALESCE(qr_signature, qr_hmac_signature) AS qr_token,
                   checked_in_at,
                   purchased_at
            FROM public.tickets
            WHERE event_id = %s AND user_id = %s AND status IN ('issued', 'checked_in')
            ORDER BY purchased_at DESC
            LIMIT 1;
            """,
            (event_id, uid),
        )
        my_ticket = cur.fetchone()

        if not my_ticket:
            return {
                "locked": True,
                "has_ticket": False,
                "attendee_count": attendee_count,
                "ticket": None,
                "my_answer_count": 0,
                "matches": [],
            }

        cur.execute(
            """
            SELECT DISTINCT user_id::text
            FROM public.tickets
            WHERE event_id = %s AND user_id != %s AND status IN ('issued', 'checked_in');
            """,
            (event_id, uid),
        )
        attendee_ids = [row["user_id"] for row in cur.fetchall()]
        ranked_result = fetch_ranked_matches(cur, uid, attendee_ids, min_score, limit)

    return {
        "locked": False,
        "has_ticket": True,
        "attendee_count": attendee_count,
        "ticket": {
            "ticket_id": my_ticket["ticket_id"],
            "status": my_ticket["status"],
            "qr_token": my_ticket["qr_token"],
            "short_code": extract_short_code(my_ticket["qr_token"]),
            "checked_in_at": my_ticket["checked_in_at"],
            "purchased_at": my_ticket["purchased_at"],
        },
        **ranked_result,
    }


@router.get("/profile/{target_user_id}")
def get_buddy_profile(
    target_user_id: UUID,
    user: CurrentUser = Depends(get_current_user),
):
    viewer_uuid = UUID(str(user.user_id))
    uid = str(viewer_uuid)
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
                   full_name,
                   avatar_url,
                   role,
                   bio,
                   gender,
                   COALESCE(ethnicity, '{}') AS ethnicity,
                   COALESCE(show_gender, TRUE) AS show_gender,
                   COALESCE(show_ethnicity, TRUE) AS show_ethnicity,
                   COALESCE(privacy_mode, FALSE) AS privacy_mode,
                   interests,
                   (COALESCE(is_verified, FALSE) OR COALESCE(is_liveness_verified, FALSE)) AS is_verified
            FROM public.users
            WHERE user_id = %s;
            """,
            (target_user_id,),
        )
        target = cur.fetchone()
        if not target:
            raise HTTPException(status_code=404, detail="Profile not found.")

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

        cur.execute(
            """
            SELECT question_id::text, slug, category, prompt, input_type, options, weight, is_core, display_order
            FROM public.profile_questions
            ORDER BY is_core DESC, display_order ASC;
            """
        )
        questions = cur.fetchall()
        questions_by_id = {q["question_id"]: q for q in questions}

        cur.execute(
            """
            SELECT question_id::text, answer_value
            FROM public.user_answers
            WHERE user_id = %s;
            """,
            (target_user_id,),
        )
        target_answers = {row["question_id"]: row["answer_value"] for row in cur.fetchall()}

        cur.execute(
            """
            SELECT question_id::text, answer_value
            FROM public.user_answers
            WHERE user_id = %s;
            """,
            (uid,),
        )
        my_answers = {row["question_id"]: row["answer_value"] for row in cur.fetchall()}

        target_photos: List[Dict[str, Any]] = []
        interests: List[str] = []
        if is_unlocked:
            cur.execute(
                """
                SELECT photo_id::text, photo_url, storage_path, is_verified_photo, created_at
                FROM public.user_photos
                WHERE user_id = %s
                ORDER BY created_at DESC;
                """,
                (target_user_id,),
            )
            target_photos = hydrate_photo_rows(cur.fetchall(), owner_user_id=str(target_user_id))

            cur.execute(
                "SELECT interest_tag FROM public.user_interests WHERE user_id = %s ORDER BY interest_tag;",
                (target_user_id,),
            )
            tag_interests = [r["interest_tag"] for r in cur.fetchall()]
            fallback_interests = target.get("interests") if isinstance(target.get("interests"), list) else []
            interests = _merge_interests(tag_interests, fallback_interests)

    match_info = compute_pair_match(my_answers, target_answers, questions_by_id) or {
        "vibe_label": "Red Deer Local",
        "is_top_match": False,
        "shared_questions": 0,
        "shared_vibes": [],
    }

    vibe_sections: List[Dict[str, Any]] = []
    if is_unlocked:
        for q in questions:
            q_id = q["question_id"]
            if q_id not in target_answers:
                continue
            formatted = format_answer_display(q, target_answers[q_id])
            if not formatted:
                continue
            vibe_sections.append(
                {
                    "question_id": q_id,
                    "category": q["category"],
                    "prompt": q["prompt"],
                    "input_type": q["input_type"],
                    "is_core": bool(q["is_core"]),
                    "value": formatted,
                }
            )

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
        "full_name": target["full_name"] or "Red Deer Member",
        "avatar_url": target["avatar_url"],
        "role": target["role"] or "attendee",
        "privacy_mode": privacy_mode,
        "profile_locked": not is_unlocked,
        "dm_thread_id": dm_row["thread_id"] if dm_row else None,
        "target_shared_profile": target_shared_with_viewer,
        "viewer_shared_profile": viewer_shared_with_target,
        "bio": target["bio"] if is_unlocked else None,
        "gender": visible_gender,
        "ethnicity": visible_ethnicity,
        "interests": interests,
        "photos": target_photos,
        "preview_photos": [p["photo_url"] for p in target_photos[:2] if p.get("photo_url")],
        "is_verified": bool(target["is_verified"]),
        "vibe_label": match_info["vibe_label"],
        "is_top_match": match_info["is_top_match"],
        "shared_vibes": match_info["shared_vibes"] if is_unlocked else [],
        "quick_highlights": (
            build_quick_highlights(target_answers, questions_by_id) if is_unlocked else []
        ),
        "vibe_sections": vibe_sections,
        "answered_count": len(target_answers) if is_unlocked else 0,
    }