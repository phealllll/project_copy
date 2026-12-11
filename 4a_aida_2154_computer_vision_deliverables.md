# AIDA 2154 — Computer Vision Deliverables: Pheals Selfie Liveness & Identity Verification

**Student:** Raphael Chukwudi Ani  
**Course:** AIDA 2154 — Computer Vision  
**Repository:** https://github.com/phealllll/pheals  
**Primary Vision Files:** `backend/app/services/liveness.py`, `backend/app/api/auth.py`

---

## 1. Vision Problem, Intended User, Boundaries & Observable Success

- **Visual Task:** Dual-stage opt-in biometric selfie verification combining:
  1. **1:1 Facial Identity Matching:** Verify that a live camera frame matches the user's enrolled profile avatar / gallery photo(s).
  2. **Presentation-Attack Detection (Anti-Spoofing & Liveness):** Verify that the camera input comes from a live, physically present human rather than a printed photograph or smartphone/monitor screen replay.
- **Intended Users:** Local Red Deer event attendees and event hosts on Pheals seeking higher confidence before meeting in person.
- **Operational Decision:**
  - `PASS`: Grant the Verified Profile Badge in `public.users`.
  - `SOFT FAIL (Retry)`: Return actionable failure feedback (e.g., poor lighting, pose mismatch, low similarity) while below the 5-failure ceiling.
  - `HARD FAIL (Lockout / Human Review)`: Lock the verification challenge at 5 failed attempts and direct legitimate edge cases to profile photo update or human support review.
- **Boundaries:** Single-face framing; consumer smartphone/webcam lighting; opt-in social trust only (never government ID proofing, continuous surveillance, or autonomous permanent account bans).
- **Observable Success Thresholds (Encoded in `liveness.py`):**
  - **SFace 128-D Cosine Similarity:** `>= 0.363`
  - **MiniFASNetV2 + MiniFASNetV1SE Ensemble Real-Face Probability:** `>= 0.70`
  - **Active 3D Head-Pose Compliance:** Matches server-randomized prompt (`turn_left`, `turn_right`, `look_up`, `look_down`)
  - **Operational Abuse Ceilings (`auth.py`):** `max 5 failed attempts` per challenge; `max 20 verification session starts/hour`.

---

## 2. Image & Label Authority

### 2.1 Image Sources & Permitted Use
- **Runtime Images:** Uploaded strictly by consenting Pheals users (reference profile/gallery photos in authenticated Supabase Storage) and captured live during opt-in verification via web/mobile camera.
- **Evaluation Images:** Self-captured across 3 physical devices (Windows PC webcam, Samsung Galaxy A56, secondary mobile device). Zero scraped or third-party unconsented images are used.
- **Pretrained Models:** OpenCV Zoo **YuNet** (MIT) and **SFace** (Apache 2.0); Silent-Face-Anti-Spoofing **MiniFASNetV2** & **MiniFASNetV1SE** (Apache 2.0).

### 2.2 Label Definitions & Acquisition
| Signal | Label Values | How Ground-Truth Labels Are Obtained |
|---|---|---|
| **Identity Match** | `same_person`, `different_person` | Controlled pairing of consenting test accounts against matching vs. impostor enrolled profile photos. |
| **Passive Liveness** | `live_real`, `spoof_screen`, `spoof_print` | Controlled capture of live human face vs. photo displayed on a phone/laptop screen or printed on paper held to the camera. |
| **Active 3D Pose** | `turn_left`, `turn_right`, `look_up`, `look_down`, `invalid_pose` | Derived directly from the server-issued challenge token stored in `public.verification_challenges` and verified during capture. |

### 2.3 Known Data Limitations
- Small self-collected test sample size limits statistical confidence across broad demographics.
- Indoor Red Deer winter lighting (overhead warm LEDs, window backlighting), camera lens/compression variance across devices, glasses/winter hats, and heavily filtered profile avatars can depress match and liveness scores.
- Pretrained SFace and MiniFASNet weights may carry demographic accuracy variance inherited from their upstream training datasets.

---

## 3. Image Preparation, Vision Method & Security Hardening

