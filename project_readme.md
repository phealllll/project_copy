# Pheals — Local Social Event Discovery, Ticketing & Personal Safety Platform

**Author:** Raphael Chukwudi Ani (`phealllll`)  
**Repository:** https://github.com/phealllll/pheals  
**Enrolled Courses:**  
- **AIDA 2154** — Computer Vision (Selfie Liveness & 1:1 Identity Verification Module)  
- **AIDA 1145** — Data Ingestion & Warehousing / Data Engineering (Relational Schema, Service-Role Ingestion, RLS Governance, Idempotent Transactions & Automated Safety Outbox)

---

## 1. Project Overview

**Pheals** is a full-stack social event-discovery, ticketing, and personal safety platform built for residents and newcomers in Red Deer, Alberta. It connects attendees through shared-interest matching (>=75% affinity), an interactive Leaflet/GIS event map, host management and ticketing (with partial-refund cancellation handling), mutable event group chats, host follows/notifications, and a 24-hour trip-safety alert system.

To make in-person social meetups safer and operationally trustworthy, Pheals integrates two distinct academic engineering pillars:
1. **Computer Vision (AIDA 2154):** A defense-in-depth selfie verification pipeline combining OpenCV **YuNet** face detection, **SFace** 1:1 facial identity matching (cosine similarity `>= 0.363`), a dual-model **MiniFASNetV2 + MiniFASNetV1SE** passive anti-spoofing ensemble (real probability `>= 0.70`), and server-randomized **3D head-pose challenges** (`turn_left`, `turn_right`, `look_up`, `look_down`).
2. **Data Engineering (AIDA 1145):** A hardened **Supabase PostgreSQL + Storage** relational architecture mediated exclusively through a **FastAPI** service-role backend (removing legacy public Data API access), enforcing strict Row-Level Security (RLS), transactional concurrency/idempotency controls, SQL migrations, and `pg_cron` / Render scheduled overdue safety-alert processing.

---

## 2. Quick Navigation — Common & Course-Specific Documentation

| Section | Document | Purpose |
|---|---|---|
| **1. Problem & Solution** | [`docs/01_PROBLEM_AND_SOLUTION.md`](docs/01_PROBLEM_AND_SOLUTION.md) | Problem statement, intended users, decisions, architecture, and scope boundaries |
| **2. Requirements & Map** | [`docs/02_FUNCTIONAL_REQUIREMENTS_AND_CONTRIBUTION_MAP.md`](docs/02_FUNCTIONAL_REQUIREMENTS_AND_CONTRIBUTION_MAP.md) | 12 testable solution functions + distinct AIDA 2154 vs. AIDA 1145 contribution map |
| **3. Common Docs & Data** | [`docs/03_COMMON_DOCS_AND_DATA_SOURCES.md`](docs/03_COMMON_DOCS_AND_DATA_SOURCES.md) | Repo organization, filename conventions, authoritative data/model sources & privacy rules |
| **4A. AIDA 2154 (CV)** | [`docs/aida-2154-computer-vision/AIDA_2154_CV_DELIVERABLES.md`](docs/aida-2154-computer-vision/AIDA_2154_CV_DELIVERABLES.md) | Complete CV pipeline spec, baseline comparison design, failure analysis, ethics & human review |
| **4B. AIDA 1145 (DE)** | [`docs/aida-1145-data-engineering/AIDA_1145_DE_DELIVERABLES.md`](docs/aida-1145-data-engineering/AIDA_1145_DE_DELIVERABLES.md) | Relational schema & ERD, ingestion contracts, RLS hardening, `pg_cron` outbox & negative tests |
| **5. Assessment Rubrics** | [`docs/05_ASSESSMENT_RUBRICS_MAPPING.md`](docs/05_ASSESSMENT_RUBRICS_MAPPING.md) | Evidence mapping against the common project framework, AIDA 2154 (25 checks) & AIDA 1145 rubrics |
| **6. Peer Review** | [`docs/06_PEER_REVIEW_GUIDE_AND_LOG.md`](docs/06_PEER_REVIEW_GUIDE_AND_LOG.md) | In-class review instructions, 10-minute reviewer inspection guide & Review 1 → 2 change log |
| **7. Presentation** | [`docs/07_FINAL_PRESENTATION_AND_DEMO_SCRIPT.md`](docs/07_FINAL_PRESENTATION_AND_DEMO_SCRIPT.md) | Individual demonstration runbook, live trace steps & Q&A defence bank |
| **8. Final Checklist** | [`docs/08_FINAL_SUBMISSION_CHECKLIST.md`](docs/08_FINAL_SUBMISSION_CHECKLIST.md) | Pre-submission verification checklist for GitHub & D2L (Dec 14 deadline) |
| **AI Declaration** | [`docs/AI_USE_STATEMENT.md`](docs/AI_USE_STATEMENT.md) | Transparent AI usage disclosure & manual verification record |

