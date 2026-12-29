-- =============================================================================
-- HCM Platform — T22 Drop Interim Staging Auth Tables
--
-- Drops any temporary auth tables left over from Sprint 1-2.
-- Safe to run even if tables don't exist (IF EXISTS).
-- =============================================================================

-- migrate:up
-- ---------------------------------------------------------------------------

-- Drop any staging auth tables from Sprint 1-2 if they exist
drop table if exists public.staging_auth_users cascade;
drop table if exists public.staging_auth_accounts cascade;
drop table if exists public.staging_auth_sessions cascade;
drop table if exists public.staging_employee_auth_mapping cascade;
drop table if exists public.staging_entra_users cascade;

-- Drop any leftover supabase auth schema objects if present
drop table if exists public.supabase_auth_users cascade;
drop table if exists public.supabase_auth_identities cascade;
drop table if exists public.supabase_auth_sessions cascade;

-- migrate:down
-- ---------------------------------------------------------------------------
-- (No-op: dropping tables is intentionally one-way for staging cleanup)
