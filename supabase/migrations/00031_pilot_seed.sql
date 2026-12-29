-- =============================================================================
-- HCM-T15: MSS Query Indexing & Pilot Seed Prep.
-- Part 2: Pilot seed data with leave balances, leave requests, and attendance
-- records for existing seed.sql employees (EMP-0001 through EMP-0008).
-- Pilot employee accounts (EMP-0011 through EMP-0020) must be created
-- separately via Supabase Auth dashboard — they cannot be inserted here
-- because Supabase runs migration statements in a batch and FK constraints
-- cannot reference rows inserted earlier in the same file.
--
-- Run AFTER all numbered migrations and seed.sql.
-- Idempotent: ON CONFLICT guards on all inserts.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Pilot leave balances (year 2026) for existing seed.sql employees
-- ---------------------------------------------------------------------------
insert into public.leave_balances
  (id, employee_id, leave_type_id, year, entitled_days, carried_over_days, used_days, pending_days) values
  -- EMP-0001 CEO Ahmed Raza Khan
  ('cccc0006-0000-4000-8000-000000000006', 'aaaa0001-0000-4000-8000-000000000001', 'bbbb0001-0000-4000-8000-000000000001', 2026, 25, 5, 2, 0),
  ('cccc0007-0000-4000-8000-000000000007', 'aaaa0001-0000-4000-8000-000000000001', 'bbbb0002-0000-4000-8000-000000000002', 2026, 12, 0, 0, 0),
  -- EMP-0002 Muhammad Abdullah (Manager)
  ('cccc0008-0000-4000-8000-000000000008', 'aaaa0002-0000-4000-8000-000000000002', 'bbbb0001-0000-4000-8000-000000000001', 2026, 21, 5, 3, 0),
  ('cccc0009-0000-4000-8000-000000000009', 'aaaa0002-0000-4000-8000-000000000002', 'bbbb0002-0000-4000-8000-000000000002', 2026, 12, 2, 1, 0),
  -- EMP-0003 Noor Hassan Shah
  ('cccc0010-0000-4000-8000-000000000010', 'aaaa0003-0000-4000-8000-000000000003', 'bbbb0001-0000-4000-8000-000000000001', 2026, 21, 3, 6, 0),
  ('cccc0011-0000-4000-8000-000000000011', 'aaaa0003-0000-4000-8000-000000000003', 'bbbb0002-0000-4000-8000-000000000002', 2026, 12, 0, 2, 0),
  -- EMP-0004 Ayesha Siddiqui
  ('cccc0012-0000-4000-8000-000000000012', 'aaaa0004-0000-4000-8000-000000000004', 'bbbb0001-0000-4000-8000-000000000001', 2026, 21, 5, 4, 0),
  ('cccc0013-0000-4000-8000-000000000013', 'aaaa0004-0000-4000-8000-000000000004', 'bbbb0002-0000-4000-8000-000000000002', 2026, 12, 1, 1, 0),
  -- EMP-0005 Sana Malik (Manager)
  ('cccc0014-0000-4000-8000-000000000014', 'aaaa0005-0000-4000-8000-000000000005', 'bbbb0001-0000-4000-8000-000000000001', 2026, 21, 6, 4, 0),
  ('cccc0015-0000-4000-8000-000000000015', 'aaaa0005-0000-4000-8000-000000000005', 'bbbb0002-0000-4000-8000-000000000002', 2026, 12, 1, 0, 0),
  -- EMP-0006 Bilal Ahmed
  ('cccc0016-0000-4000-8000-000000000016', 'aaaa0006-0000-4000-8000-000000000006', 'bbbb0003-0000-4000-8000-000000000003', 2026, 10, 0, 5, 0),
  -- EMP-0007 Fatima Khan
  ('cccc0017-0000-4000-8000-000000000017', 'aaaa0007-0000-4000-8000-000000000007', 'bbbb0001-0000-4000-8000-000000000001', 2026, 21, 4, 3, 0),
  ('cccc0018-0000-4000-8000-000000000018', 'aaaa0007-0000-4000-8000-000000000007', 'bbbb0002-0000-4000-8000-000000000002', 2026, 12, 0, 2, 0),
  -- EMP-0008 Usman Tariq (on_leave)
  ('cccc0019-0000-4000-8000-000000000019', 'aaaa0008-0000-4000-8000-000000000008', 'bbbb0001-0000-4000-8000-000000000001', 2026, 21, 0, 3, 0),
  ('cccc0020-0000-4000-8000-000000000020', 'aaaa0008-0000-4000-8000-000000000008', 'bbbb0003-0000-4000-8000-000000000003', 2026, 10, 0, 2, 0)
