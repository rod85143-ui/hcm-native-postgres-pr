-- Step 2: Create 4 least-privilege roles
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hcm_migrator') THEN
    CREATE ROLE hcm_migrator LOGIN PASSWORD 'hcm_migrator_change_me';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hcm_app') THEN
    CREATE ROLE hcm_app LOGIN NOBYPASSRLS PASSWORD 'hcm_app_change_me';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hcm_worker') THEN
    CREATE ROLE hcm_worker LOGIN NOBYPASSRLS PASSWORD 'hcm_worker_change_me';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hcm_readonly') THEN
    CREATE ROLE hcm_readonly LOGIN NOBYPASSRLS PASSWORD 'hcm_readonly_change_me';
  END IF;
  -- Supabase-compatible 'authenticated' role — all app users are members
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
END $$;

-- Make app roles members of 'authenticated' (Supabase-compatible)
GRANT authenticated TO hcm_app, hcm_worker;

-- Grant schema usage
GRANT USAGE ON SCHEMA public TO hcm_migrator, hcm_app, hcm_worker, hcm_readonly, authenticated;

-- hcm_migrator: owns schema, full DDL + DML on all app tables
GRANT ALL ON SCHEMA public TO hcm_migrator;
GRANT ALL ON ALL TABLES IN SCHEMA public TO hcm_migrator;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO hcm_migrator;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO hcm_migrator;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO hcm_migrator;

-- hcm_app: LOGIN NOBYPASSRLS, DML on app tables (RLS enforced)
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO hcm_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO hcm_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO hcm_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO hcm_app;

-- hcm_worker: LOGIN NOBYPASSRLS, access to queue/outbox tables (created in Step 5)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'job_queue') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.job_queue TO hcm_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'job_queue_id_seq') THEN
    GRANT USAGE, SELECT ON SEQUENCE public.job_queue_id_seq TO hcm_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'outbox_events') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.outbox_events TO hcm_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_sequences WHERE schemaname = 'public' AND sequencename = 'outbox_events_id_seq') THEN
    GRANT USAGE, SELECT ON SEQUENCE public.outbox_events_id_seq TO hcm_worker;
  END IF;
END $$;

-- hcm_readonly: SELECT only for Metabase reporting
GRANT SELECT ON ALL TABLES IN SCHEMA public TO hcm_readonly;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO hcm_readonly;

-- Verify roles
SELECT rolname, rolcanlogin, rolbypassrls, rolcreaterole, rolcreatedb, rolsuper
FROM pg_roles WHERE rolname LIKE 'hcm_%' ORDER BY rolname;