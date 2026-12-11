CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS vector;

CREATE OR REPLACE FUNCTION public.get_nearby_event_clusters(
    user_lat double precision,
    user_lng double precision,
    radius_meters double precision DEFAULT 15000
)
RETURNS TABLE(
    cluster_id integer,
    event_count bigint,
    total_attendees bigint,
    centroid_lat double precision,
    centroid_lng double precision
)
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
    WITH nearby_events AS (
        SELECT
            e.event_id,
            e.location::geometry AS geom,
            COUNT(t.ticket_id) AS attendee_count
        FROM public.events e
        LEFT JOIN public.tickets t
            ON t.event_id = e.event_id AND t.status IN ('issued', 'checked_in')
        WHERE e.starts_at >= NOW()
          AND ST_DWithin(
              e.location,
              ST_SetSRID(ST_MakePoint(user_lng, user_lat), 4326)::geography,
              radius_meters
          )
        GROUP BY e.event_id, e.location
    ),
    clustered AS (
        SELECT
            ST_ClusterDBSCAN(geom, eps := 0.015, minpoints := 1) OVER () AS cid,
            geom,
            attendee_count
        FROM nearby_events
    )
    SELECT
        cid AS cluster_id,
        COUNT(*)::BIGINT AS event_count,
        COALESCE(SUM(attendee_count), 0)::BIGINT AS total_attendees,
        ST_Y(ST_Centroid(ST_Collect(geom))) AS centroid_lat,
        ST_X(ST_Centroid(ST_Collect(geom))) AS centroid_lng
    FROM clustered
    GROUP BY cid;
$function$;

CREATE OR REPLACE FUNCTION public.is_pheals_host()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
    SELECT EXISTS (
        SELECT 1
        FROM public.users
        WHERE user_id = auth.uid()
          AND role IN ('host', 'admin')
    );
$function$;

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
    INSERT INTO public.users (user_id, email, full_name, role)
    VALUES (
        NEW.id,
        NEW.email,
        COALESCE(
            NULLIF(TRIM(NEW.raw_user_meta_data->>'full_name'), ''),
            NULLIF(TRIM(NEW.raw_user_meta_data->>'name'), ''),
            SPLIT_PART(NEW.email, '@', 1)
        ),
        'attendee'
    )
    ON CONFLICT (user_id) DO NOTHING;

    RETURN NEW;
END;
$function$;

CREATE TABLE IF NOT EXISTS public.safety_alert_outbox (
    alert_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    share_id UUID NOT NULL REFERENCES public.safety_shares(share_id) ON DELETE CASCADE,
    alert_type TEXT NOT NULL CHECK (alert_type IN ('sos', 'overdue', 'sos_cleared')),
    channel TEXT NOT NULL CHECK (channel IN ('email', 'sms')),
    recipient TEXT NOT NULL,
    idempotency_key TEXT NOT NULL UNIQUE,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'cancelled')),
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 5,
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    locked_until TIMESTAMPTZ,
    last_error TEXT,
    sent_at TIMESTAMPTZ,
    pii_purged_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_safety_alert_outbox_due
    ON public.safety_alert_outbox (next_attempt_at)
    WHERE status IN ('pending', 'processing');

CREATE INDEX IF NOT EXISTS idx_safety_alert_outbox_unpurged
    ON public.safety_alert_outbox (share_id)
    WHERE pii_purged_at IS NULL;

CREATE TABLE IF NOT EXISTS public.verification_challenges (
    challenge_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
    steps JSONB NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'consumed', 'expired', 'failed')),
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_verification_challenges_user_active
    ON public.verification_challenges (user_id, created_at DESC);

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.handle_new_auth_user();

ALTER TABLE public.user_interests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_chats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hosts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_buddy_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stripe_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_moderation ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.host_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.direct_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.direct_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.safety_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trusted_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.safety_alert_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verification_challenges ENABLE ROW LEVEL SECURITY;

-- Drop any legacy permissive RLS policies in public so RLS stays default-deny
DO $$
DECLARE
    pol RECORD;