on conflict (employee_id, leave_type_id, year) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Pilot leave requests (mix of approved, pending, rejected for dashboard)
-- ---------------------------------------------------------------------------
insert into public.leave_requests
  (id, employee_id, leave_type_id, start_date, end_date, days_requested, status, reason, decided_by, decided_at) values
  -- EMP-0003 Noor: Approved annual leave
  ('dddd0004-0000-4000-8000-000000000004', 'aaaa0003-0000-4000-8000-000000000003', 'bbbb0001-0000-4000-8000-000000000001', '2026-12-21', '2026-12-23', 3, 'approved', 'Year-end family trip', 'aaaa0002-0000-4000-8000-000000000002', '2026-12-05T09:00:00Z'),
  -- EMP-0004 Ayesha: Pending sick leave
  ('dddd0005-0000-4000-8000-000000000005', 'aaaa0004-0000-4000-8000-000000000004', 'bbbb0002-0000-4000-8000-000000000002', '2026-12-15', '2026-12-15', 1, 'pending',  'Flu symptoms',        null, null),
  -- EMP-0006 Bilal: Pending casual leave
  ('dddd0006-0000-4000-8000-000000000006', 'aaaa0006-0000-4000-8000-000000000006', 'bbbb0003-0000-4000-8000-000000000003', '2026-12-18', '2026-12-18', 1, 'pending',  'Personal errand',     null, null),
  -- EMP-0008 Usman: Rejected annual leave
  ('dddd0007-0000-4000-8000-000000000007', 'aaaa0008-0000-4000-8000-000000000008', 'bbbb0001-0000-4000-8000-000000000001', '2027-01-05', '2027-01-09', 5, 'rejected', 'Freeze window',       'aaaa0005-0000-4000-8000-000000000005', '2026-12-01T10:00:00Z'),
  -- EMP-0001 CEO: Approved casual leave
  ('dddd0008-0000-4000-8000-000000000008', 'aaaa0001-0000-4000-8000-000000000001', 'bbbb0003-0000-4000-8000-000000000003', '2026-12-10', '2026-12-10', 1, 'approved', 'Medical appointment', 'aaaa0002-0000-4000-8000-000000000002', '2026-12-08T14:30:00Z')
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- 3. Pilot attendance_daily records (Dec 2026 work days for seed.sql employees)
--    Deterministic pattern: ~75% present, ~10% late, ~5% remote, ~5% absent
-- ---------------------------------------------------------------------------
insert into public.attendance_daily
  (employee_id, work_date, first_in, last_out, minutes_worked, status)
select
  e.id,
  d::date,
  case a.status
    when 'present' then make_time(8, 45 + a.h % 20, 0)
    when 'late'    then make_time(9, 10 + a.h % 40, 0)
    when 'remote'  then make_time(9, a.h % 25, 0)
  end,
  case a.status
    when 'present' then make_time(17, 15 + a.h % 30, 0)
    when 'late'    then make_time(18, 5 + a.h % 50, 0)
    when 'remote'  then make_time(17, 30, 0)
  end,
  case a.status
    when 'present' then 470 + a.h % 60
    when 'late'    then 430 + a.h % 50
    when 'remote'  then 450 + a.h % 40
  end,
  a.status
from public.employees e
cross join generate_series('2026-12-01'::date, '2026-12-18'::date, interval '1 day') d
cross join lateral (
  select
    abs(hashtext(e.employee_code || d::text)) as seed,
    case
      when e.employee_code like 'EMP-00%' then
        case
          when abs(hashtext(e.employee_code || d::text)) % 100 >= 95 then 'absent'
          when abs(hashtext(e.employee_code || d::text)) % 100 >= 90 then 'remote'
          when abs(hashtext(e.employee_code || d::text)) % 100 >= 80 then 'late'
          else 'present'
        end
      else 'present'
    end as status
) a
where extract(isodow from d) < 6                     -- Mon–Fri only
  and e.employee_code like 'EMP-00%'               -- All seed employees
on conflict (employee_id, work_date) do nothing;

-- ---------------------------------------------------------------------------
-- NOTE: To create pilot employee accounts (EMP-0011 through EMP-0020):
-- 1. Create auth.users records via Supabase Auth dashboard or API
-- 2. Insert employee records via Supabase Dashboard or a separate SQL command
-- 3. Insert user_roles records linking auth.users to employees
-- 4. Set manager_id on employee records via Supabase Dashboard or SQL
--
-- Example:
--   INSERT INTO public.employees (id, employee_code, ...) VALUES (...);
--   UPDATE public.employees SET manager_id = '...' WHERE employee_code = 'EMP-0011';
--
-- ---------------------------------------------------------------------------
-- End of HCM-T15 Part 2: Pilot seed data
-- =============================================================================
