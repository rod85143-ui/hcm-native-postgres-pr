-- =============================================================================
-- HCM Platform — T25 Payroll Admin SQL Functions
-- Defines stored procedures called by Payroll Admin API routes:
--   enqueue_payroll_draft, get_job_status, transition_payroll_status,
--   get_mom_variance, add_payroll_adjustment
-- =============================================================================

-- migrate:up
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. enqueue_payroll_draft — Create a new payroll run in 'in_review' status
-- ---------------------------------------------------------------------------

create or replace function public.enqueue_payroll_draft(
  p_run_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_run_id uuid;
begin
  -- Upsert: create if not exists, otherwise return existing id
  insert into public.payroll_runs (
    id, run_name, pay_period_from, pay_period_to, pay_date,
    status, total_gross, total_deductions, total_net, created_by,
    created_at, updated_at
  )
  values (
    p_run_id,
    'Payroll Run ' || to_char(now(), 'YYYY-MM'),
    date_trunc('month', now())::date,
    (date_trunc('month', now()) + interval '1 month - 1 day')::date,
    (date_trunc('month', now()) + interval '1 month - 1 day')::date,
    'in_review',
    0, 0, 0,
    app.current_employee_id(),
    now(), now()
  )
  on conflict (id) do nothing
  returning id into v_run_id;

  if v_run_id is null then
    select id into v_run_id from public.payroll_runs where id = p_run_id;
  end if;

  return v_run_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. get_job_status — Return payroll run details for status polling
-- ---------------------------------------------------------------------------

create or replace function public.get_job_status(
  p_job_id uuid
)
returns table (
  job_id uuid,
  status text,
  run_name text,
  pay_period_from date,
  pay_period_to date,
  pay_date date,
  total_gross numeric(12,2),
  total_deductions numeric(12,2),
  total_net numeric(12,2),
  created_at timestamptz,
  updated_at timestamptz,
  locked_at timestamptz,
  disbursed_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  return query
  select
    id, status, run_name, pay_period_from, pay_period_to, pay_date,
    total_gross, total_deductions, total_net,
    created_at, updated_at, locked_at, disbursed_at
  from public.payroll_runs
  where id = p_job_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. transition_payroll_status — Transition payroll run status
--   Valid path: in_review -> locked -> disbursed
-- ---------------------------------------------------------------------------

create or replace function public.transition_payroll_status(
  p_run_id uuid,
  p_new_status text
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_current_status text;
  v_now timestamptz := now();
begin
  select status into v_current_status
  from public.payroll_runs
  where id = p_run_id;

  if v_current_status is null then
    raise exception 'Payroll run not found: %', p_run_id
      using errcode = 'P0001';
  end if;

  -- Validate sequential transition
  case
    when v_current_status = 'in_review' then
      if p_new_status not in ('locked') then
        raise exception 'Invalid transition from in_review to %', p_new_status
          using errcode = '42501';
      end if;

    when v_current_status = 'locked' then
      if p_new_status not in ('disbursed') then
        raise exception 'Invalid transition from locked to %', p_new_status
          using errcode = '42501';
      end if;

    when v_current_status = 'disbursed' then
      raise exception 'Cannot transition from disbursed status'
        using errcode = '42501';

    else
      raise exception 'Invalid current status: %', v_current_status
        using errcode = '42501';
  end case;

  update public.payroll_runs
  set status = p_new_status,
      updated_at = v_now,
      locked_at = case when p_new_status = 'locked' then v_now else locked_at end,
      disbursed_at = case when p_new_status = 'disbursed' then v_now else disbursed_at end
  where id = p_run_id;

  return p_new_status;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. get_mom_variance — Month-over-month variance between two payroll runs
-- ---------------------------------------------------------------------------

create or replace function public.get_mom_variance(
  p_current_id uuid,
  p_prev_id uuid
)
returns table (
  employee_id uuid,
  employee_code text,
  first_name text,
  last_name text,
  current_gross numeric(12,2),
  current_net numeric(12,2),
  prev_gross numeric(12,2),
  prev_net numeric(12,2),
  gross_delta numeric(12,2),
  net_delta numeric(12,2),
  gross_delta_percent numeric(12,4),
  net_delta_percent numeric(12,4)
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  return query
  with current_slips as (
    select p.employee_id, p.gross_pay, p.net_pay
    from public.payslips p
    where p.payroll_run_id = p_current_id
  ),
  prev_slips as (
    select p.employee_id, p.gross_pay, p.net_pay
    from public.payslips p
    where p.payroll_run_id = p_prev_id
  )
  select
    e.id as employee_id,
    e.employee_code,
    e.first_name,
    e.last_name,
    coalesce(cs.gross_pay, 0) as current_gross,
    coalesce(cs.net_pay, 0) as current_net,
    coalesce(ps.gross_pay, 0) as prev_gross,
    coalesce(ps.net_pay, 0) as prev_net,
    coalesce(cs.gross_pay, 0) - coalesce(ps.gross_pay, 0) as gross_delta,
    coalesce(cs.net_pay, 0) - coalesce(ps.net_pay, 0) as net_delta,
    case
      when coalesce(ps.gross_pay, 0) = 0 then null
      else round(
        (coalesce(cs.gross_pay, 0) - coalesce(ps.gross_pay, 0))::numeric
        / nullif(coalesce(ps.gross_pay, 0), 0) * 100, 4
      )
    end as gross_delta_percent,
    case
      when coalesce(ps.net_pay, 0) = 0 then null
      else round(
        (coalesce(cs.net_pay, 0) - coalesce(ps.net_pay, 0))::numeric
        / nullif(coalesce(ps.net_pay, 0), 0) * 100, 4
      )
    end as net_delta_percent
  from public.employees e
  left join current_slips cs on cs.employee_id = e.id
  left join prev_slips ps on ps.employee_id = e.id
  where coalesce(cs.gross_pay, 0) <> 0
     or coalesce(ps.gross_pay, 0) <> 0;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. add_payroll_adjustment — Add a one-off adjustment to a payroll run
-- ---------------------------------------------------------------------------

create or replace function public.add_payroll_adjustment(
  p_payroll_run_id uuid,
  p_employee_id uuid,
  p_adjustment_type text,
  p_amount numeric(12,2),
  p_reason text,
  p_effective_date date,
  p_created_by uuid
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_adjustment_id uuid := gen_random_uuid();
begin
  insert into public.payroll_adjustments (
    id, payroll_run_id, employee_id, adjustment_type,
    amount, reason, effective_date, created_by,
    created_at, updated_at
  )
  values (
    v_adjustment_id,
    p_payroll_run_id,
    p_employee_id,
    p_adjustment_type,
    p_amount,
    p_reason,
    p_effective_date,
    p_created_by,
    now(), now()
  );

  return v_adjustment_id;
end;
$$;
