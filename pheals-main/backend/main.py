import os
from pathlib import Path
from urllib.parse import urlparse

import psycopg
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from app.api import matching, photos, questions
from app.api.auth import router as auth_router
from app.api.chat import router as chat_router
from app.api.events import router as events_router
from app.api.hosts import router as hosts_router
from app.api.notifications import router as notifications_router
from app.api.payments import router as payments_router
from app.api.safety import router as safety_router
from app.api.tickets import router as tickets_router

ROOT_ENV = Path(__file__).resolve().parents[1] / ".env"
BACKEND_ENV = Path(__file__).resolve().parent / ".env"
load_dotenv(dotenv_path=ROOT_ENV if ROOT_ENV.exists() else BACKEND_ENV)

DATABASE_URL = os.getenv("SUPABASE_DB_URL") or os.getenv("DATABASE_URL")
if not DATABASE_URL:
    raise RuntimeError("Missing SUPABASE_DB_URL / DATABASE_URL in .env")

ENVIRONMENT = (os.getenv("ENVIRONMENT") or os.getenv("APP_ENV") or "development").strip().lower()
IS_PRODUCTION = ENVIRONMENT in ("production", "prod")


def _normalize_origin(raw: str) -> str | None:
    cleaned = (raw or "").strip().rstrip("/")
    if not cleaned or cleaned == "*":
        return None
    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return None
    return f"{parsed.scheme}://{parsed.netloc}"


def _build_cors_origins() -> list[str]:
    origins: list[str] = []

    raw_list = os.getenv("CORS_ALLOWED_ORIGINS", "")
    for item in raw_list.split(","):
        normalized = _normalize_origin(item)
        if normalized and normalized not in origins:
            origins.append(normalized)

    frontend_origin = _normalize_origin(os.getenv("FRONTEND_URL", ""))
    if frontend_origin and frontend_origin not in origins:
        origins.append(frontend_origin)

    if not IS_PRODUCTION:
        dev_defaults = [
            "http://localhost:5173",
            "http://127.0.0.1:5173",
            "http://localhost:8081",
            "http://127.0.0.1:8081",
        ]
        for origin in dev_defaults:
            if origin not in origins:
                origins.append(origin)

    return origins


CORS_ALLOWED_ORIGINS = _build_cors_origins()
CORS_ORIGIN_REGEX = (
    (os.getenv("CORS_ORIGIN_REGEX") or "").strip() or None
    if IS_PRODUCTION
    else (
        (os.getenv("CORS_ORIGIN_REGEX") or "").strip()
        or r"^http://(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+):(5173|8081|19006)$"
    )
)

app = FastAPI(
    title="Pheals Social Discovery API",
    version="0.1.0",
    description="Location-based event discovery & >=75% newcomer buddy matching API.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ALLOWED_ORIGINS,
    allow_origin_regex=CORS_ORIGIN_REGEX,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(events_router)
app.include_router(hosts_router)
app.include_router(tickets_router)
app.include_router(safety_router)
app.include_router(payments_router)
app.include_router(chat_router)
app.include_router(notifications_router)
app.include_router(questions.router)
app.include_router(matching.router)
app.include_router(photos.router)


@app.get("/health", tags=["System"])
def health_check():
    try:
        with psycopg.connect(DATABASE_URL) as conn, conn.cursor() as cur:
            cur.execute("SELECT 1;")
            cur.fetchone()
        return {"status": "healthy", "database": "connected"}
    except psycopg.Error as exc:
        print(f"[health] Database health check failed: {exc}")
        raise HTTPException(status_code=503, detail="Database unreachable") from exc


@app.get("/", tags=["System"])
def root():
    return {
        "service": "Pheals Social Discovery API",
        "status": "online",
        "docs": "/docs",
        "health": "/health",
    }