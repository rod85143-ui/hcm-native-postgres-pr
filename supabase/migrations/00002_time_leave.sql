-- =============================================================================
-- HCM-T3 (part 2): Time/Leave DDL — leave_types, leave_policies,
-- leave_balances, leave_requests, holidays, attendance_raw_punches,
-- attendance_daily. RLS enabled on creation.
-- =============================================================================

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

-- ---------------------------------------------------------------------------
-- leave_policies (department-specific override; NULL department = company default)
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

-- ---------------------------------------------------------------------------
-- leave_balances (one row per employee / type / year)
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

-- ---------------------------------------------------------------------------
-- attendance_raw_punches (append-only device feed)
-- ---------------------------------------------------------------------------
create table public.attendance_raw_punches (
  id              uuid primary key default gen_random_uuid(),
  employee_id     uuid not null references public.employees (id) on delete cascade,
  punch_timestamp timestamptz not null,
  direction       public.punch_direction not null default 'in',
  source          text,
  created_at      timestamptz not null default now()
);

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

-- ---------------------------------------------------------------------------
-- RLS on creation — zero unprotected tables
-- ---------------------------------------------------------------------------
alter table public.leave_types             enable row level security;
alter table public.leave_policies          enable row level security;
alter table public.leave_balances          enable row level security;
alter table public.leave_requests          enable row level security;
alter table public.holidays                enable row level security;
alter table public.attendance_raw_punches  enable row level security;
alter table public.attendance_daily        enable row level security;
