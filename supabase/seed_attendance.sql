-- =============================================================================
-- Sprint-1 demo enrichment seed: attendance, leave requests, audit history.
--
-- Safe to run multiple times (idempotent):
--   * attendance_daily  → ON CONFLICT (employee_id, work_date) DO NOTHING
--   * leave_requests    → WHERE NOT EXISTS guards on (employee, type, range)
--   * audit UPDATE      → guarded by the old value (fires once)
--
-- Run in Supabase Dashboard → SQL Editor AFTER supabase/seed.sql (and/or the
-- Python ETL). Runs as postgres (bypasses RLS by design for seeding).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1) attendance_daily — ~2 months of work days (Mon 2026-10-26 .. Fri 2026-12-18)
--    Deterministic pseudo-random pattern from hashtext(employee_code || date):
--    ~70% present, ~12% late, ~7% remote, ~7% absent; staff marked on_leave
--    in `employees` get on_leave attendance rows.
-- ---------------------------------------------------------------------------
insert into public.attendance_daily
  (employee_id, work_date, first_in, last_out, minutes_worked, status)
select
  e.id,
  d::date,
  case a.status
    when 'present' then make_time(8, 48 + a.h % 12, 0)
    when 'late'    then make_time(9, 15 + a.h % 45, 0)
    when 'remote'  then make_time(9, a.h % 30, 0)
  end,
  case a.status
    when 'present' then make_time(17 + a.h % 2, a.h % 60, 0)
    when 'late'    then make_time(18, 10 + a.h % 45, 0)
    when 'remote'  then make_time(17, 30 + a.h % 25, 0)
  end,
  case a.status
    when 'present' then 455 + a.h % 90
    when 'late'    then 400 + a.h % 45
    when 'remote'  then 440 + a.h % 60
  end,
  a.status
from public.employees e
cross join generate_series('2026-10-26'::date, '2026-12-18'::date, interval '1 day') d
cross join lateral (
  select
    abs(hashtext(e.employee_code || d::text)) as seed,
    case
      when e.employment_status = 'on_leave' then 'on_leave'
      when abs(hashtext(e.employee_code || d::text)) % 100 >= 93 then 'absent'
      when abs(hashtext(e.employee_code || d::text)) % 100 >= 86 then 'remote'
      when abs(hashtext(e.employee_code || d::text)) % 100 >= 74 then 'late'
      else 'present'
    end as status
) a
where extract(isodow from d) < 6                     -- Mon–Fri only
  and e.employment_status in ('active', 'probation', 'on_leave')
on conflict (employee_id, work_date) do nothing;

-- ---------------------------------------------------------------------------
-- 2) leave_requests for the migrated cohort (incl. pending approvals so the
--    Leave Management screen and the dashboard stat show live workflow state)
-- ---------------------------------------------------------------------------
insert into public.leave_requests
  (employee_id, leave_type_id, start_date, end_date, days_requested,
   status, reason, decided_by, decided_at)
select
  (select id from public.employees    where employee_code = r.emp),
  (select id from public.leave_types  where code = r.ltype),
  r.start_date, r.end_date, r.days,
  r.status::public.leave_request_status, r.reason,
  (select id from public.employees    where employee_code = r.decider),
  r.decided_at
from (values
  ('EMP-0013', 'AL', '2026-12-21'::date, '2026-12-31'::date, 9, 'approved', 'Year-end family travel',       'EMP-0002', '2026-12-03T09:15:00Z'::timestamptz),
  ('EMP-0014', 'SL', '2026-12-09'::date, '2026-12-10'::date, 2, 'approved', 'Flu — doctor advised rest',     'EMP-0003', '2026-12-08T16:40:00Z'::timestamptz),
  ('EMP-0019', 'AL', '2026-12-27'::date, '2026-12-31'::date, 5, 'pending',  'Wedding in the family',         null,       null),
  ('EMP-0022', 'CL', '2026-12-16'::date, '2026-12-16'::date, 1, 'pending',  'Personal errand',              null,       null),
  ('EMP-0026', 'SL', '2026-12-14'::date, '2026-12-15'::date, 2, 'pending',  'Dental procedure',             null,       null),
  ('EMP-0029', 'AL', '2027-01-04'::date, '2027-01-07'::date, 4, 'rejected', 'Requested during freeze window','EMP-0003', '2026-11-30T11:05:00Z'::timestamptz)
) as r(emp, ltype, start_date, end_date, days, status, reason, decider, decided_at)
where not exists (
  select 1 from public.leave_requests lr
  where lr.employee_id    = (select id from public.employees   where employee_code = r.emp)
    and lr.leave_type_id  = (select id from public.leave_types where code = r.ltype)
    and lr.start_date     = r.start_date
);

-- ---------------------------------------------------------------------------
-- 3) Audit history (HCM-T9): a real, human-initiated balance correction.
--    The AFTER-UPDATE trigger on leave_balances snapshots before/after JSONB
--    into audit_logs (changed_by = auth.uid() when done from a signed-in UI
--    session; null when applied from the SQL console).
--    Guard `used_days = 3` makes it fire exactly once.
-- ---------------------------------------------------------------------------
update public.leave_balances
   set used_days = 4, updated_at = now()
 where employee_id   = (select id from public.employees   where employee_code = 'EMP-0008')
   and leave_type_id = (select id from public.leave_types where code = 'AL')
   and year = 2026
   and used_days = 3;

-- Verify:
--   select count(*) from public.attendance_daily;
--   select status, count(*) from public.attendance_daily group by status;
--   select * from public.audit_logs order by changed_at desc limit 10;
