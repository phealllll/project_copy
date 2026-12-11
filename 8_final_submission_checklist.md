# 8. Final Submission Checklist (Deadline: December 14, 2026 — 11:59 PM)

**Project:** Pheals  
**Student:** Raphael Chukwudi Ani  
**Repository:** https://github.com/phealllll/pheals  
**Courses:** AIDA 2154 (Computer Vision) & AIDA 1145 (Data Engineering)

---

## A. Shared Common Documents & Repository Hygiene
- [ ] Copy all files from this documentation bundle into the `pheals` repository (`README.md` at root + `docs/` folder) and push to `main`.
- [ ] Verify `README.md` links resolve cleanly on GitHub (no broken relative links).
- [ ] Confirm `.gitignore` excludes `.env`, `.venv/`, `node_modules/`, temporary downloaded selfies, and local secrets.
- [ ] Scan commit history to verify zero exposed `SUPABASE_SERVICE_ROLE_KEY`, database passwords, or unconsented user photos.
- [ ] Confirm lecturer **Jomis** has accepted GitHub collaborator access and can view the repository.
- [ ] Link `https://github.com/phealllll/pheals` in your assigned course workspace (`aida-final-project-raphael-ani` / D2L submission notes).

---

## B. AIDA 2154 (Computer Vision) — Specific Evidence Checklist
- [ ] `backend/app/services/liveness.py` and `backend/app/api/auth.py` committed with latest hardening (atomic model loading, unique temp filenames, pre-decode dimension checks, P2 concurrency fix).
- [ ] Commit standalone evaluation script (`backend/eval/evaluate_cv.py`) that runs **both** the simple identity-only baseline (YuNet + SFace `0.363`) and the full pipeline (+ MiniFASNetV2/V1SE `0.70` + 3D pose) on the same locked holdout batch.
- [ ] Replace `[RUN & FILL]` placeholders in `docs/aida-2154-computer-vision/AIDA_2154_CV_DELIVERABLES.md` with exact measured TAR, FAR, FRR, APCER, BPCER, and threshold sweep (`0.250 / 0.363 / 0.500 / 0.750`) outputs.
- [ ] Commit a brief holdout dataset manifest (counts of genuine, impostor, screen-spoof, print-spoof, and pose samples — no unconsented faces) inside `docs/aida-2154-computer-vision/`.
- [ ] Confirm `docs/AI_USE_STATEMENT.md` is committed and linked in `README.md`.

---

## C. AIDA 1145 (Data Engineering) — Specific Evidence Checklist
- [ ] Confirm all SQL migration scripts (schema, host cancellations & partial refunds, RLS policies, `pg_cron` safety outbox) are committed under `backend/migrations/`.
- [ ] Open Supabase Dashboard → **Advisors** tab and verify zero critical RLS / public table exposure errors remain; save a sanitized screenshot or verification note in `docs/aida-1145-data-engineering/`.
- [ ] Save reproducible console/SQL outputs for negative tests (`DE-T01` through `DE-T07`: unauthorized RLS denial, duplicate/replay rejection, malformed upload rejection, concurrent attempt cap, idempotent `pg_cron` double-run) in `docs/aida-1145-data-engineering/`.
- [ ] Verify the Mermaid ERD in `docs/aida-1145-data-engineering/AIDA_1145_DE_DELIVERABLES.md` renders cleanly on GitHub (optionally also export a PNG).

---

## D. Peer Review & Presentation Deliverables (D2L)
- [ ] Verify Peer Review 1 (`ReviewerFirstName_ReviewerLastName_Review1.docx`) submitted to the Review 1 D2L folder.
- [ ] Update reviewer name if needed and submit Peer Review 2 (`ReviewerFirstName_ReviewerLastName_Review2.docx`) to the Review 2 D2L folder.
- [ ] Run one full 8-minute dry run of `docs/07_FINAL_PRESENTATION_AND_DEMO_SCRIPT.md` before your individual demonstration slot.