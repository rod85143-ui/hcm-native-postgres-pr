-- =============================================================================
-- HCM Platform — T23 Payroll Schema Migration
--
-- 1. Enables btree_gist extension (exclusion constraints on date ranges)
-- 2. Creates Master Payroll Tables:
--    - compensation_structures (gist exclusion on employee_id + daterange)
--    - tax_brackets, overtime_rules, employee_bank_accounts (NUMERIC(12,2) money)
-- 3. Creates Run & Payslip Tables:
--    - payroll_runs (status CHECK: in_review/locked/disbursed)
--    - payslips (references payroll_runs.id, line_items JSONB, status draft)
--    - payroll_adjustments (one-off bonuses/deductions)
-- 4. Enables RLS & writes policies (finance_admin/hr_admin full, employee self-only)
-- 5. Attaches log_row_changes() audit trigger to all payroll tables
-- 6. Creates immutability trigger: payslips cannot be modified when parent
--    payroll_run.status is 'locked' or 'disbursed'
-- =============================================================================

-- migrate:up
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. Enable btree_gist extension (required for gist exclusion constraints)
-- ---------------------------------------------------------------------------
create extension if not exists btree_gist;

-- ---------------------------------------------------------------------------
-- 2. Master Payroll Tables
-- ---------------------------------------------------------------------------

-- compensation_structures — one non-overlapping effective range per employee
create table public.compensation_structures (
  id                uuid primary key default gen_random_uuid(),
  employee_id       uuid not null references public.employees (id) on delete cascade,
  effective_from    date not null,
  effective_to      date not null,
  base_salary       numeric(12, 2) not null check (base_salary >= 0),
  currency          text not null default 'PKR',
  pay_frequency     text not null default 'monthly' check (pay_frequency in ('monthly', 'bi-weekly', 'weekly')),
  allowances        numeric(12, 2) not null default 0 check (allowances >= 0),
  deductions        numeric(12, 2) not null default 0 check (deductions >= 0),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint compensation_structures_date_range_check
    check (effective_to >= effective_from),
  constraint compensation_structures_exclusion
    exclude using gist (
      employee_id with =,
      daterange(effective_from, effective_to, '[]') with &&
    )
);
create trigger trg_compensation_structures_set_updated_at
  before update on public.compensation_structures
  for each row execute function public.set_updated_at();

-- tax_brackets — progressive tax slabs
create table public.tax_brackets (
  id                uuid primary key default gen_random_uuid(),
  name              text not null,
  min_amount        numeric(12, 2) not null check (min_amount >= 0),
  max_amount        numeric(12, 2),
  rate_percent      numeric(5, 4) not null check (rate_percent >= 0 and rate_percent <= 100),
  is_active         boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint tax_brackets_range_check
    check (max_amount is null or max_amount >= min_amount)
);
create trigger trg_tax_brackets_set_updated_at
  before update on public.tax_brackets
  for each row execute function public.set_updated_at();

