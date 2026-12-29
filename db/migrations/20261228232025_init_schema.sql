-- =============================================================================
-- HCM Platform — Native PostgreSQL Schema (dbmate migration)
-- Replaces Supabase migrations 00001–00034 with Supabase-specific elements removed.
-- =============================================================================

-- migrate:up
-- ---------------------------------------------------------------------------
-- app schema — helper functions replacing Supabase auth.uid() / auth.jwt()
-- These read session-level custom settings set by the application after
-- validating the JWT (app.employee_id, app.user_role).
-- ---------------------------------------------------------------------------
create schema if not exists app;

create or replace function app.current_employee_id() returns uuid
language sql stable
as $$
  select nullif(current_setting('app.employee_id', true), '')::uuid;
$$;

create or replace function app.current_user_role() returns text
language sql stable
as $$
  select current_setting('app.user_role', true);
$$;

comment on function app.current_employee_id() is
  'Returns the current employee_id from session setting app.employee_id (replaces auth.uid()).';
comment on function app.current_user_role() is
  'Returns the current user_role from session setting app.user_role (replaces auth.jwt() claims).';

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.employment_status as enum ('active', 'probation', 'on_leave', 'terminated');
create type public.app_role as enum ('super_admin', 'hr_admin', 'finance_admin', 'manager', 'employee');
create type public.document_type as enum ('contract', 'id_card', 'certificate', 'payslip', 'other');
create type public.leave_request_status as enum ('pending', 'approved', 'rejected', 'cancelled');
create type public.punch_direction as enum ('in', 'out');
create type public.attendance_adjustment_status as enum ('pending', 'approved', 'rejected');

-- ---------------------------------------------------------------------------
-- updated_at helper trigger
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at() returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create or replace function public.log_row_changes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_id  text;
begin
  v_old := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;

  if tg_table_name = 'employee_confidential' then
    v_old := v_old - 'national_id' - 'bank_iban' - 'base_salary';
    v_new := v_new - 'national_id' - 'bank_iban' - 'base_salary';
  end if;

  if v_new is not null then
    v_id := coalesce(v_new ->> 'id', v_new ->> 'employee_id');
  else
    v_id := coalesce(v_old ->> 'id', v_old ->> 'employee_id');
  end if;

  insert into public.audit_logs (table_name, record_id, action, old_data, new_data, changed_by)
  values (tg_table_name, coalesce(v_id, '<no-pk>'), tg_op, v_old, v_new, app.current_employee_id());

  return null;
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
alter table public.locations enable row level security;