---

## 3. Repository Structure

```text
pheals/
├── README.md
├── backend/
│   ├── app/
│   │   ├── api/
│   │   │   ├── auth.py              # Challenge lifecycle, rate caps (5 fails / 20/hr), state persistence
│   │   │   ├── events.py            # Event CRUD, GIS discovery, ticketing, host cancellation & partial refunds
│   │   │   └── ...                  # Profiles, chats, host follows, notifications, trip safety
│   │   └── services/
│   │       └── liveness.py          # AIDA 2154: YuNet, SFace (0.363), MiniFASNetV2/V1SE (0.70), 3D pose, hardening
│   ├── migrations/                  # AIDA 1145: SQL migrations (host cancellations, RLS policies, pg_cron outbox)
│   ├── eval/                        # Reproducible CV evaluation & DE negative test scripts
│   └── requirements.txt             # Pinned Python dependencies
├── web/                             # React + Vite frontend (verified Vite v8.3.8 production build)
├── mobile/                          # Expo React Native client (tested on Android physical device)
└── docs/
    ├── 01_PROBLEM_AND_SOLUTION.md
    ├── 02_FUNCTIONAL_REQUIREMENTS_AND_CONTRIBUTION_MAP.md
    ├── 03_COMMON_DOCS_AND_DATA_SOURCES.md
    ├── 05_ASSESSMENT_RUBRICS_MAPPING.md
    ├── 06_PEER_REVIEW_GUIDE_AND_LOG.md
    ├── 07_FINAL_PRESENTATION_AND_DEMO_SCRIPT.md
    ├── 08_FINAL_SUBMISSION_CHECKLIST.md
    ├── AI_USE_STATEMENT.md
    ├── aida-2154-computer-vision/
    │   └── AIDA_2154_CV_DELIVERABLES.md
    └── aida-1145-data-engineering/
        └── AIDA_1145_DE_DELIVERABLES.md
```

---

## 4. AIDA 2154 Computer Vision Quickstart

**Key Code & Thresholds:**
- **Vision Service:** `backend/app/services/liveness.py`
- **Verification API & Limits:** `backend/app/api/auth.py`
- **Identity Threshold:** SFace 128-D cosine similarity `>= 0.363`
- **Passive Anti-Spoofing Threshold:** MiniFASNetV2 + MiniFASNetV1SE ensemble real-probability `>= 0.70`
- **Active Liveness Prompts:** Server-randomized 3D head poses (`turn_left`, `turn_right`, `look_up`, `look_down`)
- **Security Controls:** Atomic model loading, unique temporary download filenames, pre-decode image dimension checks (anti-decompression-bomb), `max 5 failed attempts` per challenge, `max 20 verification starts/hour`.

---

## 5. AIDA 1145 Data Engineering Quickstart

**Key Artifacts & Controls:**
- **Database Engine:** Supabase PostgreSQL (`public.users`, `public.verification_challenges`, `public.events`, `public.tickets`, chat/messages, host follows/notifications, safety outbox).
- **Access & Governance:** Legacy public Supabase Data API access disabled; backend connects via service-role credentials; strict Row-Level Security (RLS) enforced on tables and Storage photo buckets.
- **Automated Processing:** `pg_cron` and Render scheduled jobs process overdue 24-hour trip-safety alerts idempotently from the safety outbox.

---

## 6. Local Setup & Verification Commands

### Backend (FastAPI + Computer Vision)
```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt

# Copy and populate environment variables (NEVER commit .env)
# Required: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, STORAGE_BUCKET, JWT_SECRET
uvicorn app.main:app --reload --port 8000
```

### Web Frontend (React + Vite)
```powershell
cd web
npm install
npm run build      # Verified production build (Vite v8.3.8)
npm run dev
```

### Mobile Client (Expo React Native)
```powershell
cd mobile
npm install
npx expo start
```

> **Security Note:** Never commit `.env` files, Supabase service-role keys, or unconsented user photos to Git. All testing uses self-captured consenting test imagery and synthetic/test event data.