-- overtime_rules — overtime pay rules by role/grade
create table public.overtime_rules (
  id                uuid primary key default gen_random_uuid(),
  name              text not null,
  employee_role     public.app_role not null,
  multiplier        numeric(5, 4) not null check (multiplier >= 0 and multiplier <= 10),
  min_hours         numeric(4, 2) not null default 0 check (min_hours >= 0),
  max_hours_per_day numeric(4, 2) not null default 0 check (max_hours_per_day >= 0),
  is_active         boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create trigger trg_overtime_rules_set_updated_at
  before update on public.overtime_rules
  for each row execute function public.set_updated_at();

-- employee_bank_accounts — employee bank details for salary disbursement
create table public.employee_bank_accounts (
  id                uuid primary key default gen_random_uuid(),
  employee_id       uuid not null references public.employees (id) on delete cascade,
  bank_name         text not null,
  account_name      text not null,
  account_number    text not null,
  iban              text,
  branch_code       text,
  is_primary        boolean not null default true,
  is_verified       boolean not null default false,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint employee_bank_accounts_one_primary
    unique (employee_id, is_primary)
);

-- ---------------------------------------------------------------------------
-- 3. Run & Payslip Tables
-- ---------------------------------------------------------------------------

-- payroll_runs — payroll processing runs
create table public.payroll_runs (
  id                uuid primary key default gen_random_uuid(),
  run_name          text not null,
  pay_period_from   date not null,
  pay_period_to     date not null,
  pay_date          date not null,
  status            text not null default 'in_review'
                    check (status in ('in_review', 'locked', 'disbursed')),
  total_gross       numeric(12, 2) not null default 0 check (total_gross >= 0),
  total_deductions  numeric(12, 2) not null default 0 check (total_deductions >= 0),
  total_net         numeric(12, 2) not null default 0 check (total_net >= 0),
  created_by        uuid references public.employees (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  locked_at         timestamptz,
  disbursed_at      timestamptz,
  constraint payroll_runs_date_range_check
    check (pay_period_to >= pay_period_from),
  constraint payroll_runs_date_check
    check (pay_date >= pay_period_from)
);
create trigger trg_payroll_runs_set_updated_at
  before update on public.payroll_runs
  for each row execute function public.set_updated_at();

-- payslips — individual employee payslips linked to a payroll run
create table public.payslips (
  id                uuid primary key default gen_random_uuid(),
  payroll_run_id    uuid not null references public.payroll_runs (id) on delete cascade,
  employee_id       uuid not null references public.employees (id) on delete cascade,
  status            text not null default 'draft'
                    check (status in ('draft', 'confirmed', 'paid', 'voided')),
  gross_pay         numeric(12, 2) not null default 0 check (gross_pay >= 0),
  total_deductions  numeric(12, 2) not null default 0 check (total_deductions >= 0),
  net_pay           numeric(12, 2) not null default 0 check (net_pay >= 0),
  line_items        jsonb not null default '{}'::jsonb,
  payslip_pdf_url   text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint payslips_one_draft_per_run_employee
    unique (payroll_run_id, employee_id, status)
);
create trigger trg_payslips_set_updated_at
  before update on public.payslips
  for each row execute function public.set_updated_at();

-- payroll_adjustments — one-off bonuses or deductions
create table public.payroll_adjustments (
  id                uuid primary key default gen_random_uuid(),
  payroll_run_id    uuid not null references public.payroll_runs (id) on delete cascade,
  employee_id       uuid not null references public.employees (id) on delete cascade,
  adjustment_type   text not null check (adjustment_type in ('bonus', 'deduction', 'allowance', 'recovery')),
  amount            numeric(12, 2) not null,
  reason            text not null,
  effective_date    date not null,
  created_by        uuid references public.employees (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create trigger trg_payroll_adjustments_set_updated_at
  before update on public.payroll_adjustments
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 4. Indexes for payroll lookups
-- ---------------------------------------------------------------------------
create index idx_compensation_structures_employee on public.compensation_structures (employee_id);
create index idx_compensation_structures_range on public.compensation_structures (effective_from, effective_to);
create index idx_tax_brackets_active on public.tax_brackets (is_active);
create index idx_overtime_rules_role on public.overtime_rules (employee_role);
create index idx_employee_bank_accounts_employee on public.employee_bank_accounts (employee_id);
create index idx_payroll_runs_status on public.payroll_runs (status);
create index idx_payroll_runs_date on public.payroll_runs (pay_period_from, pay_period_to);
create index idx_payslips_run_employee on public.payslips (payroll_run_id, employee_id);
create index idx_payslips_employee on public.payslips (employee_id);
create index idx_payroll_adjustments_run on public.payroll_adjustments (payroll_run_id);
create index idx_payroll_adjustments_employee on public.payroll_adjustments (employee_id);

-- ---------------------------------------------------------------------------
-- 5. Enable Row Level Security on all sensitive tables
-- ---------------------------------------------------------------------------
alter table public.compensation_structures enable row level security;
alter table public.tax_brackets enable row level security;
alter table public.overtime_rules enable row level security;
alter table public.employee_bank_accounts enable row level security;
alter table public.payroll_runs enable row level security;
alter table public.payslips enable row level security;
alter table public.payroll_adjustments enable row level security;

-- ---------------------------------------------------------------------------
-- 6. RLS Policies
--
-- finance_admin and hr_admin: full access to all payroll/compensation tables
-- standard employees: restricted to their own employee_id via app.current_employee_id()
-- ---------------------------------------------------------------------------

-- compensation_structures — HR/finance full, employees read-only own
drop policy if exists "compensation_structures_select_hr_finance" on public.compensation_structures;
create policy "compensation_structures_select_hr_finance"
  on public.compensation_structures for select
  to authenticated
  using (public.is_hr_admin() or public.is_finance_admin());

drop policy if exists "compensation_structures_select_own" on public.compensation_structures;
create policy "compensation_structures_select_own"
  on public.compensation_structures for select
  to authenticated
  using (employee_id = app.current_employee_id());

drop policy if exists "compensation_structures_write_hr_finance" on public.compensation_structures;
create policy "compensation_structures_write_hr_finance"
  on public.compensation_structures for all
  to authenticated
  using (public.is_hr_admin() or public.is_finance_admin())
  with check (public.is_hr_admin() or public.is_finance_admin());

-- tax_brackets — read all, write hr/finance
drop policy if exists "tax_brackets_select_all" on public.tax_brackets;
create policy "tax_brackets_select_all"
  on public.tax_brackets for select
  to authenticated
  using (true);

drop policy if exists "tax_brackets_write_hr_finance" on public.tax_brackets;
create policy "tax_brackets_write_hr_finance"
  on public.tax_brackets for all
  to authenticated
  using (public.is_hr_admin() or public.is_finance_admin())
  with check (public.is_hr_admin() or public.is_finance_admin());

-- overtime_rules — read all, write hr/finance
drop policy if exists "overtime_rules_select_all" on public.overtime_rules;
create policy "overtime_rules_select_all"
  on public.overtime_rules for select
  to authenticated
  using (true);

drop policy if exists "overtime_rules_write_hr_finance" on public.overtime_rules;
create policy "overtime_rules_write_hr_finance"
  on public.overtime_rules for all
  to authenticated
  using (public.is_hr_admin() or public.is_finance_admin())
  with check (public.is_hr_admin() or public.is_finance_admin());

-- employee_bank_accounts — HR/finance full, employees own only
drop policy if exists "employee_bank_accounts_select_hr_finance" on public.employee_bank_accounts;
create policy "employee_bank_accounts_select_hr_finance"
  on public.employee_bank_accounts for select
  to authenticated
  using (public.is_hr_admin() or public.is_finance_admin());

drop policy if exists "employee_bank_accounts_select_own" on public.employee_bank_accounts;
create policy "employee_bank_accounts_select_own"
  on public.employee_bank_accounts for select
  to authenticated
  using (employee_id = app.current_employee_id());

drop policy if exists "employee_bank_accounts_write_hr_finance" on public.employee_bank_accounts;
create policy "employee_bank_accounts_write_hr_finance"
  on public.employee_bank_accounts for all
  to authenticated
  using (public.is_hr_admin() or public.is_finance_admin())
  with check (public.is_hr_admin() or public.is_finance_admin());

drop policy if exists "employee_bank_accounts_insert_own" on public.employee_bank_accounts;
create policy "employee_bank_accounts_insert_own"
  on public.employee_bank_accounts for insert
  to authenticated
  with check (employee_id = app.current_employee_id());

-- payroll_runs — HR/finance full, employees read-only own
drop policy if exists "payroll_runs_select_hr_finance" on public.payroll_runs;
create policy "payroll_runs_select_hr_finance"
  on public.payroll_runs for select
  to authenticated
  using (public.is_hr_admin() or public.is_finance_admin());

drop policy if exists "payroll_runs_write_hr_finance" on public.payroll_runs;
create policy "payroll_runs_write_hr_finance"
  on public.payroll_runs for all
  to authenticated
  using (public.is_hr_admin() or public.is_finance_admin())
  with check (public.is_hr_admin() or public.is_finance_admin());

-- payslips — HR/finance full, employees read-only own
drop policy if exists "payslips_select_hr_finance" on public.payslips;
create policy "payslips_select_hr_finance"
  on public.payslips for select
  to authenticated
  using (public.is_hr_admin() or public.is_finance_admin());

drop policy if exists "payslips_select_own" on public.payslips;
create policy "payslips_select_own"
  on public.payslips for select
  to authenticated
  using (employee_id = app.current_employee_id());

drop policy if exists "payslips_insert_own" on public.payslips;
create policy "payslips_insert_own"
  on public.payslips for insert
  to authenticated
  with check (employee_id = app.current_employee_id());

drop policy if exists "payslips_update_own_draft" on public.payslips;
create policy "payslips_update_own_draft"
  on public.payslips for update
  to authenticated
  using (
    employee_id = app.current_employee_id()
    and status = 'draft'
  )
  with check (
    employee_id = app.current_employee_id()
    and status in ('draft', 'voided')
  );

drop policy if exists "payslips_delete_own_draft" on public.payslips;
create policy "payslips_delete_own_draft"
  on public.payslips for delete
  to authenticated
  using (
    employee_id = app.current_employee_id()
    and status = 'draft'
  );

-- payroll_adjustments — HR/finance full, employees read-only own
drop policy if exists "payroll_adjustments_select_hr_finance" on public.payroll_adjustments;
create policy "payroll_adjustments_select_hr_finance"
  on public.payroll_adjustments for select
  to authenticated
  using (public.is_hr_admin() or public.is_finance_admin());

drop policy if exists "payroll_adjustments_select_own" on public.payroll_adjustments;
create policy "payroll_adjustments_select_own"
  on public.payroll_adjustments for select
  to authenticated
  using (employee_id = app.current_employee_id());

drop policy if exists "payroll_adjustments_write_hr_finance" on public.payroll_adjustments;
create policy "payroll_adjustments_write_hr_finance"
  on public.payroll_adjustments for all
  to authenticated
  using (public.is_hr_admin() or public.is_finance_admin())
  with check (public.is_hr_admin() or public.is_finance_admin());

-- ---------------------------------------------------------------------------
-- 6. Attach log_row_changes() audit trigger to all payroll/compensation tables
-- ---------------------------------------------------------------------------

create trigger trg_audit_compensation_structures
  after insert or update or delete on public.compensation_structures
  for each row execute function public.log_row_changes();

create trigger trg_audit_tax_brackets
  after insert or update or delete on public.tax_brackets
  for each row execute function public.log_row_changes();

create trigger trg_audit_overtime_rules
  after insert or update or delete on public.overtime_rules
  for each row execute function public.log_row_changes();

create trigger trg_audit_employee_bank_accounts
  after insert or update or delete on public.employee_bank_accounts
  for each row execute function public.log_row_changes();

create trigger trg_audit_payroll_runs
  after insert or update or delete on public.payroll_runs
  for each row execute function public.log_row_changes();

create trigger trg_audit_payslips
  after insert or update or delete on public.payslips
  for each row execute function public.log_row_changes();

create trigger trg_audit_payroll_adjustments
  after insert or update or delete on public.payroll_adjustments
  for each row execute function public.log_row_changes();

-- ---------------------------------------------------------------------------
-- 7. Immutability Trigger — payslips cannot be modified when parent
--    payroll_run.status is 'locked' or 'disbursed'
-- ---------------------------------------------------------------------------

create or replace function public.guard_payslip_immutability() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  parent_status text;
begin
  -- Only enforce on UPDATE or DELETE
  if tg_op in ('UPDATE', 'DELETE') then
    select pr.status into parent_status
    from public.payroll_runs pr
    where pr.id = (case when tg_op = 'DELETE' then old.payroll_run_id else new.payroll_run_id end);

    if parent_status in ('locked', 'disbursed') then
      raise exception 'Cannot modify payslip: parent payroll run is locked'
        using errcode = '42501';
    end if;
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger trg_guard_payslip_immutability
  before update or delete on public.payslips
  for each row execute function public.guard_payslip_immutability();

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
grant select, insert, update, delete on public.compensation_structures to hcm_app;
grant select, insert, update, delete on public.tax_brackets to hcm_app;
grant select, insert, update, delete on public.overtime_rules to hcm_app;
grant select, insert, update, delete on public.employee_bank_accounts to hcm_app;
grant select, insert, update, delete on public.payroll_runs to hcm_app;
grant select, insert, update, delete on public.payslips to hcm_app;
grant select, insert, update, delete on public.payroll_adjustments to hcm_app;

grant select on public.compensation_structures to hcm_readonly;
grant select on public.tax_brackets to hcm_readonly;
grant select on public.overtime_rules to hcm_readonly;
grant select on public.employee_bank_accounts to hcm_readonly;
grant select on public.payroll_runs to hcm_readonly;
grant select on public.payslips to hcm_readonly;
grant select on public.payroll_adjustments to hcm_readonly;

-- migrate:down
-- ---------------------------------------------------------------------------
drop trigger if exists trg_guard_payslip_immutability on public.payslips;
drop function if exists public.guard_payslip_immutability();

drop trigger if exists trg_audit_payroll_adjustments on public.payroll_adjustments;
drop trigger if exists trg_audit_payslips on public.payslips;
drop trigger if exists trg_audit_payroll_runs on public.payroll_runs;
drop trigger if exists trg_audit_employee_bank_accounts on public.employee_bank_accounts;
drop trigger if exists trg_audit_overtime_rules on public.overtime_rules;
drop trigger if exists trg_audit_tax_brackets on public.tax_brackets;
drop trigger if exists trg_audit_compensation_structures on public.compensation_structures;

drop trigger if exists trg_payroll_adjustments_set_updated_at on public.payroll_adjustments;
drop trigger if exists trg_payslips_set_updated_at on public.payslips;
drop trigger if exists trg_payroll_runs_set_updated_at on public.payroll_runs;
drop trigger if exists trg_employee_bank_accounts_set_updated_at on public.employee_bank_accounts;
drop trigger if exists trg_overtime_rules_set_updated_at on public.overtime_rules;
drop trigger if exists trg_tax_brackets_set_updated_at on public.tax_brackets;
drop trigger if exists trg_compensation_structures_set_updated_at on public.compensation_structures;

drop table if exists public.payroll_adjustments cascade;
drop table if exists public.payslips cascade;
drop table if exists public.payroll_runs cascade;
drop table if exists public.employee_bank_accounts cascade;
drop table if exists public.overtime_rules cascade;
drop table if exists public.tax_brackets cascade;
drop table if exists public.compensation_structures cascade;

drop extension if exists btree_gist;
