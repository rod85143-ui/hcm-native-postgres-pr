-- Create Supabase-specific roles that don't exist in local PostgreSQL
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role;
  end if;
end $$;

-- Create auth schema with minimal users table for auth.uid() support
create schema if not exists auth;

create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique not null,
  raw_user_meta_data jsonb default '{}'::jsonb,
  created_at timestamptz default now()
);

-- Create auth.uid() function for local testing
create or replace function auth.uid() returns uuid
language sql stable
as $$
  select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid;
$$;

-- Create auth.jwt() function for local testing (used by jwt_employee_id)
create or replace function auth.jwt() returns jsonb
language sql stable
as $$
  select current_setting('request.jwt.claims', true)::jsonb;
$$;

-- Grant usage on auth schema
grant usage on schema auth to authenticated, service_role;
grant select on auth.users to authenticated, service_role;

-- Insert test users into auth.users
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'emp-0001@test.local'),
  ('22222222-2222-2222-2222-222222222222', 'emp-0002@test.local'),
  ('33333333-3333-3333-3333-333333333333', 'emp-0003@test.local'),
  ('44444444-4444-4444-4444-444444444444', 'hr-admin@test.local'),
  ('55555555-5555-5555-5555-555555555555', 'manager@test.local')
on conflict (id) do nothing;

-- Ensure user_roles entries exist for test users
insert into public.user_roles (user_id, employee_id, role)
select u.id, e.id, 'employee'::app_role
from auth.users u
join public.employees e on e.work_email = u.email
on conflict (user_id) do nothing;
