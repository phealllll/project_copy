-- 1. Support host event cancellations without deleting historical rows
ALTER TABLE public.events
    ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_events_active_starts
    ON public.events (starts_at)
    WHERE cancelled_at IS NULL;

-- 2. Allow events to survive host account deletion (preserves attendees' past memories)
ALTER TABLE public.events
    ALTER COLUMN host_id DROP NOT NULL;

ALTER TABLE public.events
    DROP CONSTRAINT IF EXISTS events_host_id_fkey;

ALTER TABLE public.events
    ADD CONSTRAINT events_host_id_fkey
    FOREIGN KEY (host_id) REFERENCES public.hosts(host_id) ON DELETE SET NULL;

-- 3. Add 'cancelled' to tickets.status CHECK constraint
DO $$
DECLARE
    constraint_name TEXT;
BEGIN
    SELECT c.conname INTO constraint_name
    FROM pg_constraint c
    JOIN pg_attribute a
      ON a.attrelid = c.conrelid
     AND a.attnum = ANY(c.conkey)
    WHERE c.conrelid = 'public.tickets'::regclass
      AND c.contype = 'c'
      AND a.attname = 'status'
    LIMIT 1;

    IF constraint_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE public.tickets DROP CONSTRAINT %I', constraint_name);
    END IF;
END $$;

ALTER TABLE public.tickets
    ADD CONSTRAINT tickets_status_check
    CHECK (status::text = ANY (ARRAY['issued', 'checked_in', 'no_show', 'refunded', 'cancelled']));

-- 4. Exclude cancelled events from map clusters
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
          AND e.cancelled_at IS NULL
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