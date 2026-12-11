# 7. Final Project Presentation & Individual Demonstration Script

**Presenter:** Raphael Chukwudi Ani  
**Project:** Pheals (AIDA 2154 Computer Vision & AIDA 1145 Data Engineering)  
**Target Length:** 8–10 minutes live demo + Q&A defence

---

## 7.1 Pre-Demo Setup Checklist (5 Minutes Before Presenting)
- [ ] Open `https://github.com/phealllll/pheals` in browser tab 1 (ready to show `README.md`, `liveness.py`, `auth.py`, and `docs/`).
- [ ] Open running Pheals web client (`Vite`) in tab 2 + have mobile Expo build ready on phone (or screen mirrored) if demonstrating multi-device flow.
- [ ] Open Supabase dashboard (table view + Advisors RLS status) in tab 3 — **ensure no secret keys are visible on screen**.
- [ ] Have one phone/printed spoof image ready to demonstrate anti-spoofing rejection live (or saved screenshot/video backup if lighting/Wi-Fi hiccups).

---

## 7.2 Time-Boxed Live Demonstration Runbook

### Minute 0:00–1:30 — Problem, Users & Solution Scope
- **Say:** "Hi, I'm Raphael Ani presenting **Pheals**, a local social event discovery, ticketing, and personal safety platform built for Red Deer, Alberta. Meeting strangers from local event apps creates two engineering challenges: verifying that a user is a real person matching their profile (**AIDA 2154 Computer Vision**), and protecting user data, ticketing/refund transactions, and 24-hour trip-safety alerts reliably (**AIDA 1145 Data Engineering**)."
- **Show:** Event discovery GIS map, `>=75%` interest matching, host follows/notifications, and Verified Profile Badge UI.

### Minute 1:30–4:30 — AIDA 2154 Computer Vision Deep Dive & Live Trace
- **Show `backend/app/api/auth.py` & `backend/app/services/liveness.py`:**
  1. Walk through one verification attempt: challenge creation (`public.verification_challenges`, server-randomized 3D pose prompt, `20 starts/hr` & `5-failure` cap).
  2. Highlight security hardening: pre-decode image dimension checks (blocking decompression bombs), unique temp filenames for Supabase downloads, atomic model loading.
  3. Explain the 3-gate vision pipeline: **YuNet** face detection/alignment → **SFace** 128-D cosine similarity (`>= 0.363`) → **MiniFASNetV2 + MiniFASNetV1SE** passive anti-spoofing ensemble (`>= 0.70`) + active **3D head-pose** check.
- **Explain Baseline vs. Full Pipeline:** "An identity-only baseline (YuNet + SFace at `0.363`) matches faces well, but is trivially bypassed by holding a phone screen showing someone's avatar. Layering MiniFASNetV2/V1SE and 3D head-pose prompts shuts down casual screen/print replays while keeping the exact same identity gate."
- **Highlight Limitations & Human Review:** "Dim lighting, glasses glare, or extreme head turns can cause false rejections, and users with limited neck mobility shouldn't be locked out permanently. So verification is opt-in, raw selfies aren't exposed publicly, and hitting the 5-failure cap offers avatar refresh or human support override—never an automatic ban."

### Minute 4:30–7:30 — AIDA 1145 Data Engineering Deep Dive & Governance
- **Show `docs/aida-1145-data-engineering/AIDA_1145_DE_DELIVERABLES.md` (ERD) & `backend/migrations/`:**
  1. Walk through table grains (`users`, `verification_challenges`, `events`, `tickets`, `chats`, `host_follows`, `notifications`, `safety_outbox`).
  2. Explain **RLS & Security Remediation:** Show how legacy public Supabase Data API access was removed in favor of authenticated FastAPI service-role mediation + strict ownership RLS policies on tables and Storage photo buckets.
  3. Explain **Transactional Idempotency & Automation:** Host cancellation + partial-refund ledger migrations, P2 concurrency hardening on the 5-failure verification counter, and `pg_cron` overdue trip-safety outbox processing so alerts trigger once without duplicates.
- **Show Negative Test Evidence:** Summarize unauthorized RLS denial, duplicate/replay rejection, malformed payload rejection, and repeated `pg_cron` sweep idempotency.

### Minute 7:30–8:30 — Cross-Course Connection & Closing
- **Say:** "AIDA 2154 and AIDA 1145 reinforce each other cleanly without overlapping credit: Vision owns the biometric models, thresholds, spoof evaluation, and ethics; Data Engineering owns the relational schema, RLS security boundary, atomic state transitions, and `pg_cron` safety pipeline."

---

## 7.3 Anticipated Instructor Q&A Defence Bank

1. **Q: Why use both MiniFASNetV2 and MiniFASNetV1SE instead of just one anti-spoofing model?**  
   *A:* Ensembling two architectures operating on different ROI scales reduces single-model false positives on screen reflections and paper textures, producing a more stable real-face probability around the `0.70` operating threshold.
2. **Q: Why `0.363` for SFace cosine similarity?**  
   *A:* `0.363` is the standard OpenCV Zoo SFace benchmark operating point balancing True Acceptance Rate against impostor False Acceptance Rate; we evaluate sensitivity across `0.250`, `0.363`, `0.500`, and `0.750` to verify it fits consumer webcam/phone variance without excessive false rejections.
3. **Q: Couldn't an attacker still fool this with a sophisticated real-time deepfake virtual camera?**  
   *A:* Yes—and we explicitly document that as a boundary limitation. Pheals stops casual photo/screen replays and deters opportunistic impersonation, which is why it is scoped strictly as an opt-in social trust badge paired with 24-hour trip safety and human moderation, not legal ID proofing.
4. **Q: What happens if a user cannot physically turn their head for the 3D pose check?**  
   *A:* They are never permanently banned. Reaching the 5-failure ceiling routes legitimate accessibility or hardware edge cases to manual human review/override.
5. **Q: Why disable Supabase's direct public Data API if RLS is already enabled?**  
   *A:* Defense-in-depth. Routing writes through FastAPI's service-role layer enforces server-side rate limits (`20 starts/hr`, `5 fails`), pre-decode image checks, atomic multi-table refund transactions, and business rules that pure SQL RLS alone cannot express cleanly—while RLS ensures even a misconfigured anon key cannot read or mutate protected rows.
6. **Q: How do you prevent `pg_cron` from spamming duplicate overdue trip-safety alerts?**  
   *A:* The outbox query filters strictly on `status = 'active' AND due_at <= now()` and atomically transitions the row to `dispatched` with a `dispatched_at` timestamp, making repeated cron executions idempotent.
7. **Q: What was the hardest bug you caught during development?**  
   *A:* Two concrete ones: (1) P2 race conditions in `auth.py` where concurrent requests could race the 5-failure verification cap or spawn duplicate active challenges, and (2) Supabase Advisors flagging unprotected table exposure before we hardened RLS and retired legacy Data API paths.
8. **Q: Where do you draw the line between AIDA 2154 work and AIDA 1145 work?**  
   *A:* AIDA 2154 owns `liveness.py`, vision preprocessing/models/thresholds, baseline vs. full CV metrics, failure analysis, and biometric ethics. AIDA 1145 owns the Supabase relational schema/ERD, SQL migrations, RLS/storage governance, service-role ingestion contracts, idempotent refunds, and `pg_cron` safety outbox.