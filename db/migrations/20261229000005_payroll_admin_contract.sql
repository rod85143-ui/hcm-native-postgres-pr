-- =============================================================================
-- HCM Platform — T25 Payroll Admin SQL Contract & Staging Parity
--
-- 1. Create Auth Schema Migration: Add a new dbmate migration creating
--    auth_accounts , and auth_users, auth_sessions matching the exact column
--    names required by Auth.js v5 or Better Auth.
-- 2. Enforce Case-Insensitive Unique Email: Add a unique index using
--    CREATE UNIQUE INDEX idx_employees_work_email_lower ON employees
--    (LOWER(work_email)); so Ali@Company.com and ali@company.com cannot create
--    duplicates. Also add an entra_oid column on employees (or auth_users ) to
--    store the immutable Microsoft Object ID.
-- 3. Write the Repeatable Python Sync Script: Build a Python script that reads
--    HR’s CSV/JSON list of verified work emails and Entra Object IDs,
--    normalizes emails to lowercase/trimmed, matches them to
--    employees.work_email , assigns entra_oid , and logs any unmatched emails
--    for HR review.
-- 4. Implement Active-Employee Login Guard: In your Auth.js / Better Auth
--    sign-in callback, query the employee table by  entra_oid (or lowercase
--    email). Only return true if a record exists AND employment_status =
--    'active'.
-- 5. Wire withDbContext & Audit Logging: Update your database middleware so
--    every request runs SET LOCAL app.employee_id = '...' , SET LOCAL
--    app.user_role = '...' , and SET LOCAL app.user_id = '...' inside a
--    transaction block.
-- 6. Delete Interim Staging Auth Tables: Once verified, create a migration to
--    drop any temporary staging auth tables used in Sprint 1–2.
-- =============================================================================

-- migrate:up
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. Create Auth Schema Migration: Add a new dbmate migration creating
--    auth_accounts , and auth_users, auth_sessions matching the exact column
--    names required by Auth.js v5 or Better Auth.
-- ---------------------------------------------------------------------------

-- auth_users — Supabase-compatible users table
create table public.auth_users (
  id             uuid primary key default gen_random_uuid(),
  instance_id    uuid,
  aud            text,
  role           text,
  email          text,
  encrypted_password text,
  confirmation_token text,
  invited_at     timestamptz,
  recovery_token text,
  reset_sent_at  timestamptz,
  last_sign_in_at timestamptz,
  raw_app_meta_data jsonb,
  raw_user_meta_data jsonb,
  is_super_admin boolean,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  email_change   text,
  email_change_sent_at timestamptz,
  last_sign_in_ip inet,
  confirmed_at   timestamptz,
  email_change_token_current   text,
  email_change_token_new       text,
  reauthentication_token text,
  recovery_sent_at timestamptz,
  phone text,
  phone_confirmed_at timestamptz,
  email_change_token_current_expires_at timestamptz,
  email_change_token_new_expires_at timestamptz,
  phone_change text,
  phone_change_token text,
  phone_change_token_sent_at timestamptz,
  phone_change_token_confirmed_at timestamptz,
  email_change_confirm_status smallint,
  email_change_sent_at timestamptz
);

create index idx_auth_users_email on public.auth_users (lower(email));
create index idx_auth_users_email_unique on public.auth_users (lower(email)) unique;

create trigger trg_auth_users_set_updated_at
  before update on public.auth_users
  for each row execute function public.set_updated_at();

-- auth_accounts — OAuth/OIDC account linkage (Entra ID etc.)
create table public.auth_accounts (
  id                   uuid primary key default gen_random_uuid(),
  instance_id          uuid,
  provider             text not null,
  provider_id          text not null,
  user_id              uuid not null references public.auth_users (id) on delete cascade,
  access_token         text,
  refresh_token        text,
  access_token_expires_at timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index idx_auth_accounts_user_id on public.auth_accounts (user_id);
create unique index idx_auth_accounts_provider_id on public.auth_accounts (provider, provider_id);

create trigger trg_auth_accounts_set_updated_at
  before update on public.auth_accounts
  for each row execute function public.set_updated_at();

-- auth_sessions — session management
create table public.auth_sessions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.auth_users (id) on delete cascade,
  token        text not null unique,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index idx_auth_sessions_user_id on public.auth_sessions (user_id);
create unique index idx_auth_sessions_token on public.auth_sessions (token);

create trigger trg_auth_sessions_set_updated_at
  before update on public.auth_sessions
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. Enforce Case-Insensitive Unique Email
--    Add entra_oid column on employees (or auth_users) to store the immutable
--    Microsoft Object ID.
-- ---------------------------------------------------------------------------

-- entra_oid column on employees
alter table public.employees
  add column if not exists entra_oid text unique;

create index idx_employees_entra_oid on public.employees (entra_oid);

comment on column public.employees.entra_oid is
  'Immutable Microsoft Entra ID (Azure AD) Object ID for SSO linkage.';

-- Case-insensitive unique index on work_email
drop index if exists public.idx_employees_work_email_lower;
create unique index idx_employees_work_email_lower
  on public.employees (lower(work_email));

comment on index public.idx_employees_work_email_lower is
  'Prevents duplicate employee emails case-insensitively (e.g. Ali@Company.com vs ali@company.com).';

-- ---------------------------------------------------------------------------
-- 4. Implement Active-Employee Login Guard helper function
--    Returns true if a record exists AND employment_status = 'active'.
-- ---------------------------------------------------------------------------

create or replace function public.app_get_active_employee_by_entra_oid(
  p_entra_oid text
)
returns uuid
language sql
stable
set search_path = pg_catalog, public
as $$
  select id
  from public.employees
  where entra_oid = p_entra_oid
    and employment_status = 'active'
  limit 1;
$$;

create or replace function public.app_get_active_employee_by_email(
  p_email text
)
returns uuid
language sql
stable
set search_path = pg_catalog, public
as $$
  select id
  from public.employees
  where lower(work_email) = lower(p_email)
    and employment_status = 'active'
  limit 1;
$$;

-- ---------------------------------------------------------------------------
-- Grants for auth tables
-- ---------------------------------------------------------------------------
grant select, insert, update, delete on public.auth_users to hcm_app;
grant select, insert, update, delete on public.auth_accounts to hcm_app;
grant select, insert, update, delete on public.auth_sessions to hcm_app;
grant select on public.auth_users to hcm_readonly;
grant select on public.auth_accounts to hcm_readonly;
grant select on public.auth_sessions to hcm_readonly;