BEGIN
    FOR pol IN
        SELECT tablename, policyname
        FROM pg_policies
        WHERE schemaname = 'public'
    LOOP
        EXECUTE format(
            'DROP POLICY IF EXISTS %I ON public.%I;',
            pol.policyname,
            pol.tablename
        );
    END LOOP;
END $$;

-- Revoke direct Data API table/sequence grants (all app traffic goes through FastAPI)
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;

-- Restrict RPC function execution
REVOKE EXECUTE ON FUNCTION public.get_nearby_event_clusters(double precision, double precision, double precision) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.is_pheals_host() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_pheals_host() TO authenticated;

-- Storage bucket policies (user-gallery and verifications remain private with zero policies)
DROP POLICY IF EXISTS "Public read user avatars" ON storage.objects;
CREATE POLICY "Public read user avatars"
ON storage.objects FOR SELECT TO public
USING (bucket_id = 'user-avatars');

-- Legacy `avatars` bucket: keep read access for historical files only; remove direct client writes
DROP POLICY IF EXISTS "Public read pheals images" ON storage.objects;
CREATE POLICY "Public read pheals images"
ON storage.objects FOR SELECT TO public
USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS "Users upload own pheals images" ON storage.objects;
DROP POLICY IF EXISTS "Users update own pheals images" ON storage.objects;
DROP POLICY IF EXISTS "Users delete own pheals images" ON storage.objects;

DROP POLICY IF EXISTS "Public read event fliers" ON storage.objects;
CREATE POLICY "Public read event fliers"
ON storage.objects FOR SELECT TO public
USING (bucket_id = 'event-fliers');

DROP POLICY IF EXISTS "Hosts upload event fliers" ON storage.objects;
CREATE POLICY "Hosts upload event fliers"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
    bucket_id = 'event-fliers'
    AND public.is_pheals_host()
    AND (storage.foldername(name))[1] = (auth.uid())::text
);

DROP POLICY IF EXISTS "Hosts update event fliers" ON storage.objects;
CREATE POLICY "Hosts update event fliers"
ON storage.objects FOR UPDATE TO authenticated
USING (
    bucket_id = 'event-fliers'
    AND public.is_pheals_host()
    AND (storage.foldername(name))[1] = (auth.uid())::text
)
WITH CHECK (
    bucket_id = 'event-fliers'
    AND public.is_pheals_host()
    AND (storage.foldername(name))[1] = (auth.uid())::text
);

DROP POLICY IF EXISTS "Hosts delete event fliers" ON storage.objects;
CREATE POLICY "Hosts delete event fliers"
ON storage.objects FOR DELETE TO authenticated
USING (
    bucket_id = 'event-fliers'
    AND public.is_pheals_host()
    AND (storage.foldername(name))[1] = (auth.uid())::text
);

DROP POLICY IF EXISTS "Public read host avatars" ON storage.objects;
CREATE POLICY "Public read host avatars"
ON storage.objects FOR SELECT TO public
USING (bucket_id = 'host-avatars');

DROP POLICY IF EXISTS "Hosts upload host avatars" ON storage.objects;
CREATE POLICY "Hosts upload host avatars"
ON storage.objects FOR INSERT TO authenticated
WITH CHECK (
    bucket_id = 'host-avatars'
    AND public.is_pheals_host()
    AND (storage.foldername(name))[1] = (auth.uid())::text
);

DROP POLICY IF EXISTS "Hosts update host avatars" ON storage.objects;
CREATE POLICY "Hosts update host avatars"
ON storage.objects FOR UPDATE TO authenticated
USING (
    bucket_id = 'host-avatars'
    AND public.is_pheals_host()
    AND (storage.foldername(name))[1] = (auth.uid())::text
)
WITH CHECK (
    bucket_id = 'host-avatars'
    AND public.is_pheals_host()
    AND (storage.foldername(name))[1] = (auth.uid())::text
);

DROP POLICY IF EXISTS "Hosts delete host avatars" ON storage.objects;
CREATE POLICY "Hosts delete host avatars"
ON storage.objects FOR DELETE TO authenticated
USING (
    bucket_id = 'host-avatars'
    AND public.is_pheals_host()
    AND (storage.foldername(name))[1] = (auth.uid())::text
);