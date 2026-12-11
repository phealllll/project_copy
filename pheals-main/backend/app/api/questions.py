import json
import os
from pathlib import Path
from typing import Any, Dict

import psycopg
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException
from psycopg.rows import dict_row
from pydantic import BaseModel

from app.api.auth import CurrentUser, get_current_user

BASE_DIR = Path(__file__).resolve().parents[3]
for env_candidate in [
    BASE_DIR / ".env",
    BASE_DIR / "backend" / ".env",
    BASE_DIR / "frontend" / ".env",
]:
    if env_candidate.exists():
        load_dotenv(dotenv_path=env_candidate, override=False)

DATABASE_URL = os.getenv("SUPABASE_DB_URL") or os.getenv("DATABASE_URL") or ""

router = APIRouter(prefix="/questions", tags=["Profile Questionnaire"])


class AnswersPayload(BaseModel):
    answers: Dict[str, Any]


class SingleAnswerPayload(BaseModel):
    question_id: str
    answer_value: Any


# Kept as a no-op stub so existing imports in other routers stay safe while trust_score is retired.
def recalculate_trust_score(cur, user_id: str) -> float:
    return 0.0


@router.get("")
def list_questions(user: CurrentUser = Depends(get_current_user)):
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT question_id::text, slug, category, prompt, input_type,
                       options, weight, is_core, display_order
                FROM public.profile_questions
                ORDER BY is_core DESC, display_order ASC, category ASC;
                """
            )
            questions = cur.fetchall()

            cur.execute(
                """
                SELECT question_id::text, answer_value
                FROM public.user_answers
                WHERE user_id = %s;
                """,
                (user.user_id,),
            )
            answers = {row["question_id"]: row["answer_value"] for row in cur.fetchall()}

    return {"questions": questions, "answers": answers}


@router.put("/answer")
def save_single_answer(payload: SingleAnswerPayload, user: CurrentUser = Depends(get_current_user)):
    val = payload.answer_value
    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            if val is None or val == "" or (isinstance(val, list) and len(val) == 0):
                cur.execute(
                    "DELETE FROM public.user_answers WHERE user_id = %s AND question_id = %s;",
                    (user.user_id, payload.question_id),
                )
            else:
                cur.execute(
                    """
                    INSERT INTO public.user_answers (user_id, question_id, answer_value, updated_at)
                    VALUES (%s, %s, %s::jsonb, NOW())
                    ON CONFLICT (user_id, question_id)
                    DO UPDATE SET answer_value = EXCLUDED.answer_value, updated_at = NOW();
                    """,
                    (user.user_id, payload.question_id, json.dumps(val)),
                )
        conn.commit()

    return {"status": "saved"}


@router.post("/answers")
def save_answers(payload: AnswersPayload, user: CurrentUser = Depends(get_current_user)):
    if not payload.answers:
        raise HTTPException(status_code=400, detail="No answers provided.")

    with psycopg.connect(DATABASE_URL, row_factory=dict_row) as conn:
        with conn.cursor() as cur:
            for q_id, val in payload.answers.items():
                if val is None or val == "" or (isinstance(val, list) and len(val) == 0):
                    cur.execute(
                        "DELETE FROM public.user_answers WHERE user_id = %s AND question_id = %s;",
                        (user.user_id, q_id),
                    )
                else:
                    cur.execute(
                        """
                        INSERT INTO public.user_answers (user_id, question_id, answer_value, updated_at)
                        VALUES (%s, %s, %s::jsonb, NOW())
                        ON CONFLICT (user_id, question_id)
                        DO UPDATE SET answer_value = EXCLUDED.answer_value, updated_at = NOW();
                        """,
                        (user.user_id, q_id, json.dumps(val)),
                    )
        conn.commit()

    return {"status": "saved"}