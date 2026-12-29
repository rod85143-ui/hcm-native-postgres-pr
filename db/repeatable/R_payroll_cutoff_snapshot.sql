-- =============================================================================
-- HCM Platform — T24 Payroll Cutoff Snapshot Function (Repeatable)
--
-- Recomputable snapshot of payroll-relevant data for a given pay period.
-- Parameters:
--   p_period_start DATE  -- First day of the pay period (inclusive)
--   p_period_end   DATE  -- Last day of the pay period (inclusive)
--   p_cutoff_date  DATE  -- Cutoff date; only records with
--                         created_at/updated_at <= p_cutoff_date are considered
--
-- Returns one row per active employee with:
--   employee_id, employee_code, work_email, first_name, last_name,
--   base_salary, allowances, deductions, employment_status, hire_date,
--   worked_days, overtime_minutes, late_count,
--   paid_leave_days, unpaid_leave_days
--
-- This function is REPEATABLE: it can be re-run safely and always produces
-- the same result for the same input parameters.
-- =============================================================================

-- migrate:up
-- ---------------------------------------------------------------------------

create or replace function public.r_payroll_cutoff_snapshot(
    p_period_start date,
    p_period_end   date,
    p_cutoff_date  date
)
returns table (
    employee_id        uuid,
    employee_code      text,
    work_email         text,
    first_name         text,
    last_name          text,
    title              text,
    base_salary        numeric(12, 2),
    allowances         numeric(12, 2),
    deductions         numeric(12, 2),
    employment_status  public.employment_status,
    hire_date          date,
    worked_days        integer,
    overtime_minutes   integer,
    late_count         integer,
    paid_leave_days    numeric(4, 1),
    unpaid_leave_days  numeric(4, 1)
)
language plpgsql
set search_path = pg_catalog, public
as $$
declare
begin
    return query
    with active_employees as (
        select e.id, e.employee_code, e.work_email, e.first_name, e.last_name,
               e.title, e.employment_status, e.hire_date
        from public.employees e
        where e.employment_status = 'active'
          and e.hire_date <= p_period_end
          and (e.termination_date is null or e.termination_date >= p_period_start)
    ),
    emp_compensation as (
        select c.employee_id,
               c.base_salary,
               c.allowances,
               c.deductions
        from public.compensation_structures c
        where c.effective_from <= p_period_end
          and c.effective_to >= p_period_start
    ),
    emp_attendance as (
        select a.employee_id,
               count(*) filter (where a.status = 'present') as worked_days,
               coalesce(sum(a.minutes_worked), 0) as total_minutes_worked,
               count(*) filter (where a.status = 'late') as late_count
        from public.attendance_daily a
        where a.work_date between p_period_start and p_period_end
          and a.status in ('present', 'late', 'absent')
          and a.created_at <= p_cutoff_date
        group by a.employee_id
    ),
    emp_overtime as (
        -- Overtime minutes derived from attendance_daily where minutes_worked
        -- exceeds standard daily minutes (8 hours = 480 minutes). The excess
        -- is treated as overtime minutes.
        select a.employee_id,
               sum(greatest(a.minutes_worked - 480, 0)) as overtime_minutes
        from public.attendance_daily a
        where a.work_date between p_period_start and p_period_end
          and a.status = 'present'
          and a.minutes_worked > 480
          and a.created_at <= p_cutoff_date
        group by a.employee_id
    ),
    emp_leave as (
        select lr.employee_id,
               sum(case when lt.is_paid then lr.days_requested else 0 end) as paid_leave_days,
               sum(case when not lt.is_paid then lr.days_requested else 0 end) as unpaid_leave_days
        from public.leave_requests lr
        join public.leave_types lt on lt.id = lr.leave_type_id
        where lr.start_date between p_period_start and p_period_end
          and lr.end_date   between p_period_start and p_period_end
          and lr.status = 'approved'
          and lr.created_at <= p_cutoff_date
        group by lr.employee_id
    )
    select
        e.id                         as employee_id,
        e.employee_code              as employee_code,
        e.work_email                 as work_email,
        e.first_name                 as first_name,
        e.last_name                  as last_name,
        e.title                      as title,
        coalesce(c.base_salary, 0)   as base_salary,
        coalesce(c.allowances, 0)    as allowances,
        coalesce(c.deductions, 0)    as deductions,
        e.employment_status          as employment_status,
        e.hire_date                  as hire_date,
        coalesce(a.worked_days, 0)   as worked_days,
        coalesce(o.overtime_minutes, 0) as overtime_minutes,
        coalesce(a.late_count, 0)    as late_count,
        coalesce(l.paid_leave_days, 0)   as paid_leave_days,
        coalesce(l.unpaid_leave_days, 0) as unpaid_leave_days
    from active_employees e
    left join emp_compensation c on c.employee_id = e.id
    left join emp_attendance a   on a.employee_id = e.id
    left join emp_overtime o     on o.employee_id = e.id
    left join emp_leave l        on l.employee_id = e.id
    order by e.employee_code;

end;
$$;

-- migrate:down
-- ---------------------------------------------------------------------------
drop function if exists public.r_payroll_cutoff_snapshot(date, date, date);
