# 6. Peer Review Guide, Reviewer Inspection Map & Progress Log

**Project:** Pheals  
**Project Owner:** Raphael Chukwudi Ani  
**Repository:** https://github.com/phealllll/pheals

---

## 6.1 In-Class Peer Review Rules Summary (AIDA 2154 & Shared Framework)

- **Template:** Use the official fillable Word template (`AIDA-2154-Computer-Vision-Reusable-Fillable-Peer-Review.docx`).
- **Status Scale:**
  - `Yes` = `100%` (fully demonstrated with evidence).
  - `No` = `0%`, `25%`, `50%`, or `75%` (examined, incomplete or meaningful gaps remain).
  - `Not observed` / `N/A` = leave percentage blank and explain why; never count inaccessible work as missing.
- **Two-Stage Schedule:**
  - **Review 1 (Nov 24):** Enter status & percentage in `Current review %`; leave `Review 1 %` and `Change` blank. Submit as `ReviewerFirstName_ReviewerLastName_Review1.docx`.
  - **Review 2 (Dec 3 / Final Update):** Transfer Review 1 percentages into `Review 1 %`, update `Status now` and `Current review %`, and calculate `Change = Current - Review 1` in percentage points (`pp`). Submit as `ReviewerFirstName_ReviewerLastName_Review2.docx`.

---

## 6.2 10-Minute Peer Reviewer Inspection Map for Pheals

If you are peer-reviewing **Pheals**, inspect these exact files in order:
1. **`README.md`** — Project overview, thresholds, setup commands, and navigation (Checks 20, 22).
2. **`docs/01_PROBLEM_AND_SOLUTION.md` & `docs/02_FUNCTIONAL_REQUIREMENTS_AND_CONTRIBUTION_MAP.md`** — Problem, users, decision, 12 testable functions, and AIDA 2154 vs. AIDA 1145 contribution map (Checks 1, 2, 24, 25).
3. **`backend/app/services/liveness.py`** — Inspect YuNet face detection, SFace `0.363` cosine similarity, MiniFASNetV2/MiniFASNetV1SE `0.70` ensemble, 3D pose check, atomic model loading, unique temp files, and pre-decode dimension guards (Checks 6, 7, 13, 17).
4. **`backend/app/api/auth.py`** — Inspect challenge creation in `public.verification_challenges`, `5-failure` cap, `20 starts/hour` rate limit, and `public.users` verified update (Checks 7, 8, 15, 17).
5. **`docs/aida-2154-computer-vision/AIDA_2154_CV_DELIVERABLES.md`** — Inspect image/label authority, identity-only baseline vs. full pipeline design, failure analysis, privacy, and human review rules (Checks 3–5, 9–10, 12, 14–19).
6. **`docs/AI_USE_STATEMENT.md`** — Inspect AI usage disclosure and verification record (Check 21).

---

## 6.3 Progress Change Log (Review 1 → Review 2 → Pre-Final Submission)

| Milestone | Date | Key Evidence & Changes | Checks Advanced |
|---|---|---|---|
| **Review 1 (Baseline)** | Nov 24, 2026 | Initial architecture, early CV prototype, Supabase project setup, problem framing. Avg completion ~36%. | Checks 1–25 baseline established |
| **Review 2 (Working Build)** | Dec 11, 2026 | Full YuNet + SFace (`0.363`) + MiniFASNetV2/V1SE (`0.70`) + 3D pose pipeline in `liveness.py`; rate/attempt caps in `auth.py`; hardening (atomic loading, unique temp files, pre-decode bomb check); RLS & host-cancellation migrations; `pg_cron` safety outbox; commit `e469ac5` (host follows, notifications, chat muting, Vite v8.3.8 build); multi-device tests. Avg completion ~92%. | Checks 1–4, 6–8, 11, 13, 15–19, 23–25 reached 100% (`+25` to `+75 pp`) |
| **Pre-Final Polish** | Target: Dec 13–14, 2026 | Commit full `docs/` bundle, run & archive `evaluate_cv.py` holdout metrics/baseline comparison, save RLS Advisor & negative-test logs, finalize `auth.py` P2 atomic concurrency patch. | Closes remaining gaps on Checks 5, 9, 10, 12, 14, 20, 21, 22 |