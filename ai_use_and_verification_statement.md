# AI-Use and Verification Statement

**Project:** Pheals (AIDA 2154 Computer Vision & AIDA 1145 Data Engineering)  
**Author:** Raphael Chukwudi Ani  
**Date:** December 11, 2026

---

## 1. Statement of Philosophy & Scope of AI Use

AI coding and writing assistants (including Gemini) were used strictly as **assistive engineering, debugging, code-review, and documentation-structuring tools**. All architectural decisions, problem framing, repository integration, database migrations, model selection, testing, and final submission accountability belong solely to the student.

---

## 2. Specific Ways AI Was Used

| Area | How AI Assisted | What Remained Student-Driven |
|---|---|---|
| **Computer Vision (AIDA 2154)** | Reviewing `backend/app/services/liveness.py` and `backend/app/api/auth.py` for edge cases; diagnosing P2 concurrency race conditions on the 5-failure verification cap; hardening suggestions (atomic model loading, unique temp filenames, pre-decode image dimension checks). | Selecting the YuNet + SFace + MiniFASNetV2/V1SE + 3D head-pose design, testing across 3 physical devices, verifying real-world spoof/lighting failures, and defining human override boundaries. |
| **Data Engineering (AIDA 1145)** | Assisting with SQL syntax checks for Supabase RLS hardening migrations, host-cancellation/partial-refund logic, and `pg_cron` safety outbox scheduling. | Designing the Pheals schema, managing Supabase project configuration and Advisors remediation, running migrations, and validating negative access tests. |
| **Frontend / Full-Stack Debugging** | Troubleshooting React/Vite import/CORS errors, Expo mobile bundling issues, and Leaflet map tile/coordinate rendering. | Implementing UI flows, verifying builds locally, and testing end-to-end across web and physical mobile devices. |
| **Documentation** | Structuring shared project documents, formatting Markdown tables/ERDs, and auditing coverage against the AIDA 2154 & AIDA 1145 checklists. | Supplying all project facts, verifying every file path/threshold/commit claim against the live repo, and completing final quantitative test runs. |

---

## 3. Independent Student Verification Protocol

Every AI-assisted code change or technical suggestion was verified before acceptance through:
1. **Local Execution & Build Checks:** Running backend FastAPI endpoints in an isolated Python `.venv` and verifying clean frontend production builds (`Vite v8.3.8`, commit `e469ac5`).
2. **Multi-Device Live Testing:** Testing registration, event flows, chat muting, host follows, notifications, and live selfie liveness verification across three physical devices (Windows PC, Samsung Galaxy A56, and secondary mobile device).
3. **Security & Database Audits:** Reviewing Supabase Advisors RLS alerts, testing legacy Data API access denial, and inspecting database state changes in `public.verification_challenges`, `public.users`, `public.events`, and `public.tickets`.
4. **Manual Code & Accuracy Review:** Reading every modified function line-by-line to confirm no hallucinated imports, unverified metrics, or leaked credentials entered the repository.