### 3.1 Traceable Processing Pipeline (`backend/app/services/liveness.py` & `auth.py`)
1. **Challenge Creation (`auth.py`):** Verify rate limits (`20 starts/hr`, `< 5 failures`), generate server-randomized 3D pose token, persist row in `public.verification_challenges`.
2. **Pre-Decode Security Guard (`liveness.py`):** Inspect uploaded image dimensions/headers *before* full pixel decoding to block decompression bombs and memory exhaustion attacks.
3. **Isolated Storage Handling:** Download the user's reference profile photo from Supabase Storage to a **unique temporary filename** (eliminating cross-request race/overwrite bugs) and guarantee cleanup in a `finally` block.
4. **Atomic Model Loading:** Load YuNet, SFace, MiniFASNetV2, and MiniFASNetV1SE atomically to prevent partially initialized global model instances under concurrent FastAPI requests.
5. **Face Detection & Alignment (YuNet):** Detect faces, enforce single-face validation, and extract 5 facial landmarks for geometric alignment prior to SFace embedding extraction.
6. **1:1 Identity Matching (SFace):** Compute normalized 128-D embeddings for reference and live faces; compute cosine similarity and gate at `>= 0.363`.
7. **Passive Anti-Spoofing Ensemble (MiniFASNetV2 + MiniFASNetV1SE):** Extract scale-specific ROI crops around the detected bounding box, run both networks, fuse real-class probabilities, and gate at `>= 0.70`.
8. **Active 3D Head-Pose Verification:** Validate facial landmark geometry / yaw-pitch displacement against the server-assigned pose direction (`turn_left`, `turn_right`, `look_up`, `look_down`).
9. **Structured Output & State Update:** Return `{passed, cosine_similarity, liveness_probability, pose_passed, failure_reason}` and update `public.verification_challenges` + `public.users`.

---

## 4. Simple Baseline vs. Chosen Method & Evaluation Design

### 4.1 Baseline Definition
- **Simple Baseline (Identity-Only):** Single-frame **YuNet** face detection + **SFace** cosine similarity (`>= 0.363`) with **no** MiniFASNet anti-spoofing and **no** active 3D head-pose challenge.
- **Chosen Full Pipeline (Defense-in-Depth):** **YuNet** + **SFace** (`>= 0.363`) + **MiniFASNetV2/MiniFASNetV1SE** ensemble (`>= 0.70`) + server-randomized **3D head-pose** prompt.
- **Why This Baseline Matters:** Both methods share identical input frames and the identical `0.363` identity gate. Comparing them isolates the exact security gain (reduction in Attack Presentation Classification Error Rate, **APCER**) versus usability cost (change in Bona Fide Presentation Classification Error Rate, **BPCER** / False Rejection Rate, **FRR**).

### 4.2 Split Strategy & Leakage Controls
- **Split Design:** Because Pheals uses pretrained frozen weights without gradient fine-tuning, no custom training split is needed. Instead, self-captured evaluation sessions are split strictly into:
  1. **Calibration Split (Validation):** Used only to verify practical threshold behavior around SFace `0.363` and MiniFASNet `0.70`.
  2. **Frozen Holdout Test Split:** Untouched sessions used strictly for final side-by-side baseline vs. full-pipeline reporting.
- **Leakage Controls:**
  - Reference profile avatars are enrolled from separate capture sessions/lighting conditions than live verification frames (zero same-session frame reuse).
  - Test sessions span 3 distinct physical devices to prevent single-camera overfitting.
  - Server-randomized pose tokens and unique temp filenames prevent cross-request or replay leakage.

### 4.3 Metrics & Evaluation Results Template

> **Instructor / Pre-Submission Note:** Run your frozen holdout evaluation script (`backend/eval/evaluate_cv.py`) on your documented local test batch and paste the exact measured numbers into the `[RUN & FILL]` cells below before the December 14 submission. Never fabricate metrics.

