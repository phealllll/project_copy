import os
import hashlib
import logging
import math
from pathlib import Path

import psycopg
from psycopg.rows import dict_row
from dotenv import load_dotenv

ROOT_ENV = Path(__file__).resolve().parents[3] / ".env"
BACKEND_ENV = Path(__file__).resolve().parents[2] / ".env"
load_dotenv(dotenv_path=ROOT_ENV if ROOT_ENV.exists() else BACKEND_ENV)

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("etl_matching")

DATABASE_URL = os.environ["SUPABASE_DB_URL"]
VECTOR_DIM = 32
SIMILARITY_THRESHOLD = 0.75


def tags_to_unit_vector(tags: list[str]) -> str:
    """Feature-hashes interest tags into an L2-normalized 32-d pgvector literal."""
    vec = [0.0] * VECTOR_DIM
    for tag in set(t.strip().lower() for t in tags if t.strip()):
        digest = hashlib.sha256(tag.encode("utf-8")).digest()
        bucket = int.from_bytes(digest[:2], "big") % VECTOR_DIM
        sign = 1.0 if (digest[2] % 2 == 0) else -1.0
        vec[bucket] += sign

    norm = math.sqrt(sum(x * x for x in vec))
    if norm > 0:
        vec = [round(x / norm, 6) for x in vec]
    return "[" + ",".join(str(x) for x in vec) + "]"


def run_matching_etl() -> None:
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            # 1. Refresh 32-d interest vectors for all users with tags
            cur.execute(
                """
                SELECT user_id, ARRAY_AGG(interest_tag) AS tags
                FROM public.user_interests
                GROUP BY user_id;
                """
            )
            user_rows = cur.fetchall()
            for row in user_rows:
                vec_str = tags_to_unit_vector(row["tags"])
                cur.execute(
                    "UPDATE public.users SET interest_vector = %s::vector WHERE user_id = %s;",
                    (vec_str, row["user_id"]),
                )

            # 2. Compute >= 75% cosine similarity pairs among ticket-holders of upcoming events
            cur.execute(
                """
                WITH candidate_pairs AS (
                    SELECT
                        t1.event_id,
                        t1.user_id AS user_id,
                        t2.user_id AS matched_buddy_id,
                        ROUND((1 - (u1.interest_vector <=> u2.interest_vector))::numeric, 4) AS similarity_score,
                        ARRAY(
                            SELECT ui1.interest_tag
                            FROM public.user_interests ui1
                            JOIN public.user_interests ui2
                              ON ui1.interest_tag = ui2.interest_tag
                            WHERE ui1.user_id = t1.user_id AND ui2.user_id = t2.user_id
                        ) AS shared_tags,
                        ROW_NUMBER() OVER (
                            PARTITION BY t1.event_id, t1.user_id
                            ORDER BY (u1.interest_vector <=> u2.interest_vector) ASC, u2.is_liveness_verified DESC
                        ) AS rn
                    FROM public.tickets t1
                    JOIN public.tickets t2
                      ON t1.event_id = t2.event_id AND t1.user_id <> t2.user_id
                    JOIN public.events e ON e.event_id = t1.event_id
                    JOIN public.users u1 ON u1.user_id = t1.user_id
                    JOIN public.users u2 ON u2.user_id = t2.user_id
                    WHERE e.starts_at >= NOW()
                      AND e.cancelled_at IS NULL
                      AND t1.status IN ('issued', 'checked_in')
                      AND t2.status IN ('issued', 'checked_in')
                      AND u1.interest_vector IS NOT NULL
                      AND u2.interest_vector IS NOT NULL
                      AND (1 - (u1.interest_vector <=> u2.interest_vector)) >= %s
                )
                INSERT INTO public.event_buddy_matches (
                    event_id, user_id, matched_buddy_id, similarity_score, shared_tags, computed_at
                )
                SELECT event_id, user_id, matched_buddy_id, similarity_score, shared_tags, NOW()
                FROM candidate_pairs
                WHERE rn <= 4
                ON CONFLICT (event_id, user_id, matched_buddy_id) DO UPDATE SET
                    similarity_score = EXCLUDED.similarity_score,
                    shared_tags = EXCLUDED.shared_tags,
                    computed_at = NOW();
                """,
                (SIMILARITY_THRESHOLD,),
            )
            matches_upserted = cur.rowcount
        conn.commit()
        logger.info("Matching ETL complete | vectors_updated=%d matches_upserted=%d", len(user_rows), matches_upserted)


if __name__ == "__main__":
    run_matching_etl()