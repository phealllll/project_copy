-- 1. Explicitly drop all legacy RLS policies on every table in public
--    (with RLS enabled and zero policies, Postgres defaults to deny-all)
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

-- 2. Re-apply Data API revokes and default privileges for future objects
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;

REVOKE EXECUTE ON FUNCTION public.get_nearby_event_clusters(double precision, double precision, double precision)
    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_new_auth_user()
    FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.is_pheals_host()
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_pheals_host() TO authenticated;

-- 3. Remove public-bucket write policies on legacy `avatars` (keep SELECT for existing URLs)
DROP POLICY IF EXISTS "Users upload own pheals images" ON storage.objects;
DROP POLICY IF EXISTS "Users update own pheals images" ON storage.objects;
DROP POLICY IF EXISTS "Users delete own pheals images" ON storage.objects;