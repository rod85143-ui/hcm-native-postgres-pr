-- =============================================================================
-- HCM-T3 (part 1): Core HR DDL — enums, locations, departments, employees,
-- employee_confidential, employee_documents, user_roles
-- Versioned migration 1/10 — applies cleanly on an empty schema.
-- =============================================================================

-- gen_random_uuid() is core Postgres 13+; no pgcrypto needed.
-- Optional (available on Supabase, adds fuzzy name search):
--   create extension if not exists pg_trgm;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.employment_status as enum ('active', 'probation', 'on_leave', 'terminated');
create type public.app_role as enum ('super_admin', 'hr_admin', 'finance_admin', 'manager', 'employee');
create type public.document_type as enum ('contract', 'id_card', 'certificate', 'payslip', 'other');
create type public.leave_request_status as enum ('pending', 'approved', 'rejected', 'cancelled');
create type public.punch_direction as enum ('in', 'out');

-- ---------------------------------------------------------------------------
-- updated_at helper (attached to every table with an updated_at column)
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- locations
-- ---------------------------------------------------------------------------
create table public.locations (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,
  name        text not null,
  city        text not null,
  country     text not null default 'Pakistan',
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger trg_locations_set_updated_at
  before update on public.locations
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- departments (self-referencing hierarchy; head_employee_id fk added after
-- employees exists to avoid a circular dependency at creation time)
-- ---------------------------------------------------------------------------
create table public.departments (
  id              uuid primary key default gen_random_uuid(),
  code            text not null unique,
  name            text not null,
  parent_id       uuid references public.departments (id) on delete set null,
  location_id     uuid references public.locations (id) on delete set null,
  head_employee_id uuid,  -- fk added in this same migration after employees
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create trigger trg_departments_set_updated_at
  before update on public.departments
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- employees (self-referencing manager_id)
-- ---------------------------------------------------------------------------
create table public.employees (
  id                uuid primary key default gen_random_uuid(),
  employee_code     text not null unique,
  first_name        text not null,
  last_name         text not null,
  work_email        text not null unique,
  personal_email    text,
  phone             text,
  title             text not null,
  department_id     uuid references public.departments (id) on delete set null,
  manager_id        uuid references public.employees (id) on delete set null,
  location_id       uuid references public.locations (id) on delete set null,
  employment_status public.employment_status not null default 'active',
  hire_date         date not null,
  termination_date  date,
  date_of_birth     date,
  avatar_url        text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint employees_termination_check
    check (termination_date is null or termination_date >= hire_date)
);
create trigger trg_employees_set_updated_at
  before update on public.employees
  for each row execute function public.set_updated_at();

-- Guard: non-HR users may never modify protected employment columns even if
-- an UPDATE policy accidentally allows a self-update.
create or replace function public.guard_employee_protected_columns()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  is_privileged boolean;
begin
  -- Machine contexts (migrations, ETL, service connections) carry no user JWT.
  if auth.uid() is null then
    return new;
  end if;

  select exists (
    select 1 from public.user_roles ur
    where ur.user_id = auth.uid()
      and ur.role in ('hr_admin', 'super_admin')
  ) into is_privileged;

  if not is_privileged and (
       new.employee_code     is distinct from old.employee_code
    or new.work_email        is distinct from old.work_email
    or new.first_name        is distinct from old.first_name
    or new.last_name         is distinct from old.last_name
    or new.date_of_birth     is distinct from old.date_of_birth
    or new.title             is distinct from old.title
    or new.department_id     is distinct from old.department_id
    or new.manager_id        is distinct from old.manager_id
    or new.location_id       is distinct from old.location_id
    or new.employment_status is distinct from old.employment_status
    or new.hire_date         is distinct from old.hire_date
    or new.termination_date is distinct from old.termination_date
  ) then
    raise exception 'HR-0403: protected employee columns may only be changed by hr_admin'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger trg_employees_guard_columns
  before update on public.employees
  for each row execute function public.guard_employee_protected_columns();

-- Circular fk now that employees exists
alter table public.departments
  add constraint departments_head_employee_id_fkey
  foreign key (head_employee_id) references public.employees (id) on delete set null;

-- ---------------------------------------------------------------------------
-- employee_confidential (1:1)
-- ---------------------------------------------------------------------------
create table public.employee_confidential (
  employee_id  uuid primary key references public.employees (id) on delete cascade,
  national_id  text,
  bank_iban    text,
  base_salary  numeric(12, 2),
  notes        text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create trigger trg_employee_confidential_set_updated_at
  before update on public.employee_confidential
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- employee_documents (metadata; files live in the private storage bucket
-- employee-documents/<employee_id>/<filename>)
-- ---------------------------------------------------------------------------
create table public.employee_documents (
  id            uuid primary key default gen_random_uuid(),
  employee_id   uuid not null references public.employees (id) on delete cascade,
  document_type public.document_type not null default 'other',
  file_name     text not null,
  storage_path  text not null,
  mime_type     text not null default 'application/pdf',
  size_bytes    bigint not null default 0,
  uploaded_by   uuid references public.employees (id) on delete set null,
  created_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- user_roles — maps auth.users (corporate SSO identities) to employees+roles
-- ---------------------------------------------------------------------------
create table public.user_roles (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null unique references auth.users (id) on delete cascade,
  employee_id uuid references public.employees (id) on delete cascade,
  role        public.app_role not null default 'employee',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger trg_user_roles_set_updated_at
  before update on public.user_roles
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- RLS enabled AT CREATION on every Core HR table (HCM-T4: zero unprotected
-- tables). Policies are attached in migration 00003.
-- ---------------------------------------------------------------------------
alter table public.locations              enable row level security;
alter table public.departments            enable row level security;
alter table public.employees              enable row level security;
alter table public.employee_confidential  enable row level security;
alter table public.employee_documents     enable row level security;
alter table public.user_roles              enable row level security;
