-- Read-only role for analysts. Run on both databases.
-- It can read the v_* views (totals only) and nothing else.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dec_analytics') THEN
        CREATE ROLE dec_analytics NOLOGIN;
    END IF;
END $$;

GRANT USAGE ON SCHEMA public TO dec_analytics;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM dec_analytics;

DO $$
DECLARE
    v text;
BEGIN
    FOR v IN
        SELECT table_name FROM information_schema.views
        WHERE table_schema = 'public' AND table_name LIKE 'v\_%'
    LOOP
        EXECUTE format('GRANT SELECT ON %I TO dec_analytics', v);
        -- Views skip row-level security, so make sure Supabase's public roles can't read them.
        EXECUTE format('REVOKE ALL ON %I FROM PUBLIC', v);
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
            EXECUTE format('REVOKE ALL ON %I FROM anon', v);
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
            EXECUTE format('REVOKE ALL ON %I FROM authenticated', v);
        END IF;
    END LOOP;
END $$;
