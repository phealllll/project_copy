# Pheals — Development Roadmap

A localized social discovery and event platform for Red Deer, Alberta—built around vibe-based buddy matching, verified profiles, interactive event mapping, and real-world safety tools.

## Tech Stack

- **Frontend:** React, Vite, Tailwind CSS, Leaflet
- **Backend:** FastAPI, Python, Psycopg
- **Database & Auth:** Supabase (PostgreSQL, Auth, Storage, Row Level Security)

---

## Recently Completed

### Vibe Questionnaire & Matching Engine
- Built a 35-question vibe bank (8 Core Setup + 27 Deep Dive) with one-card-at-a-time animated transitions and live auto-saving.
- Implemented weighted buddy compatibility scoring (`matching.py`) combining scale distance similarity, blended Jaccard/overlap scoring for multi-select answers, and confidence dampening.
- Added the **Buddy Matches** view with a 400ms profile-photo hover quick-peek and full `UserProfileModal` breakdown.

### Profile Verification & Trust Score Sync
- Migrated user showcase photos into Supabase (`public.user_photos`) with RLS policies.
- Wired live Trust Score recalculation (0–100) across profile photo presence, face verification, and proportional questionnaire progress.
- Added automatic verification revocation when a user removes their avatar or deletes their last showcase photo.

### UI & Responsive Layout
- Upgraded the landing page with an interactive 3-mode preview (Red Deer meetups, buddy match preview, and vibe tester) in both Light and Dark mode.
- Added a responsive mobile navigation shell with a fixed bottom tab bar on smaller screens and safe-area inset support.

---

## Up Next

- [ ] **Mobile & PWA Polish:** Optimize modals (`QuestionnaireModal`, `UserProfileModal`, `SelfieVerifyModal`) for touch screens and add `vite-plugin-pwa` for home-screen installation.
- [ ] **Event Attendee Matching:** Surface compatible confirmed attendees directly inside `EventDetailPage.jsx` using `/matching/event/{event_id}`.
- [ ] **Buddy Connect Requests:** Add `public.buddy_connections` with send, accept, and decline flows across Buddy Matches and profile modals.
- [ ] **1-on-1 Messaging:** Unlock direct chat between accepted buddies.