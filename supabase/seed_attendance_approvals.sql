-- =============================================================================
-- Demo data for the attendance regularisation workflow (mirrors the demo
-- fixture in src/lib/demo-data.ts so demo mode and live mode tell the same
-- story). Run AFTER 00010_attendance_approvals.sql and seed.sql.
-- Idempotent: clears and re-inserts only the demo workflow rows.
-- =============================================================================

delete from public.attendance_adjustments
  where id in (
    'f1000000-0000-4000-8000-000000000001',
    'f1000000-0000-4000-8000-000000000002',
    'f1000000-0000-4000-8000-000000000003',
    'f1000000-0000-4000-8000-000000000004',
    'f1000000-0000-4000-8000-000000000005'
  );

insert into public.attendance_adjustments
  (id, employee_id, work_date, current_status, requested_status,
   requested_first_in, requested_last_out, requested_minutes_worked,
   reason, status, decided_by, decided_at, created_at)
values
  -- Pending: Bilal (EMP-0006) — client visit, badge left in office
  ('f1000000-0000-4000-8000-000000000001',
   (select id from public.employees where employee_code = 'EMP-0006'),
   '2026-12-09', 'absent', 'present', '09:05', '18:10', 540,
   'Client workshop at the bank site — badge forgotten at the office desk.',
   'pending', null, null, '2026-12-10T09:12:00Z'),

  -- Pending: Ayesha (EMP-0004) — biometric device outage
  ('f1000000-0000-4000-8000-000000000002',
   (select id from public.employees where employee_code = 'EMP-0004'),
   '2026-12-08', 'absent', 'remote', '09:00', '17:45', 525,
   'Device outage at the Karachi office; worked remotely that day.',
   'pending', null, null, '2026-12-09T08:40:00Z'),

  -- Pending: Noor (EMP-0003) — medical appointment, worked half day
  ('f1000000-0000-4000-8000-000000000003',
   (select id from public.employees where employee_code = 'EMP-0003'),
   '2026-12-07', 'absent', 'late', '11:30', '19:15', 465,
   'Morning medical appointment; resumed work from the office at 11:30.',
   'pending', null, null, '2026-12-08T10:02:00Z'),

  -- History: Fatima (EMP-0007) — approved
  ('f1000000-0000-4000-8000-000000000004',
   (select id from public.employees where employee_code = 'EMP-0007'),
   '2026-12-03', 'late', 'present', '08:55', '17:35', 520,
   'Lift outage in the building — arrived 15 minutes late with proof.',
   'approved',
   (select id from public.employees where employee_code = 'EMP-0005'),
   '2026-12-04T11:20:00Z', '2026-12-03T18:05:00Z'),

  -- History: Usman (EMP-0008) — rejected (insufficient evidence)
  ('f1000000-0000-4000-8000-000000000005',
   (select id from public.employees where employee_code = 'EMP-0008'),
   '2026-12-01', 'absent', 'present', '09:00', '18:00', 540,
   'Missed punch; no supporting evidence provided.',
   'rejected',
   (select id from public.employees where employee_code = 'EMP-0005'),
   '2026-12-02T09:45:00Z', '2026-12-01T20:30:00Z');
