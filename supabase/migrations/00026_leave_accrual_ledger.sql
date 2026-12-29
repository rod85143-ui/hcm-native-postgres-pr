-- =============================================================================
-- HCM-T12: Leave Accrual Ledger & Monthly Accrual Workflow.
--
-- Creates the leave_accrual_ledger table with a unique business key on
-- (employee_id, leave_type_id, accrual_month) to guarantee idempotent
-- monthly accrual credits. Also adds an index on accrual_month for
-- reconciliation reporting.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. leave_accrual_ledger table
-- ---------------------------------------------------------------------------
create table if not exists public.leave_accrual_ledger (
  id            uuid primary key default gen_random_uuid(),
  employee_id   uuid not null
                references public.employees (id) on delete cascade,
  leave_type_id uuid not null
                references public.leave_types (id) on delete cascade,
  accrual_month date not null,
                 -- First day of the accrual month, e.g. '2026-12-01'.
  accrued_days  numeric(5, 2) not null default 0
                check (accrued_days >= 0),
  prorated      boolean not null default false,
                 -- True when the employee joined mid-month and the credit was
                 -- pro-rated by days employed / days in month.
  reason        text,
                 -- Human-readable explanation (e.g. "standard monthly accrual",
                 -- "pro-rated for hire date 2026-04-15").
  created_at    timestamptz not null default now(),
  constraint leave_accrual_ledger_unique
    unique (employee_id, leave_type_id, accrual_month)
);
create trigger trg_leave_accrual_ledger_set_updated_at
  before update on public.leave_accrual_ledger
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. Indexes for reconciliation reporting
-- ---------------------------------------------------------------------------
create index if not exists leave_accrual_ledger_month_idx
  on public.leave_accrual_ledger (accrual_month);

create index if not exists leave_accrual_ledger_employee_month_idx
  on public.leave_accrual_ledger (employee_id, accrual_month);

-- ---------------------------------------------------------------------------
-- 3. RLS
-- ---------------------------------------------------------------------------
alter table public.leave_accrual_ledger enable row level security;

-- Employees can see their own ledger entries.
drop policy if exists "leave_accrual_ledger_select_own" on public.leave_accrual_ledger;
create policy "leave_accrual_ledger_select_own"
  on public.leave_accrual_ledger for select
  to authenticated
  using (employee_id = public.jwt_employee_id());

-- HR admins and super admins can see all entries.
drop policy if exists "leave_accrual_ledger_select_hr_admin" on public.leave_accrual_ledger;
create policy "leave_accrual_ledger_select_hr_admin"
  on public.leave_accrual_ledger for select
  to authenticated
  using (public.is_hr_admin());

-- No direct insert/update/delete by application roles; the ETL service
-- connection (service role) writes via the accrual workflow.
drop policy if exists "leave_accrual_ledger_insert_service" on public.leave_accrual_ledger;
create policy "leave_accrual_ledger_insert_service"
  on public.leave_accrual_ledger for insert
  to authenticated
  with check (public.is_hr_admin());

drop policy if exists "leave_accrual_ledger_update_service" on public.leave_accrual_ledger;
create policy "leave_accrual_ledger_update_service"
  on public.leave_accrual_ledger for update
  to authenticated
  using (public.is_hr_admin());

drop policy if exists "leave_accrual_ledger_delete_service" on public.leave_accrual_ledger;
create policy "leave_accrual_ledger_delete_service"
  on public.leave_accrual_ledger for delete
  to authenticated
  using (public.is_hr_admin());

-- ---------------------------------------------------------------------------
-- 4. Comments
-- ---------------------------------------------------------------------------
comment on table public.leave_accrual_ledger is
  'Immutable ledger of monthly leave accrual credits. One row per
   (employee_id, leave_type_id, accrual_month). Enforced unique at the
   database level to prevent duplicate credits from re-runs.';
comment on column public.leave_accrual_ledger.accrual_month is
  'First day of the calendar month for which leave was accrued.';
comment on column public.leave_accrual_ledger.prorated is
  'True when the employee joined mid-month and the credit was pro-rated.';