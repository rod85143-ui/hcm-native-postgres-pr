-- Local validation shim: emulates the Supabase platform objects
-- (auth schema, storage schema, platform roles) on a vanilla Postgres so the
-- project migrations can be tested outside the platform. NOT needed on
-- Supabase itself.

create schema if not exists auth;

create table if not exists auth.users (
  id uuid primary key,
  email text
);

-- Supabase injects the JWT payload into request.jwt.claims
create or replace function auth.jwt()
returns jsonb
language sql stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb,
    '{}'::jsonb
  )
$$;

create or replace function auth.uid()
returns uuid
language sql stable
as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid
$$;

-- Platform roles
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    create role supabase_auth_admin nologin;
  end if;
end $$;

grant usage on schema auth to authenticated;
grant usage on schema public to authenticated, anon, service_role;

-- Supabase automatically grants full table/function access on public to the
-- platform roles; emulate that for objects created AFTER this shim runs.
alter default privileges for role postgres in schema public
  grant all on tables to authenticated, anon, service_role;
alter default privileges for role postgres in schema public
  grant all on sequences to authenticated, anon, service_role;
alter default privileges for role postgres in schema public
  grant execute on functions to authenticated, anon;
alter default privileges for role postgres in schema public
  grant usage on types to authenticated, anon;

-- Storage schema emulation (columns mirror storage.objects on Supabase)
create schema if not exists storage;

create table if not exists storage.buckets (
  id text primary key,
  name text,
  public boolean default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);

create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text,
  owner uuid,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  metadata jsonb
);

create or replace function storage.foldername(full_path text)
returns text[]
language sql immutable
as $$
  select string_to_array(full_path, '/')
$$;

grant usage on schema storage to authenticated;
grant all on all tables in schema storage to authenticated, service_role;
