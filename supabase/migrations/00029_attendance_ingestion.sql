-- =============================================================================
-- HCM-T14: Web & Biometric Attendance Ingestion Pipeline.
--
-- Adds:
--   1. public.shift_definitions — configurable shift policy (start/end times,
--      grace window, overtime threshold, weekend days).
--   2. public.attendance_exceptions — one row per detected exception per
--      employee per day (missing_out_punch, late_arrival, early_departure,
--      overtime_pending).
--   3. public.attendance_daily.exception_flags — denormalized array of
--      exception flag codes for fast lookup on the daily record.
--
-- Non-destructive: only adds tables/columns/indexes; no existing data is
-- modified or removed.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Shift definitions (company default + optional department overrides)
-- ---------------------------------------------------------------------------
create type public.shift_exception_flag as enum (
  'missing_out_punch',
  'late_arrival',
  'early_departure',
  'overtime_pending'
);

create table public.shift_definitions (
  id              uuid primary key default gen_random_uuid(),
  department_id   uuid references public.departments (id) on delete cascade,
  shift_name      text not null default 'Standard',
  shift_start     time not null default '09:00:00',
  shift_end       time not null default '17:30:00',
  grace_minutes   integer not null default 15 check (grace_minutes >= 0),
  ot_threshold_hours numeric(4, 2) not null default 9.00
    check (ot_threshold_hours > 0),
  weekend_days    integer[] not null default '{6,7}',  -- Saturday=6, Sunday=7
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint shift_definitions_scope unique (department_id, shift_name)
);
create trigger trg_shift_definitions_set_updated_at
  before update on public.shift_definitions
  for each row execute function public.set_updated_at();

-- Company default shift (NULL department = applies to all employees).
insert into public.shift_definitions (department_id, shift_name, shift_start, shift_end, grace_minutes, ot_threshold_hours, weekend_days)
values (null, 'Standard', '09:00:00', '17:30:00', 15, 9.00, '{6,7}')
on conflict do nothing;

alter table public.shift_definitions enable row level security;

drop policy if exists "shift_definitions_select_scoped" on public.shift_definitions;
create policy "shift_definitions_select_scoped"
  on public.shift_definitions for select
  to authenticated
  using (public.is_reporting_line(employee_id) or public.is_hr_admin());

drop policy if exists "shift_definitions_write_hr_admin" on public.shift_definitions;
create policy "shift_definitions_write_hr_admin"
  on public.shift_definitions for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- ---------------------------------------------------------------------------
-- 2. exception_flags column on attendance_daily
-- ---------------------------------------------------------------------------
alter table public.attendance_daily
  add column if not exists exception_flags public.shift_exception_flag[];

comment on column public.attendance_daily.exception_flags is
  'Array of exception flag codes detected for this daily record.
   Values: missing_out_punch, late_arrival, early_departure, overtime_pending.';

create index if not exists idx_attendance_daily_exception_flags
  on public.attendance_daily using gin (exception_flags);

-- ---------------------------------------------------------------------------
-- 3. Attendance exceptions table (one row per detected exception)
-- ---------------------------------------------------------------------------
create table public.attendance_exceptions (
  id              uuid primary key default gen_random_uuid(),
  employee_id     uuid not null references public.employees (id) on delete cascade,
  work_date       date not null,
  exception_flag  public.shift_exception_flag not null,
  description     text not null,
  severity        text not null default 'medium'
    check (severity in ('low', 'medium', 'high')),
  source_punch_ids uuid[] not null default '{}',
  resolved        boolean not null default false,
  resolved_by     uuid references public.employees (id) on delete set null,
  resolved_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint attendance_exceptions_unique
    unique (employee_id, work_date, exception_flag)
);
create trigger trg_attendance_exceptions_set_updated_at
  before update on public.attendance_exceptions
  for each row execute function public.set_updated_at();

-- Every exception change is audited (HCM-T9 pattern).
create trigger trg_audit_attendance_exceptions
  after insert or update or delete on public.attendance_exceptions
  for each row execute function public.log_row_changes();

alter table public.attendance_exceptions enable row level security;

drop policy if exists "attendance_exceptions_select_scoped" on public.attendance_exceptions;
create policy "attendance_exceptions_select_scoped"
  on public.attendance_exceptions for select
  to authenticated
  using (public.is_reporting_line(employee_id) or public.is_hr_admin());

drop policy if exists "attendance_exceptions_insert_hr_admin" on public.attendance_exceptions;
create policy "attendance_exceptions_insert_hr_admin"
  on public.attendance_exceptions for insert
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "attendance_exceptions_update_resolve" on public.attendance_exceptions;
create policy "attendance_exceptions_update_resolve"
  on public.attendance_exceptions for update
  to authenticated
  using (
    public.is_hr_admin()
    or (public.is_reporting_line(employee_id) and not resolved)
  )
  with check (
    public.is_hr_admin()
    or (public.is_reporting_line(employee_id) and not resolved)
  );

drop policy if exists "attendance_exceptions_delete_hr_admin" on public.attendance_exceptions;
create policy "attendance_exceptions_delete_hr_admin"
  on public.attendance_exceptions for delete
  to authenticated using (public.is_hr_admin());

create index if not exists idx_attendance_exceptions_employee_date
  on public.attendance_exceptions (employee_id, work_date);
create index if not exists idx_attendance_exceptions_flag
  on public.attendance_exceptions (exception_flag);
create index if not exists idx_attendance_exceptions_unresolved
  on public.attendance_exceptions (employee_id, work_date)
  where not resolved;

-- ---------------------------------------------------------------------------
-- 4. Indexes for attendance_raw_punches deduplication lookups
-- ---------------------------------------------------------------------------
create index if not exists idx_punches_employee_time_direction
  on public.attendance_raw_punches (employee_id, punch_timestamp, direction);

comment on table public.shift_definitions is
  'Shift policy: standard start/end times, grace window, overtime threshold, weekend days. NULL department_id = company default.';

comment on table public.attendance_exceptions is
  'One row per detected attendance exception per employee per day. All changes audited.';