#### Table A — Side-by-Side Baseline vs. Full Pipeline (Frozen Holdout Batch)
| Metric | Definition | Simple Baseline (YuNet + SFace Only) | Full Pheals Pipeline (+ MiniFASNet Ensemble + 3D Pose) | Interpretation |
|---|---|---|---|---|
| **TAR (Genuine Live Pass %)** | True Acceptance Rate on live genuine users | `[RUN & FILL %]` | `[RUN & FILL %]` | High usability for legitimate attendees |
| **FRR / BPCER (Genuine Reject %)** | False Rejection Rate on live genuine users | `[RUN & FILL %]` | `[RUN & FILL %]` | Trade-off from stricter liveness + pose gates |
| **FAR (Impostor Live Pass %)** | False Acceptance Rate on different-person live attempts | `[RUN & FILL %]` | `[RUN & FILL %]` | Identity separation at `cosine >= 0.363` |
| **APCER (Spoof Pass %)** | Print / phone-screen spoofs mistakenly accepted | `[RUN & FILL % — High]` | `[RUN & FILL % — Near 0%]` | Core anti-spoofing gain over baseline |

#### Table B — SFace Threshold Sensitivity Sweep
| SFace Cosine Threshold | TAR (%) | FAR (%) | FRR (%) | Notes |
|---|---|---|---|---|
| `0.250` | `[RUN & FILL]` | `[RUN & FILL]` | `[RUN & FILL]` | Permissive — higher impostor risk |
| **`0.363` (Selected)** | `[RUN & FILL]` | `[RUN & FILL]` | `[RUN & FILL]` | Standard OpenCV SFace operating point |
| `0.500` | `[RUN & FILL]` | `[RUN & FILL]` | `[RUN & FILL]` | Stricter — increases lighting/angle false rejects |
| `0.750` | `[RUN & FILL]` | `[RUN & FILL]` | `[RUN & FILL]` | Overly strict — severe genuine rejection rate |

---

## 5. Failure Analysis (Observed Representative Errors)

| Failure Category | Observed Cause | System Effect | Implemented / Planned Mitigation |
|---|---|---|---|
| **1. Lighting, Blur & Occlusion** | Dim indoor lighting, motion blur during capture, glasses glare, or winter hats/scarves. | YuNet detection confidence drops or SFace similarity falls below `0.363`, causing False Rejections (FRR). | Actionable UI feedback prompting better lighting/removal of occlusions; up to 5 retries; profile photo update option. |
| **2. Extreme Head-Turn Angles** | User rotates head past ~45–60° during `turn_left` / `turn_right` prompt. | Facial landmarks become partially occluded, failing YuNet alignment or MiniFASNet ROI framing. | Clear on-screen pose guidance ("slight turn while keeping eyes visible") and graceful retry messaging. |
| **3. Concurrency Race Condition (`auth.py` P2)** | Code review identified concurrent verification-start or submission calls racing the 5-failure counter. | Simultaneous HTTP requests could briefly bypass the 5-attempt cap or create duplicate active challenges. | Atomic PostgreSQL conditional updates / row locking in `auth.py` (AIDA 1145 integration). |
| **4. Malformed / Oversized Image Uploads** | Adversarial or corrupted image payloads with huge pixel dimensions. | Risk of server memory spike (decompression bomb) or temp-file collision. | Pre-decode image dimension checks + unique temporary filenames + strict cleanup in `liveness.py`. |

---

## 6. Limitations, Biometric Ethics, Privacy & Human Review

### 6.1 Responsible Deployment Recommendation
Based on current evidence, Pheals's CV pipeline is **recommended strictly as an opt-in community trust signal** (Verified Profile Badge complementing the 24-hour trip-safety feature). It is **not** recommended for autonomous account bans, legal identity proofing, or unmonitored high-stakes access control without larger multi-demographic validation.

### 6.2 Privacy & Security Safeguards
- Verification is strictly **opt-in**; users control their uploaded profile photos.
- Live challenge frames are processed ephemerally using unique temp files and deleted immediately after inference; raw challenge selfies are never publicly exposed.
- Authenticated Supabase Storage ownership policies and backend service-role mediation prevent unauthorized photo scraping.

### 6.3 Mandatory Human Review & Override Triggers
A human reviewer **must** be able to review or override automated results when:
1. **Accessibility Barriers:** A user has limited neck/head mobility preventing execution of 3D head-turn prompts.
2. **Legitimate Appearance or Hardware Edge Cases:** A user hits the 5-failure cap due to older camera hardware, dim indoor lighting, glasses, or natural appearance changes compared to an older avatar.
3. **Abuse / Impersonation Escalations:** A host or attendee is reported for suspected spoofing or impersonation—human moderation reviews context rather than issuing automated punitive bans.