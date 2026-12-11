# 3. Common Documents, Repository Organization & Data-Source Guidance

**Project:** Pheals  
**Author:** Raphael Chukwudi Ani  
**Repository:** https://github.com/phealllll/pheals

---

## 3.1 Repository Organization Standard

The repository is organized so that any instructor or peer reviewer can locate shared project declarations, AIDA 2154 Computer Vision evidence, and AIDA 1145 Data Engineering evidence within two clicks from `README.md`:

```text
pheals/
├── README.md                                  # Entry point, setup, CV & DE quickstarts
├── .gitignore                                 # Blocks .env, .venv, temp selfies, secrets, node_modules
├── backend/
│   ├── app/api/                               # FastAPI route handlers (auth.py, events.py, etc.)
│   ├── app/services/liveness.py               # AIDA 2154 CV inference & hardening module
│   ├── migrations/                            # AIDA 1145 SQL schema, RLS & pg_cron migrations
│   ├── eval/                                  # Reproducible CV & DE test scripts + saved outputs
│   └── requirements.txt                       # Pinned backend dependencies
├── web/                                       # React + Vite frontend
├── mobile/                                    # Expo React Native client
└── docs/
    ├── 01_PROBLEM_AND_SOLUTION.md             # Shared: Problem, user, decision, scope
    ├── 02_FUNCTIONAL_REQUIREMENTS_AND_CONTRIBUTION_MAP.md  # Shared: >=10 functions + course map
    ├── 03_COMMON_DOCS_AND_DATA_SOURCES.md     # Shared: Repo org, filenames & data authority
    ├── 05_ASSESSMENT_RUBRICS_MAPPING.md       # Shared: Rubric self-audit (2154 + 1145)
    ├── 06_PEER_REVIEW_GUIDE_AND_LOG.md        # Shared: Peer review instructions & change log
    ├── 07_FINAL_PRESENTATION_AND_DEMO_SCRIPT.md # Shared: Individual demo script & defence Q&A
    ├── 08_FINAL_SUBMISSION_CHECKLIST.md       # Shared: Final Dec 14 submission checklist
    ├── AI_USE_STATEMENT.md                    # Shared: AI-use & verification declaration
    ├── aida-2154-computer-vision/             # Course-specific CV deliverables & evaluation outputs
    └── aida-1145-data-engineering/            # Course-specific DE deliverables, ERD & negative test logs
```

---

## 3.2 Shared Filenames & Submission Conventions

| Artifact Type | Filename Standard | Destination |
|---|---|---|
| **Root Project Entry** | `README.md` | Repository root |
| **Shared Project Docs** | `docs/01_*.md` through `docs/08_*.md` + `docs/AI_USE_STATEMENT.md` | GitHub repo (`docs/`) |
| **AIDA 2154 Peer Review 1** | `ReviewerFirstName_ReviewerLastName_Review1.docx` | D2L Review 1 folder |
| **AIDA 2154 Peer Review 2** | `ReviewerFirstName_ReviewerLastName_Review2.docx` | D2L Review 2 folder |
| **Course-Specific Reports** | `docs/aida-2154-computer-vision/AIDA_2154_CV_DELIVERABLES.md`<br>`docs/aida-1145-data-engineering/AIDA_1145_DE_DELIVERABLES.md` | GitHub repo (linked from `README.md`) |

---

## 3.3 Authoritative Data-Source & Model Register

### A. Visual Data & Pretrained Weights (AIDA 2154)

| Source | Type | Origin & Permitted Use | Storage / Commit Policy |
|---|---|---|---|
| **Self-Captured Test Imagery** | Runtime & evaluation photos (genuine live, impostor pairs, phone-screen & print spoofs, 3D pose frames) | Captured directly by the project author across 3 physical devices (Windows PC webcam, Samsung Galaxy A56, secondary test device) with full self-consent. **Zero scraped third-party faces.** | Private during runtime (Supabase authenticated Storage; unique temp files deleted post-inference). Only explicitly sanitized, consenting sample fixtures (or anonymized metric outputs) are committed to `docs/aida-2154-computer-vision/`. |
| **OpenCV Zoo — YuNet** (`face_detection_yunet`) | Pretrained ONNX face detector | OpenCV Zoo open-source model repository (MIT License). Permitted for educational and application use. | Loaded atomically in `backend/app/services/liveness.py`; weight source & checksum documented (not duplicated unnecessarily in Git if downloaded via script). |
| **OpenCV Zoo — SFace** (`face_recognition_sface`) | Pretrained ONNX 128-D face recognizer | OpenCV Zoo open-source model repository (Apache 2.0 License). Standard benchmark cosine threshold `0.363`. | Loaded atomically in `liveness.py`. |
| **Silent-Face-Anti-Spoofing (`MiniFASNetV2`, `MiniFASNetV1SE`)** | Pretrained passive anti-spoofing classifiers | Open-source Silent-Face-Anti-Spoofing repository (Apache 2.0 License). Ensembled at `>= 0.70` real probability. | Loaded atomically in `liveness.py`. |

### B. Structured & Operational Data (AIDA 1145)

| Source | Type | Origin & Permitted Use | Storage / Commit Policy |
|---|---|---|---|
| **Synthetic & Test Account/Event Records** | Users, Red Deer geocoded events, ticket orders, cancellations/partial refunds, chat messages, notifications | Generated during local & multi-device development testing using synthetic test identities and Red Deer public venue coordinates. | Stored in development Supabase PostgreSQL instance; SQL migration DDL and sanitized seed fixtures committed to `backend/migrations/`. |
| **Verification Challenge & Safety Outbox Logs** | `public.verification_challenges`, `public.safety_outbox`, `pg_cron` run logs | Generated automatically by FastAPI endpoints and `pg_cron` scheduled jobs during testing. | Schema DDL and sanitized negative-test verification logs committed; **no production secrets, JWTs, or user PII committed**. |

---

## 3.4 Data Privacy, Secret Hygiene & Prohibited Commits

1. **Zero Secrets in Git:** `.env`, `SUPABASE_SERVICE_ROLE_KEY`, database passwords, SMTP/email credentials, and JWT secrets must remain strictly git-ignored.
2. **Zero Unconsented Biometrics:** No images of classmates, strangers, or scraped social media profiles may ever be used for testing or committed to the repository.
3. **Ephemeral Selfie Processing:** Challenge frames downloaded for OpenCV inference use unique temporary filenames and are deleted immediately after inference completes; raw verification selfies are never exposed in public buckets or public profile endpoints.