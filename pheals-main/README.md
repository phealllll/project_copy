# pheals

# Pheals

Event discovery, pass-gated event chat, identity liveness verification, and live safety check-ins for Red Deer, AB.

## Architecture

- **`backend/`** — FastAPI + `psycopg` (Postgres) + ONNX Runtime / OpenCV liveness engine (YuNet, SFace, MiniFASNetV2, MiniFASNetV1SE)
- **`frontend/`** — React + Vite + Tailwind CSS web app (includes public `/safety/<share_token>` live status links)
- **`mobile/`** — Expo / React Native app
- **`supabase/`** — Base PostgreSQL schema (`schema.sql`), functions/RLS/storage lockdown (`functions_and_policies.sql`), and incremental migrations (`migrations/`)
- **`render.yaml`** — Render Blueprint provisioning the API web service, 1-minute safety cron job, and static web frontend

---

## 1. Supabase Database & Storage Setup

Run SQL files in the **Supabase SQL Editor** in this exact order on a fresh project:

1. `supabase/schema.sql` — core tables, PostGIS/pgvector extensions, indexes
2. `supabase/functions_and_policies.sql` — triggers, `is_pheals_host()`, RLS default-deny lockdown, Data API `REVOKE ALL`, and storage policies
3. Any incremental files under `supabase/migrations/` in chronological filename order (including `20261212_harden_safety_alerts.sql` and `20261212_drop_legacy_rls_and_avatar_uploads.sql`)

### Required Storage Buckets

Create these buckets in **Supabase Storage**:

| Bucket | Public | Purpose |
| :--- | :---: | :--- |
| `user-avatars` | Yes | Current profile avatars (uploaded via backend) |
| `avatars` | Yes | Legacy read-only avatars (client writes disabled) |
| `event-fliers` | Yes | Host event banners (host-only writes) |
| `host-avatars` | Yes | Host organization avatars (host-only writes) |
| `user-gallery` | **No** | Private member photos & event memories (served via signed URLs) |
| `verifications` | **No** | Private verification storage (zero public policies) |

### Creating a Host Account

New sign-ups default to `role = 'attendee'`. Promote an existing user to a host in the Supabase SQL Editor:

```sql
UPDATE public.users
SET role = 'host'
WHERE email = 'host@example.com';

INSERT INTO public.hosts (host_id, organization_name, verified_venue_badge)
SELECT user_id, 'Organization Name', TRUE
FROM public.users
WHERE email = 'host@example.com'
ON CONFLICT (host_id) DO UPDATE
SET organization_name = EXCLUDED.organization_name,
    verified_venue_badge = EXCLUDED.verified_venue_badge;