-- ---------------------------------------------------------------------------
-- departments
-- ---------------------------------------------------------------------------
create table public.departments (
  id              uuid primary key default gen_random_uuid(),
  code            text not null unique,
  name            text not null,
  parent_id       uuid references public.departments (id) on delete set null,
  location_id     uuid references public.locations (id) on delete set null,
  head_employee_id uuid,
  is_active       boolean not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create trigger trg_departments_set_updated_at
  before update on public.departments
  for each row execute function public.set_updated_at();
alter table public.departments enable row level security;

-- ---------------------------------------------------------------------------
-- employees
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
alter table public.employees enable row level security;

-- Guard: non-HR users may never modify protected employment columns.
create or replace function public.guard_employee_protected_columns()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  is_privileged boolean;
begin
  if app.current_employee_id() is null then
    return new;
  end if;

  select exists (
    select 1 from public.user_roles ur
    where ur.employee_id = app.current_employee_id()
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
    or new.termination_date  is distinct from old.termination_date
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
alter table public.employee_confidential enable row level security;

-- ---------------------------------------------------------------------------
-- employee_documents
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
alter table public.employee_documents enable row level security;

-- ---------------------------------------------------------------------------
-- user_roles — maps employees to roles (no auth.users dependency in native Postgres)
-- ---------------------------------------------------------------------------
create table public.user_roles (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null unique references public.employees (id) on delete cascade,
  role        public.app_role not null default 'employee',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger trg_user_roles_set_updated_at
  before update on public.user_roles
  for each row execute function public.set_updated_at();
alter table public.user_roles enable row level security;

-- ---------------------------------------------------------------------------
-- leave_types
-- ---------------------------------------------------------------------------
create table public.leave_types (
  id                          uuid primary key default gen_random_uuid(),
  code                        text not null unique,
  name                        text not null,
  is_paid                     boolean not null default true,
  accrual_rate_days_per_month numeric(4, 2) not null default 0,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now()
);
create trigger trg_leave_types_set_updated_at
  before update on public.leave_types
  for each row execute function public.set_updated_at();
alter table public.leave_types enable row level security;

-- ---------------------------------------------------------------------------
-- leave_policies
-- ---------------------------------------------------------------------------
create table public.leave_policies (
  id                      uuid primary key default gen_random_uuid(),
  leave_type_id           uuid not null references public.leave_types (id) on delete cascade,
  department_id           uuid references public.departments (id) on delete cascade,
  annual_entitlement_days numeric(5, 1) not null check (annual_entitlement_days >= 0),
  max_carryover_days      numeric(5, 1) not null default 0 check (max_carryover_days >= 0),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  constraint leave_policies_scope unique (leave_type_id, department_id)
);
create trigger trg_leave_policies_set_updated_at
  before update on public.leave_policies
  for each row execute function public.set_updated_at();
alter table public.leave_policies enable row level security;

-- ---------------------------------------------------------------------------
-- leave_balances
-- ---------------------------------------------------------------------------
create table public.leave_balances (
  id                uuid primary key default gen_random_uuid(),
  employee_id       uuid not null references public.employees (id) on delete cascade,
  leave_type_id     uuid not null references public.leave_types (id) on delete cascade,
  year              integer not null default extract(year from now()),
  entitled_days     numeric(5, 1) not null default 0 check (entitled_days >= 0),
  carried_over_days numeric(5, 1) not null default 0 check (carried_over_days >= 0),
  used_days         numeric(5, 1) not null default 0 check (used_days >= 0),
  pending_days      numeric(5, 1) not null default 0 check (pending_days >= 0),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint leave_balances_unique unique (employee_id, leave_type_id, year),
  constraint leave_balances_overuse_check
    check (used_days <= entitled_days + carried_over_days)
);
create trigger trg_leave_balances_set_updated_at
  before update on public.leave_balances
  for each row execute function public.set_updated_at();
alter table public.leave_balances enable row level security;

-- ---------------------------------------------------------------------------
-- leave_requests
-- ---------------------------------------------------------------------------
create table public.leave_requests (
  id             uuid primary key default gen_random_uuid(),
  employee_id    uuid not null references public.employees (id) on delete cascade,
  leave_type_id  uuid not null references public.leave_types (id) on delete restrict,
  start_date     date not null,
  end_date       date not null,
  days_requested numeric(4, 1) not null check (days_requested > 0),
  status         public.leave_request_status not null default 'pending',
  reason         text,
  decided_by     uuid references public.employees (id) on delete set null,
  decided_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint leave_requests_range_check check (end_date >= start_date)
);
create trigger trg_leave_requests_set_updated_at
  before update on public.leave_requests
  for each row execute function public.set_updated_at();
alter table public.leave_requests enable row level security;

-- ---------------------------------------------------------------------------
-- holidays
-- ---------------------------------------------------------------------------
create table public.holidays (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  holiday_date date not null unique,
  is_optional  boolean not null default false,
  created_at   timestamptz not null default now()
);
alter table public.holidays enable row level security;

-- ---------------------------------------------------------------------------
-- attendance_raw_punches
-- ---------------------------------------------------------------------------
create table public.attendance_raw_punches (
  id              uuid primary key default gen_random_uuid(),
  employee_id     uuid not null references public.employees (id) on delete cascade,
  punch_timestamp timestamptz not null,
  direction       public.punch_direction not null default 'in',
  source          text,
  created_at      timestamptz not null default now()
);
alter table public.attendance_raw_punches enable row level security;

-- ---------------------------------------------------------------------------
-- attendance_daily
-- ---------------------------------------------------------------------------
create table public.attendance_daily (
  id             uuid primary key default gen_random_uuid(),
  employee_id    uuid not null references public.employees (id) on delete cascade,
  work_date      date not null,
  first_in       time,
  last_out       time,
  minutes_worked integer check (minutes_worked is null or minutes_worked >= 0),
  status         text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint attendance_daily_unique unique (employee_id, work_date)
);
create trigger trg_attendance_daily_set_updated_at
  before update on public.attendance_daily
  for each row execute function public.set_updated_at();
alter table public.attendance_daily enable row level security;

-- ---------------------------------------------------------------------------
-- attendance_adjustments
-- ---------------------------------------------------------------------------
create table public.attendance_adjustments (
  id                       uuid primary key default gen_random_uuid(),
  employee_id              uuid not null references public.employees (id) on delete cascade,
  work_date                date not null,
  current_status           text,
  requested_status         text not null,
  requested_first_in       time,
  requested_last_out       time,
  requested_minutes_worked integer check (requested_minutes_worked is null or requested_minutes_worked >= 0),
  reason                   text not null,
  status                   public.attendance_adjustment_status not null default 'pending',
  decided_by               uuid references public.employees (id) on delete set null,
  decided_at               timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);
create trigger trg_attendance_adjustments_set_updated_at
  before update on public.attendance_adjustments
  for each row execute function public.set_updated_at();
create trigger trg_audit_attendance_adjustments
  after insert or update or delete on public.attendance_adjustments
  for each row execute function public.log_row_changes();
create unique index attendance_adjustments_one_pending
  on public.attendance_adjustments (employee_id, work_date)
  where status = 'pending';
alter table public.attendance_adjustments enable row level security;

-- ---------------------------------------------------------------------------
-- leave_settings
-- ---------------------------------------------------------------------------
create table public.leave_settings (
  id          uuid primary key default gen_random_uuid(),
  key         text not null unique,
  value       text not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger trg_leave_settings_set_updated_at
  before update on public.leave_settings
  for each row execute function public.set_updated_at();
alter table public.leave_settings enable row level security;

-- ---------------------------------------------------------------------------
-- notifications
-- ---------------------------------------------------------------------------
create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees (id) on delete cascade,
  title       text not null,
  message     text not null,
  category    text not null,
  dedup_key   text not null,
  is_read     boolean not null default false,
  expires_at  timestamptz,
  source_table text,
  source_record_id uuid,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint notifications_dedup_unique unique (employee_id, dedup_key)
);
create trigger trg_notifications_set_updated_at
  before update on public.notifications
  for each row execute function public.set_updated_at();
alter table public.notifications enable row level security;

-- ---------------------------------------------------------------------------
-- notification_log
-- ---------------------------------------------------------------------------
create table public.notification_log (
  id                  uuid primary key default gen_random_uuid(),
  event_type          text not null,
  source_event_id     text not null,
  source_event_table  text not null,
  recipient_email     text not null,
  recipient_role      text not null,
  template_type       text not null,
  status              text not null default 'pending',
  retry_count         integer not null default 0,
  max_retries         integer not null default 3,
  next_retry_at       timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint notification_log_unique unique (event_type, source_event_id)
);
create trigger trg_notification_log_set_updated_at
  before update on public.notification_log
  for each row execute function public.set_updated_at();
alter table public.notification_log enable row level security;

-- ---------------------------------------------------------------------------
-- notification_delivery
-- ---------------------------------------------------------------------------
create table public.notification_delivery (
  id                  uuid primary key default gen_random_uuid(),
  notification_log_id uuid not null references public.notification_log (id) on delete cascade,
  recipient_email     text not null,
  resend_message_id   text,
  status              text not null,
  template_type       text not null,
  sent_at             timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint notification_delivery_unique unique (notification_log_id)
);
create trigger trg_notification_delivery_set_updated_at
  before update on public.notification_delivery
  for each row execute function public.set_updated_at();
alter table public.notification_delivery enable row level security;

-- ---------------------------------------------------------------------------
-- audit_logs
-- ---------------------------------------------------------------------------
create table public.audit_logs (
  id         uuid primary key default gen_random_uuid(),
  table_name text not null,
  record_id  text not null,
  action     text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  old_data   jsonb,
  new_data   jsonb,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
alter table public.audit_logs enable row level security;
alter table public.audit_logs force row level security;

-- ---------------------------------------------------------------------------
-- leave_accrual_ledger
-- ---------------------------------------------------------------------------
create table public.leave_accrual_ledger (
  id                uuid primary key default gen_random_uuid(),
  employee_id       uuid not null references public.employees (id) on delete cascade,
  leave_type_id     uuid not null references public.leave_types (id) on delete cascade,
  accrual_month     date not null,
  accrued_days      numeric(5, 1) not null check (accrued_days >= 0),
  prorated          boolean not null default false,
  created_at        timestamptz not null default now(),
  constraint leave_accrual_ledger_unique unique (employee_id, leave_type_id, accrual_month)
);
create index leave_accrual_ledger_employee_month_idx on public.leave_accrual_ledger (employee_id, accrual_month);
create index leave_accrual_ledger_month_idx on public.leave_accrual_ledger (accrual_month);
alter table public.leave_accrual_ledger enable row level security;

-- =============================================================================
-- app schema helper: is_hr_admin(), is_finance_admin(), is_reporting_line()
-- These replace Supabase's auth.uid()-based equivalents, using
-- app.current_employee_id() instead.
-- =============================================================================

create or replace function app.current_employee_role() returns public.app_role
language sql stable
security definer
set search_path = pg_catalog, public, app
as $$
  select coalesce(
    nullif(app.current_user_role(), '')::public.app_role,
    (
      select ur.role
      from public.user_roles ur
      where ur.employee_id = app.current_employee_id()
    ),
    'employee'::public.app_role
  );
$$;

create or replace function public.is_hr_admin() returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select app.current_employee_role() in ('hr_admin', 'super_admin');
$$;

create or replace function public.is_finance_admin() returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select app.current_employee_role() = 'finance_admin';
$$;

create or replace function public.is_org_full_access() returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select app.current_employee_role() = 'super_admin';
$$;

-- ---------------------------------------------------------------------------
-- Reporting-line helper
-- ---------------------------------------------------------------------------
create or replace function public.is_reporting_line(target_employee uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  session_emp uuid := app.current_employee_id();
begin
  if session_emp is null then
    return false;
  end if;

  if public.is_hr_admin() then
    return true;
  end if;

  if session_emp = target_employee then
    return true;
  end if;

  return exists (
    with recursive chain as (
      select id from public.employees where id = session_emp
      union all
      select e.id
      from public.employees e
      join chain c on e.manager_id = c.id
    )
    select 1
    from chain
    where id = target_employee
  );
end;
$$;

-- =============================================================================
-- RLS Policies (replacing Supabase auth.uid() / jwt_employee_id() with app.*)
-- =============================================================================

-- locations / departments / leave_types / leave_policies / holidays
-- reference data: readable by all authenticated, writable by HR only
drop policy if exists "locations_select_authenticated" on public.locations;
create policy "locations_select_authenticated"
  on public.locations for select
  to authenticated using (true);

drop policy if exists "locations_write_hr_admin" on public.locations;
create policy "locations_write_hr_admin"
  on public.locations for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "departments_select_authenticated" on public.departments;
create policy "departments_select_authenticated"
  on public.departments for select
  to authenticated using (true);

drop policy if exists "departments_write_hr_admin" on public.departments;
create policy "departments_write_hr_admin"
  on public.departments for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "leave_types_select_authenticated" on public.leave_types;
create policy "leave_types_select_authenticated"
  on public.leave_types for select
  to authenticated using (true);

drop policy if exists "leave_types_write_hr_admin" on public.leave_types;
create policy "leave_types_write_hr_admin"
  on public.leave_types for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "leave_policies_select_authenticated" on public.leave_policies;
create policy "leave_policies_select_authenticated"
  on public.leave_policies for select
  to authenticated using (true);

drop policy if exists "leave_policies_write_hr_admin" on public.leave_policies;
create policy "leave_policies_write_hr_admin"
  on public.leave_policies for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "holidays_select_authenticated" on public.holidays;
create policy "holidays_select_authenticated"
  on public.holidays for select
  to authenticated using (true);

drop policy if exists "holidays_write_hr_admin" on public.holidays;
create policy "holidays_write_hr_admin"
  on public.holidays for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- employees
drop policy if exists "employees_select_authenticated" on public.employees;
create policy "employees_select_authenticated"
  on public.employees for select
  to authenticated
  using (
    public.is_reporting_line(id)
    or public.is_hr_admin()
    or public.is_finance_admin()
  );

drop policy if exists "employees_insert_hr_admin" on public.employees;
create policy "employees_insert_hr_admin"
  on public.employees for insert
  to authenticated with check (public.is_hr_admin());

drop policy if exists "employees_update_hr_admin_or_self" on public.employees;
create policy "employees_update_hr_admin_or_self"
  on public.employees for update
  to authenticated
  using (public.is_hr_admin() or id = app.current_employee_id())
  with check (public.is_hr_admin() or id = app.current_employee_id());

drop policy if exists "employees_delete_hr_admin" on public.employees;
create policy "employees_delete_hr_admin"
  on public.employees for delete
  to authenticated using (public.is_hr_admin());

-- employee_confidential
drop policy if exists "confidential_select_hr_finance_self" on public.employee_confidential;
create policy "confidential_select_hr_finance_self"
  on public.employee_confidential for select
  to authenticated
  using (
    public.is_hr_admin()
    or public.is_finance_admin()
    or employee_id = app.current_employee_id()
  );

drop policy if exists "confidential_write_hr_admin" on public.employee_confidential;
create policy "confidential_write_hr_admin"
  on public.employee_confidential for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- employee_documents
drop policy if exists "documents_select_owner_or_hr" on public.employee_documents;
create policy "documents_select_owner_or_hr"
  on public.employee_documents for select
  to authenticated
  using (
    public.is_hr_admin()
    or employee_id = app.current_employee_id()
  );

drop policy if exists "documents_insert_owner_or_hr" on public.employee_documents;
create policy "documents_insert_owner_or_hr"
  on public.employee_documents for insert
  to authenticated
  with check (
    public.is_hr_admin()
    or employee_id = app.current_employee_id()
  );

drop policy if exists "documents_delete_hr_admin" on public.employee_documents;
create policy "documents_delete_hr_admin"
  on public.employee_documents for delete
  to authenticated using (public.is_hr_admin());

-- user_roles
drop policy if exists "user_roles_select_self_or_hr" on public.user_roles;
create policy "user_roles_select_self_or_hr"
  on public.user_roles for select
  to authenticated
  using (employee_id = app.current_employee_id() or public.is_hr_admin());

drop policy if exists "user_roles_write_hr_admin" on public.user_roles;
create policy "user_roles_write_hr_admin"
  on public.user_roles for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- leave_balances
drop policy if exists "leave_balances_select_scoped" on public.leave_balances;
create policy "leave_balances_select_scoped"
  on public.leave_balances for select
  to authenticated
  using (public.is_reporting_line(employee_id) or public.is_finance_admin());

drop policy if exists "leave_balances_write_hr_admin" on public.leave_balances;
create policy "leave_balances_write_hr_admin"
  on public.leave_balances for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- leave_requests
drop policy if exists "leave_requests_select_scoped" on public.leave_requests;
create policy "leave_requests_select_scoped"
  on public.leave_requests for select
  to authenticated
  using (public.is_reporting_line(employee_id));

drop policy if exists "leave_requests_insert_self" on public.leave_requests;
create policy "leave_requests_insert_self"
  on public.leave_requests for insert
  to authenticated
  with check (employee_id = app.current_employee_id());

drop policy if exists "leave_requests_update_decider" on public.leave_requests;
create policy "leave_requests_update_decider"
  on public.leave_requests for update
  to authenticated
  using (
    public.is_hr_admin()
    or (
      public.is_reporting_line(employee_id)
      and employee_id <> app.current_employee_id()
    )
  )
  with check (
    public.is_hr_admin()
    or (
      public.is_reporting_line(employee_id)
      and employee_id <> app.current_employee_id()
    )
  );

drop policy if exists "leave_requests_delete_hr_admin" on public.leave_requests;
create policy "leave_requests_delete_hr_admin"
  on public.leave_requests for delete
  to authenticated using (public.is_hr_admin());

-- attendance_raw_punches
drop policy if exists "punches_select_scoped" on public.attendance_raw_punches;
create policy "punches_select_scoped"
  on public.attendance_raw_punches for select
  to authenticated
  using (public.is_reporting_line(employee_id));

drop policy if exists "punches_write_hr_admin" on public.attendance_raw_punches;
create policy "punches_write_hr_admin"
  on public.attendance_raw_punches for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- attendance_daily
drop policy if exists "attendance_daily_select_scoped" on public.attendance_daily;
create policy "attendance_daily_select_scoped"
  on public.attendance_daily for select
  to authenticated
  using (public.is_reporting_line(employee_id));

drop policy if exists "attendance_daily_write_hr_admin" on public.attendance_daily;
create policy "attendance_daily_write_hr_admin"
  on public.attendance_daily for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- attendance_adjustments
drop policy if exists "attendance_adjustments_select_scoped" on public.attendance_adjustments;
create policy "attendance_adjustments_select_scoped"
  on public.attendance_adjustments for select
  to authenticated
  using (public.is_reporting_line(employee_id));

drop policy if exists "attendance_adjustments_insert_self" on public.attendance_adjustments;
create policy "attendance_adjustments_insert_self"
  on public.attendance_adjustments for insert
  to authenticated
  with check (employee_id = app.current_employee_id());

drop policy if exists "attendance_adjustments_update_decider" on public.attendance_adjustments;
create policy "attendance_adjustments_update_decider"
  on public.attendance_adjustments for update
  to authenticated
  using (
    public.is_hr_admin()
    or (
      public.is_reporting_line(employee_id)
      and employee_id <> app.current_employee_id()
    )
  )
  with check (
    public.is_hr_admin()
    or (
      public.is_reporting_line(employee_id)
      and employee_id <> app.current_employee_id()
    )
  );

drop policy if exists "attendance_adjustments_delete_hr_admin" on public.attendance_adjustments;
create policy "attendance_adjustments_delete_hr_admin"
  on public.attendance_adjustments for delete
  to authenticated using (public.is_hr_admin());

-- leave_settings
drop policy if exists "leave_settings_select_authenticated" on public.leave_settings;
create policy "leave_settings_select_authenticated"
  on public.leave_settings for select
  to authenticated using (true);

drop policy if exists "leave_settings_write_hr_admin" on public.leave_settings;
create policy "leave_settings_write_hr_admin"
  on public.leave_settings for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- notifications
drop policy if exists "notifications_select_own" on public.notifications;
create policy "notifications_select_own"
  on public.notifications for select
  to authenticated
  using (employee_id = app.current_employee_id());

drop policy if exists "notifications_insert_service" on public.notifications;
create policy "notifications_insert_service"
  on public.notifications for insert
  to authenticated
  with check (true);

drop policy if exists "notifications_update_own_read_status" on public.notifications;
create policy "notifications_update_own_read_status"
  on public.notifications for update
  to authenticated
  using (employee_id = app.current_employee_id())
  with check (employee_id = app.current_employee_id());

drop policy if exists "notifications_delete_service" on public.notifications;
create policy "notifications_delete_service"
  on public.notifications for delete
  to authenticated
  using (true);

drop policy if exists "notifications_update_service" on public.notifications;
create policy "notifications_update_service"
  on public.notifications for update
  to authenticated
  using (true)
  with check (true);

-- notification_log
drop policy if exists "notification_log_select_hr" on public.notification_log;
create policy "notification_log_select_hr"
  on public.notification_log for select
  to authenticated
  using (public.is_hr_admin());

-- notification_delivery
drop policy if exists "notification_delivery_select_hr" on public.notification_delivery;
create policy "notification_delivery_select_hr"
  on public.notification_delivery for select
  to authenticated
  using (public.is_hr_admin());

-- audit_logs
drop policy if exists "audit_logs_select_hr_admin" on public.audit_logs;
create policy "audit_logs_select_hr_admin"
  on public.audit_logs for select
  to authenticated
  using (app.current_employee_role() in ('hr_admin', 'super_admin'));

-- leave_accrual_ledger
drop policy if exists "leave_accrual_ledger_select_hr" on public.leave_accrual_ledger;
create policy "leave_accrual_ledger_select_hr"
  on public.leave_accrual_ledger for select
  to authenticated
  using (public.is_hr_admin() or public.is_finance_admin());

drop policy if exists "leave_accrual_ledger_write_hr" on public.leave_accrual_ledger;
create policy "leave_accrual_ledger_write_hr"
  on public.leave_accrual_ledger for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- =============================================================================
-- Views
-- =============================================================================

drop view if exists public.directory_profiles;
create view public.directory_profiles
with (security_invoker = false, security_barrier = true) as
select
  e.id,
  e.employee_code,
  e.first_name || ' ' || e.last_name as full_name,
  e.title,
  d.name                          as department,
  e.department_id,
  l.city || ' (' || l.code || ')' as location,
  m.first_name || ' ' || m.last_name as manager_name,
  e.manager_id,
  e.work_email,
  e.avatar_url,
  e.employment_status
from public.employees e
left join public.departments d on d.id = e.department_id
left join public.locations   l on l.id = e.location_id
left join public.employees   m on m.id = e.manager_id
where e.employment_status <> 'terminated'
  and app.current_employee_id() is not null;

revoke all privileges on public.directory_profiles from public;

-- =============================================================================
-- Indexes
-- =============================================================================

create index idx_employees_manager_id  on public.employees (manager_id);
create index idx_employees_department  on public.employees (department_id);
create index idx_employees_status      on public.employees (employment_status);
create index idx_employees_first_name on public.employees (first_name);
create index idx_employees_last_name  on public.employees (last_name);
create index idx_employees_work_email  on public.employees (work_email);

create index idx_leave_requests_employee  on public.leave_requests (employee_id);
create index idx_leave_requests_status    on public.leave_requests (status);
create index idx_leave_balances_employee  on public.leave_balances (employee_id);
create index idx_leave_balances_year      on public.leave_balances (year);

create index idx_attendance_daily_employee on public.attendance_daily (employee_id, work_date);
create index idx_punches_employee_time    on public.attendance_raw_punches (employee_id, punch_timestamp);

create index idx_documents_employee on public.employee_documents (employee_id);

create index idx_audit_logs_table_record on public.audit_logs (table_name, record_id, changed_at desc);
create index idx_audit_logs_changed_at  on public.audit_logs (changed_at desc);

create index idx_notifications_employee_created_idx on public.notifications (employee_id, created_at desc);
create index idx_notifications_employee_unread_idx on public.notifications (employee_id, is_read) where (is_read = false);

create index idx_notification_log_created_idx on public.notification_log (created_at desc);

-- =============================================================================
-- Stored procedures (leave workflow)
-- =============================================================================

create or replace function public.submit_leave_request(
  p_leave_type_id uuid,
  p_start_date date,
  p_end_date date,
  p_reason text
) returns uuid
language plpgsql
as $$
declare
  v_request_id uuid;
  v_days numeric(4,1);
begin
  v_days := (p_end_date - p_start_date + 1)::numeric(4,1);
  insert into public.leave_requests (employee_id, leave_type_id, start_date, end_date, days_requested, reason, status)
  values (app.current_employee_id(), p_leave_type_id, p_start_date, p_end_date, v_days, p_reason, 'pending')
  returning id into v_request_id;
  return v_request_id;
end;
$$;

create or replace function public.decide_leave_request(
  p_request_id uuid,
  p_decision text
) returns void
language plpgsql
as $$
begin
  update public.leave_requests
  set status = p_decision::public.leave_request_status,
      decided_by = app.current_employee_id(),
      decided_at = now()
  where id = p_request_id;
end;
$$;

create or replace function public.can_decide_for(
  target_employee uuid
) returns boolean
language plpgsql
as $$
declare
  actor_emp uuid := app.current_employee_id();
begin
  if actor_emp = target_employee then
    return false;
  end if;

  if public.is_hr_admin() or public.is_org_full_access() then
    return true;
  end if;

  return public.is_reporting_line(target_employee);
end;
$$;

-- =============================================================================
-- Grants
-- =============================================================================

grant usage on schema app to hcm_app, hcm_worker, hcm_readonly;
grant execute on all functions in schema app to hcm_app, hcm_worker, hcm_readonly;
alter default privileges in schema app grant execute on functions to hcm_app, hcm_worker, hcm_readonly;

grant usage on schema public to hcm_app, hcm_worker, hcm_readonly;
grant select on all tables in schema public to hcm_readonly;
alter default privileges in schema public grant select on tables to hcm_readonly;

-- migrate:down
drop table if exists public.notification_delivery cascade;
drop table if exists public.notification_log cascade;
drop table if exists public.notifications cascade;
drop table if exists public.leave_accrual_ledger cascade;
drop table if exists public.audit_logs cascade;
drop table if exists public.attendance_adjustments cascade;
drop table if exists public.attendance_daily cascade;
drop table if exists public.attendance_raw_punches cascade;
drop table if exists public.holidays cascade;
drop table if exists public.leave_requests cascade;
drop table if exists public.leave_balances cascade;
drop table if exists public.leave_policies cascade;
drop table if exists public.leave_types cascade;
drop table if exists public.leave_settings cascade;
drop table if exists public.employee_documents cascade;
drop table if exists public.employee_confidential cascade;
drop table if exists public.user_roles cascade;
drop table if exists public.employees cascade;
drop table if exists public.departments cascade;
drop table if exists public.locations cascade;
drop view if exists public.directory_profiles cascade;
drop schema if exists app cascade;
drop type if exists public.employment_status cascade;
drop type if exists public.app_role cascade;
drop type if exists public.document_type cascade;
drop type if exists public.leave_request_status cascade;
drop type if exists public.punch_direction cascade;
drop type if exists public.attendance_adjustment_status cascade;