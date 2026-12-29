-- =============================================================================
-- HCM Platform — T22 Auth Schema Migration (Entra ID Ready)
--
-- Creates Auth.js v5 / Better Auth compatible tables:
--   auth_users, auth_accounts, auth_sessions
-- Adds entra_oid column on employees (immutable Microsoft Object ID)
-- Enforces case-insensitive unique work_email via functional index
-- Adds app.current_user_id() helper function
-- =============================================================================

-- migrate:up
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- app schema — current_user_id() helper (replaces Supabase auth.jwt() sub claim)
-- Reads session-level custom setting app.user_id set by the application
-- after validating the JWT / session.
-- ---------------------------------------------------------------------------
create or replace function app.current_user_id() returns uuid
language sql stable
as $$
  select nullif(current_setting('app.user_id', true), '')::uuid;
$$;

comment on function app.current_user_id() is
  'Returns the current user_id from session setting app.user_id.';

-- ---------------------------------------------------------------------------
-- auth_users — Better Auth compatible user table
-- ---------------------------------------------------------------------------
create table public.auth_users (
  id             uuid primary key default gen_random_uuid(),
  name           text,
  email          text not null unique,
  email_verified boolean not null default false,
  image          text,
  role           public.app_role not null default 'employee',
  banned         boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create trigger trg_auth_users_set_updated_at
  before update on public.auth_users
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- auth_accounts — Better Auth compatible OAuth/OIDC account table
-- Stores Entra ID (Azure AD) OAuth2/OIDC account linkage
-- ---------------------------------------------------------------------------
create table public.auth_accounts (
  id                   uuid primary key default gen_random_uuid(),
  account_id           text not null,
  provider_id          text not null,
  user_id              uuid not null references public.auth_users (id) on delete cascade,
  access_token         text,
  refresh_token        text,
  access_token_expires_at timestamptz,
  scope                text,
  id_token             text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint auth_accounts_provider_unique unique (provider_id, account_id)
);
create trigger trg_auth_accounts_set_updated_at
  before update on public.auth_accounts
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- auth_sessions — Better Auth compatible session table
-- ---------------------------------------------------------------------------
create table public.auth_sessions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.auth_users (id) on delete cascade,
  token        text not null unique,
  expires_at   timestamptz not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create trigger trg_auth_sessions_set_updated_at
  before update on public.auth_sessions
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- entra_oid column on employees — immutable Microsoft Entra Object ID
-- ---------------------------------------------------------------------------
alter table public.employees
  add column if not exists entra_oid text unique;

comment on column public.employees.entra_oid is
  'Immutable Microsoft Entra ID (Azure AD) Object ID for SSO linkage.';

-- ---------------------------------------------------------------------------
-- Case-insensitive unique work_email index
-- Prevents Ali@Company.com and ali@company.com from being treated as distinct
-- ---------------------------------------------------------------------------
drop index if exists public.idx_employees_work_email_lower;
create unique index public.idx_employees_work_email_lower
  on public.employees (lower(work_email));

-- ---------------------------------------------------------------------------
-- Indexes for auth lookups
-- ---------------------------------------------------------------------------
create index idx_auth_users_email on public.auth_users (lower(email));
create index idx_auth_accounts_user_id on public.auth_accounts (user_id);
create index idx_auth_accounts_provider_account on public.auth_accounts (provider_id, account_id);
create index idx_auth_sessions_user_id on public.auth_sessions (user_id);
create index idx_auth_sessions_token on public.auth_sessions (token);
create index idx_auth_sessions_expires_at on public.auth_sessions (expires_at);
create index idx_employees_entra_oid on public.employees (entra_oid);

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
grant select, insert, update, delete on public.auth_users to hcm_app;
grant select, insert, update, delete on public.auth_accounts to hcm_app;
grant select, insert, update, delete on public.auth_sessions to hcm_app;
grant select on public.auth_users to hcm_readonly;
grant select on public.auth_accounts to hcm_readonly;
grant select on public.auth_sessions to hcm_readonly;

-- migrate:down
-- ---------------------------------------------------------------------------
drop index if exists public.idx_employees_work_email_lower;
drop index if exists public.idx_auth_users_email;
drop index if exists public.idx_auth_accounts_user_id;
drop index if exists public.idx_auth_accounts_provider_account;
drop index if exists public.idx_auth_sessions_user_id;
drop index if exists public.idx_auth_sessions_token;
drop index if exists public.idx_auth_sessions_expires_at;
drop index if exists public.idx_employees_entra_oid;

drop trigger if exists trg_auth_users_set_updated_at on public.auth_users;
drop trigger if exists trg_auth_accounts_set_updated_at on public.auth_accounts;
drop trigger if exists trg_auth_sessions_set_updated_at on public.auth_sessions;

drop table if exists public.auth_sessions cascade;
drop table if exists public.auth_accounts cascade;
drop table if exists public.auth_users cascade;

alter table public.employees drop column if exists entra_oid;

drop function if exists app.current_user_id();
