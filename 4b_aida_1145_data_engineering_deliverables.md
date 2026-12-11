# AIDA 1145 — Data Engineering Deliverables: Pheals Data Architecture, Ingestion, RLS Governance & Automated Safety Outbox

**Student:** Raphael Chukwudi Ani  
**Course:** AIDA 1145 — Data Ingestion & Warehousing (Data Engineering)  
**Repository:** https://github.com/phealllll/pheals  
**Primary Data Files:** `backend/migrations/`, `backend/app/api/auth.py`, `backend/app/api/events.py`, Supabase PostgreSQL & `pg_cron` config

---

## 1. Data Engineering Problem & Architecture

Pheals handles multi-user operational data where integrity, security, and timing directly affect physical safety and financial trust:
- **Ingestion & Mediation:** All client writes from the React/Vite web app and Expo React Native mobile app flow through validated **FastAPI** endpoints using **Supabase service-role** credentials rather than direct public browser-to-database access.
- **Storage & Relational Warehousing:** Operational entities and audit/challenge histories are persisted in **Supabase PostgreSQL** (`public.*` tables) alongside ownership-restricted **Supabase Storage** photo buckets.
- **Automated Event Processing:** Scheduled **`pg_cron`** jobs (and Render cron jobs) poll the **safety outbox** to process overdue 24-hour trip-safety alerts idempotently.

```text
[React/Vite Web] & [Expo Mobile]
        │  (Authenticated HTTPS JSON / Multipart)
        ▼
[FastAPI Backend (Render) — Service-Role Ingestion Layer]
   ├── Input Schema & Data Contracts (Pydantic + pre-decode guards)
   ├── Rate & Concurrency Controls (auth.py: 5 fails / 20 starts per hr)
   ├── Transactional Workflows (events.py: ticketing, cancellations, partial refunds)
   └── CV Service Call (liveness.py -> writes verified decision only)
        │
        ▼
[Supabase PostgreSQL (RLS Enforced; Legacy Public Data API Disabled)]
   ├── Operational Tables (users, events, tickets, chats, follows, notifications)
   ├── Verification Audit Table (verification_challenges)
   └── Safety Outbox + pg_cron Overdue Alert Processor
        │
        ▼
[Supabase Storage (Owner-Scoped Photo Buckets)]
```

---

## 2. Relational Schema, Table Grains & Entity-Relationship Diagram (ERD)

### 2.1 Core Table Grains & Keys
| Table | Grain (One Row Represents...) | Primary Key | Key Relationships & Integrity Rules |
|---|---|---|---|
| `public.users` | One registered Pheals user account | `id` (UUID) | Stores profile metadata, interest tags, avatar path, and `is_verified` boolean updated only after CV gate passes. |
| `public.verification_challenges` | One selfie-verification challenge attempt/session | `id` (UUID) | FK `user_id -> users.id`. Stores server-randomized pose token, failure count (`<= 5`), timestamps, and terminal status (`pending`, `passed`, `failed`, `locked`). |
| `public.events` | One local Red Deer social event listing | `id` (UUID) | FK `host_id -> users.id`. Stores title, GIS latitude/longitude, capacity, pricing, interest tags, and cancellation state. |
| `public.tickets` | One attendee's ticket booking for one event | `id` (UUID) | FK `event_id -> events.id`, `user_id -> users.id`. Enforces booking uniqueness, check-in state, and host-cancellation partial-refund amounts. |
| `public.event_chats` / `messages` | One chat message or per-user mute preference in an event room | `id` (UUID) | FK `event_id -> events.id`, `user_id -> users.id`. Supports cross-client chat muting (commit `e469ac5`). |
| `public.host_follows` | One follower -> host relationship | `(follower_id, host_id)` | Composite PK prevents duplicate follow rows. |
| `public.notifications` | One user-facing notification event (follow, cancellation, alert) | `id` (UUID) | FK `user_id -> users.id`. Standardized UTC timestamps and deep-link target metadata. |
| `public.safety_outbox` | One scheduled/queued 24-hour trip-safety check-in or overdue alert | `id` (UUID) | FK `user_id -> users.id`, optional `event_id`. Processed idempotently by `pg_cron` using status transitions (`active -> checked_in` or `active -> overdue_dispatched`). |

### 2.2 Entity-Relationship Diagram (Mermaid)
```mermaid
erDiagram
    USERS ||--o{ VERIFICATION_CHALLENGES : initiates
    USERS ||--o{ EVENTS : hosts
    USERS ||--o{ TICKETS : purchases
    EVENTS ||--o{ TICKETS : issues
    EVENTS ||--o{ EVENT_CHAT_MESSAGES : contains
    USERS ||--o{ EVENT_CHAT_MESSAGES : sends
    USERS ||--o{ HOST_FOLLOWS : follows
    USERS ||--o{ NOTIFICATIONS : receives
    USERS ||--o{ SAFETY_OUTBOX : schedules
    EVENTS ||--o{ SAFETY_OUTBOX : links_to

    USERS {
        uuid id PK
        text email UK
        text display_name
        text avatar_path
        boolean is_verified
        timestamptz created_at
    }
    VERIFICATION_CHALLENGES {
        uuid id PK
        uuid user_id FK
        text required_pose
        int failed_attempts
        text status
        timestamptz created_at
    }
    EVENTS {
        uuid id PK
        uuid host_id FK
        text title
        double latitude
        double longitude
        text status
        timestamptz starts_at
    }
    TICKETS {
        uuid id PK
        uuid event_id FK
        uuid user_id FK
        int amount_cents
        int refund_cents
        text status
    }
    SAFETY_OUTBOX {
        uuid id PK
        uuid user_id FK
        uuid event_id FK
        timestamptz due_at
        text status
        timestamptz dispatched_at
    }
```

