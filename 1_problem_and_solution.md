# 1. Problem Definition, Users, Decisions, Solution & Scope

**Project:** Pheals — Local Event Discovery, Ticketing & Personal Safety Platform  
**Author:** Raphael Chukwudi Ani  
**Courses:** AIDA 2154 (Computer Vision) & AIDA 1145 (Data Engineering)

---

## 1.1 Problem Statement

Residents and newcomers in mid-sized communities like Red Deer, Alberta face a two-part trust and coordination gap when discovering local social events online:

1. **Identity & Impersonation Risk (Computer Vision Problem — AIDA 2154):** Conventional social and event apps rely solely on self-uploaded profile pictures. Without verifying that an account holder is a real, physically present person who actually matches their profile photos, bad actors can impersonate hosts or attendees using stolen photos, printed images, or phone-screen replays.
2. **Operational Reliability, Security & Safety-Alert Integrity (Data Engineering Problem — AIDA 1145):** Real-world event platforms fail when data pipelines lack strict schemas, access governance, and transactional guarantees. Unprotected public database APIs risk unauthorized read/edit/delete operations; concurrent verification requests can bypass attempt limits; host event cancellations require accurate partial-refund state transitions; and personal safety check-ins require reliable, idempotent background alerting so overdue safety triggers are neither dropped nor duplicated.

---

## 1.2 Intended Users

| User Persona | Primary Goal | How They Interact with Pheals |
|---|---|---|
| **Local Event Attendees** | Discover safe, interest-aligned local events (`>=75%` affinity) and meet verified peers in person. | Browse GIS event map, complete opt-in selfie liveness verification for a Verified Badge, purchase/cancel tickets, mute/use event chats, activate 24-hour trip-safety alerts. |
| **Event Hosts** | Publish local events, build trusted follower bases, verify attendance, and handle cancellations transparently. | Manage event listings, receive host follows, issue verified ticket check-ins, trigger host cancellations with partial-refund notifications. |
| **Platform Operations / Human Safety Reviewers** | Handle edge-case verification lockouts, audit anomalies, and review flagged impersonation or safety escalations. | Inspect structured verification failure reasons, override legitimate accessibility/lighting lockouts, monitor RLS & outbox health. |

---

## 1.3 Operational Decisions Supported

### AIDA 2154 — Computer Vision Decision
- **Decision:** Binary opt-in profile verification status (`Verified` vs. `Not Verified / Retry Required` vs. `Locked for Human Review`).
- **Evidence Trigger:** Pass only when all three gates succeed simultaneously:
  1. Single face detected and aligned (**YuNet**) with **SFace** 128-D cosine similarity `>= 0.363` against registered profile/gallery photo(s).
  2. **MiniFASNetV2 + MiniFASNetV1SE** passive anti-spoofing ensemble real-face probability `>= 0.70`.
  3. Active 3D head-pose compliance matching the server-randomized challenge (`turn_left`, `turn_right`, `look_up`, `look_down`).

### AIDA 1145 — Data Engineering Decisions
- **Access & Ingestion Decision:** Accept or reject every read/write operation based on strict backend service-role mediation, Row-Level Security (RLS) ownership checks, schema validation, and rate ceilings (`5 failed verification attempts`, `20 starts/hour`).
- **Transactional State Decision:** Commit idempotent ticket state changes, host-cancellation partial refunds, and notification records without orphaned or duplicated rows.
- **Safety Dispatch Decision:** Determine via scheduled `pg_cron` / Render jobs which active 24-hour trip-safety records have crossed their overdue threshold and safely transition their outbox status from `pending` to `dispatched` exactly once.

---

## 1.4 End-to-End Solution Overview

Pheals delivers a unified web (`React + Vite`), mobile (`Expo React Native`), and backend (`FastAPI` deployed on Render) architecture backed by **Supabase PostgreSQL + Supabase Storage**:

- **Discovery & Social Layer:** Interest matching (`>=75%`), Leaflet GIS event map, event creation/host management, host follows, deep-linked notifications, and mutable event group chats (commit `e469ac5`).
- **Biometric Trust Layer (AIDA 2154):** Server-issued challenge state in `public.verification_challenges` paired with real-time inference in `backend/app/services/liveness.py` and hardened intake checks in `backend/app/api/auth.py`.
- **Data Engineering & Safety Layer (AIDA 1145):** Normalized relational tables (`users`, `events`, `tickets`, `verification_challenges`, `chat`, `notifications`, `safety_outbox`), SQL migration scripts, RLS hardening (disabling direct public Data API access), and automated `pg_cron` overdue alert processing.

---

## 1.5 Scope & Boundaries

### In Scope
- Opt-in consumer selfie verification on standard smartphone/laptop cameras (single-face framing).
- Defense against casual presentation attacks (printed photos, phone/tablet screen replays, static photo submission).
- Hardened FastAPI service-role ingestion, Supabase RLS policies, SQL migrations, concurrency protection, and automated outbox safety alerts.
- End-to-end testing across 3 physical devices (Windows PC, Samsung Galaxy A56, secondary mobile device) using consenting self-captured images and synthetic/test event data.

### Explicitly Out of Scope
- Government ID / passport document verification, continuous surveillance, or law-enforcement biometric identification.
- Autonomous permanent account bans based purely on automated CV failure (human review is always required for lockouts/escalations).
- Guaranteed immunity against nation-state / real-time virtual-camera deepfake injection attacks.
- Live production payment processing with real bank cards (ticketing/partial-refund workflows run in test/sandbox state).

---

## 1.6 Observable Success Measures

| Pillar | Observable Success Measure | Target / Verification Rule |
|---|---|---|
| **CV Identity & Anti-Spoofing (AIDA 2154)** | Accurate separation of live genuine users from impostors and screen/print spoofs. | SFace `>= 0.363`, MiniFASNet ensemble `>= 0.70`, 3D pose match; 0% pass rate on casual static/screen replays; documented TAR/FAR/FRR/APCER/BPCER on holdout test set. |
| **CV Hardening (AIDA 2154)** | Safe handling of malformed/concurrent uploads. | Pre-decode dimension checks reject decompression bombs; unique temp filenames prevent collisions; atomic model loading succeeds cleanly. |
| **Data Governance & RLS (AIDA 1145)** | Zero public unauthorized table or storage mutations. | Supabase Advisors RLS checks clean; legacy public Data API blocked; negative tests confirm unauthorized CRUD is denied. |
| **Transactional & Cron Integrity (AIDA 1145)** | Reliable state transitions & zero duplicate safety alerts. | Duplicate/replay requests rejected; `5-fail` & `20/hr` caps hold under concurrency; `pg_cron` safety outbox transitions idempotently. |