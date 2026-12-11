# 5. Assessment Rubrics & Evidence Mapping

**Project:** Pheals  
**Author:** Raphael Chukwudi Ani  
**Courses:** AIDA 2154 (Computer Vision) & AIDA 1145 (Data Engineering)

---

## 5.1 Common Project Framework Mapping

| Framework Criterion | Pheals Evidence | File Location | Status |
|---|---|---|---|
| Problem, user, decision, solution & scope clearly defined | Full Red Deer social safety/trust framing with explicit in-scope/out-of-scope boundaries. | `docs/01_PROBLEM_AND_SOLUTION.md` | **Complete** |
| >=10 testable solution functions recorded with tests & evidence | 12 functions (`FR-01` to `FR-12`) with positive & negative test cases. | `docs/02_FUNCTIONAL_REQUIREMENTS_AND_CONTRIBUTION_MAP.md` | **Complete** |
| Distinct course contribution map (no double counting) | Explicit separation of AIDA 2154 (CV inference/evaluation/ethics) vs. AIDA 1145 (schema/RLS/ingestion/cron). | `docs/02_FUNCTIONAL_REQUIREMENTS_AND_CONTRIBUTION_MAP.md` | **Complete** |
| Organized repository, data authority & AI-use declaration | Standardized `docs/` layout, data/model register, and verification-backed AI statement. | `README.md`, `docs/03_*.md`, `docs/AI_USE_STATEMENT.md` | **Complete** |

---

## 5.2 AIDA 2154 (Computer Vision) — 25-Check Rubric Self-Audit

| Rubric Domain | Checks | Current Status | Primary Evidence | Action Needed to Hit 100% |
|---|---|---|---|---|
| **Vision Problem & Intended Use** | Checks 1–2 | **100% (Yes)** | `docs/01_PROBLEM_AND_SOLUTION.md`, `liveness.py`, `auth.py` | None — thresholds (`0.363`, `0.70`) & boundaries documented. |
| **Image & Label Authority** | Checks 3–4 (100%), Check 5 (75%) | **Mostly Complete** | `docs/03_*.md`, `AIDA_2154_CV_DELIVERABLES.md` | Commit frozen sample-count manifest for holdout test batch (Check 5). |
| **Image Prep & Implementation** | Checks 6–8 | **100% (Yes)** | `liveness.py`, `auth.py`, Vite v8.3.8 build (commit `e469ac5`) | None — live multi-device workflow operational. |
| **Baseline & Reproducibility** | Checks 9–10 (75%), Check 11 (100%) | **Mostly Complete** | `requirements.txt`, `AIDA_2154_CV_DELIVERABLES.md` | Commit standalone `backend/eval/evaluate_cv.py` + saved baseline vs. full metrics table (Checks 9–10). |
| **Evaluation Design & Leakage** | Check 12 (75%), Check 13 (100%) | **Mostly Complete** | Cross-session/device protocol, server-randomized pose tokens | Commit locked calibration vs. holdout split manifest (Check 12). |
| **Metrics & Failure Analysis** | Check 14 (75%), Check 15 (100%) | **Mostly Complete** | Lighting/blur/pose/P2-race/bomb failure analysis documented | Export final TAR/FAR/FRR/APCER/BPCER & threshold sweep numbers into `AIDA_2154_CV_DELIVERABLES.md` (Check 14). |
| **Limitations, Privacy & Human Review** | Checks 16–19 | **100% (Yes)** | `AIDA_2154_CV_DELIVERABLES.md` Sections 5–6 | None — opt-in, temp-file deletion, and human override triggers documented. |
| **Release Package & Declarations** | Checks 20–22 | **Ready to Commit** | `README.md`, `docs/AI_USE_STATEMENT.md`, `docs/aida-2154-computer-vision/` | Commit this documentation bundle + evaluation outputs to GitHub before Dec 14. |
| **Demo & Shared Project Evidence** | Checks 23–25 | **100% (Yes)** | `docs/02_*.md`, `docs/07_*.md` | Deliver individual live demonstration using the Section 7 runbook. |

---

## 5.3 AIDA 1145 (Data Engineering) — Rubric Self-Audit

| Rubric Criterion | Primary Evidence | Current Status | Action Needed Before Dec 14 |
|---|---|---|---|
| **Schema Design, Grain & ERD** | `AIDA_1145_DE_DELIVERABLES.md` Section 2 (8 core tables, grains, PK/FKs, Mermaid ERD). | **Complete** | Export static PNG of ERD (optional visual polish) into `docs/aida-1145-data-engineering/`. |
| **Ingestion Contracts & Hardening** | FastAPI service-role layer, Pydantic validation, pre-decode guards, `auth.py` rate limits. | **Complete** | Verify P2 atomic concurrency fix in `auth.py` is committed and tested. |
| **Security & RLS Governance** | Supabase RLS SQL migrations, legacy public Data API removal, Storage bucket policies. | **Complete / Verify** | Save screenshot/log showing Supabase Advisors RLS alerts resolved (`DE-T02`). |
| **Idempotency & Automated Pipelines** | Host cancellation / partial-refund migration + `pg_cron` overdue trip-safety outbox. | **Complete** | Save terminal/SQL output from `DE-T03` and `DE-T06` in `docs/aida-1145-data-engineering/test_outputs/`. |
| **Negative Testing & Reproducibility** | 7-case validation & negative test matrix (`DE-T01` to `DE-T07`) + pinned setup in `README.md`. | **Mostly Complete** | Commit raw negative-test console outputs so reviewers can verify without running DB migrations. |