---

## 3. Data Contracts, Idempotency & Concurrency Guarantees

1. **Schema & Payload Validation (Ingestion Gate):**
   - FastAPI Pydantic models enforce data types, required fields, coordinate bounds, and positive monetary amounts before any SQL write executes.
   - Pre-decode image dimension checks prevent oversized file payloads from reaching storage or OpenCV memory.
2. **Idempotent Ticketing & Host Cancellation / Partial Refunds:**
   - Dedicated SQL migration scripts govern host cancellations so that cancelling an event transitions affected tickets atomically, computes exact partial-refund amounts, and records cancellation notification/email triggers without double-refunding if the request is retried.
3. **Verification Rate-Limit & Attempt-Cap Concurrency Control (`auth.py`):**
   - Enforces a maximum of **20 verification session starts/hour** and **5 failed attempts** per challenge.
   - Code-review hardening addresses P2 race conditions by enforcing atomic conditional database updates/locking rather than non-atomic read-then-write increments.
4. **Idempotent `pg_cron` Safety Outbox Processing:**
   - The `pg_cron` overdue alert query selects only rows where `status = 'active' AND due_at <= now()` and atomically updates `status = 'dispatched'` and `dispatched_at = now()`, guaranteeing that overlapping or repeated cron intervals never send duplicate emergency alerts.

---

## 4. Security & Data Governance (RLS Hardening)

During development, Supabase Security Advisors flagged publicly exposed database tables lacking Row-Level Security (RLS). Pheals remediated this through a layered governance migration:

| Security Control | Problem Addressed | Implemented Fix |
|---|---|---|
| **Row-Level Security (RLS) Enabled** | Unprotected public tables allowed unauthorized `SELECT/INSERT/UPDATE/DELETE`. | Enabled RLS via SQL migrations across application tables with strict ownership predicates (`auth.uid() = user_id`). |
| **Legacy Public Data API Removal** | Direct PostgREST client calls bypassed backend business logic and rate limits. | Removed legacy public Data API exposure in favor of authenticated **FastAPI service-role** backend mediation. |
| **Storage Bucket Ownership Policies** | Risk of cross-user avatar overwriting or unauthorized access to challenge frames. | Enforced ownership-based RLS on Supabase Storage buckets; verification temp files use unique filenames and are deleted post-inference. |
| **Credential & Secret Hygiene** | Risk of leaking `SUPABASE_SERVICE_ROLE_KEY` in Git or client bundles. | Service-role key restricted strictly to backend `.env` / Render environment variables; never exposed in `web/` or `mobile/`. |

---

## 5. Reproducible Validation & Negative Test Suite

| Test ID | Category | Test Scenario | Expected Outcome | Status |
|---|---|---|---|---|
| **DE-T01** | **Positive Ingestion** | Create valid user, Red Deer event, and ticket via FastAPI. | Rows inserted cleanly; FK constraints and UTC timestamps verified. | **Pass** |
| **DE-T02** | **RLS Negative Test** | Issue direct unauthenticated/anon `SELECT` & `DELETE` against protected tables. | Permission denied / 0 rows exposed; Supabase Advisors reports zero critical RLS errors. | **Verify & Screenshot** |
| **DE-T03** | **Duplicate / Idempotency** | Replay identical ticket booking or host-cancellation request twice. | Duplicate prevented; partial-refund state committed once without double credit. | **Pass** |
| **DE-T04** | **Rate & Attempt Ceiling** | Trigger >5 failed verification attempts or >20 starts/hour (including concurrent calls). | HTTP 429 / lockout enforced; failure counter stays strictly bounded. | **Verify Post-P2 Fix** |
| **DE-T05** | **Malformed Payload** | Submit missing required columns, invalid GIS coordinates, or decompression-bomb image. | Rejected at FastAPI/pre-decode gate with HTTP 400/422; zero corrupt rows inserted. | **Pass** |
| **DE-T06** | **Outbox `pg_cron` Idempotency** | Seed overdue safety record (`due_at < now()`), trigger `pg_cron` sweep twice. | First sweep transitions row to `dispatched`; second sweep processes 0 rows (no duplicate alert). | **Pass** |
| **DE-T07** | **Migration Replay** | Apply SQL migrations (host cancellations, RLS, outbox) cleanly on staging/test DB. | Migrations succeed deterministically without schema drift. | **Pass** |

---

## 6. Operational Limitations & Recovery Procedures

- **Single-Region Managed Dependency:** Reliance on hosted Supabase and Render free/starter tiers can introduce cold-start latency on initial backend requests and cron jitter; mitigated by graceful client retry states and idempotent outbox timestamps.
- **Migration Rollback Discipline:** Every schema or RLS change is tracked in versioned SQL files under `backend/migrations/` so faulty policy updates can be rolled back cleanly without manual ad-hoc edits.
- **No Production Financial Custody:** Partial-refund calculations are persisted in the relational ledger for full-stack workflow proof, while real payment-gateway settlement would require Stripe webhook signature verification and idempotency keys in production.