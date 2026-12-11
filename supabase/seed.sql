-- =============================================================================
-- HCM-T5: Minimal staging fixture — 1 executive, 2 managers, 5 employees.
-- Deterministic UUIDs (identical to src/lib/demo-data.ts) so the UI demo mode
-- and live staging Postgres show the same org.
--
-- Run AFTER all numbered migrations:
--   supabase db reset        (CLI)  or  psql "$DB_URL" -f supabase/seed.sql
-- =============================================================================

-- Locations -----------------------------------------------------------------
insert into public.locations (id, code, name, city, country) values
  ('11111111-1111-4111-8111-111111111111', 'KHI-HQ', 'Karachi Head Office', 'Karachi', 'Pakistan'),
  ('22222222-2222-4222-8222-222222222222', 'LHE-01', 'Lahore Branch',       'Lahore',  'Pakistan')
on conflict (code) do nothing;

-- Departments ----------------------------------------------------------------
insert into public.departments (id, code, name, parent_id, location_id) values
  ('33333333-3333-4333-8333-333333333333', 'EXEC',   'Executive',               null, '11111111-1111-4111-8111-111111111111'),
  ('44444444-4444-4444-8444-444444444444', 'REVOPS', 'AI & Revenue Operations', '33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111'),
  ('55555555-5555-4555-8555-555555555555', 'PPL',    'People & Culture',        '33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111'),
  ('66666666-6666-4666-8666-666666666666', 'FIN',    'Finance',                 '33333333-3333-4333-8333-333333333333', '22222222-2222-4222-8222-222222222222')
on conflict (code) do nothing;

-- Employees (1 exec + 2 managers + 5 employees) ------------------------------
insert into public.employees
  (id, employee_code, first_name, last_name, work_email, phone, title,
   department_id, manager_id, location_id, employment_status, hire_date, date_of_birth) values
  ('aaaa0001-0000-4000-8000-000000000001', 'EMP-0001', 'Ahmed',      'Raza Khan', 'ahmed.khan@premiumbposolutions.com',        '+92 300 1110001', 'Chief Executive Officer',             '33333333-3333-4333-8333-333333333333', null,                                    '11111111-1111-4111-8111-111111111111', 'active',   '2019-01-15', '1978-04-02'),
  ('aaaa0002-0000-4000-8000-000000000002', 'EMP-0002', 'Muhammad',   'Abdullah',  'muhammad.abdullah@premiumbposolutions.com', '+92 300 1110002', 'Head of AI & Revenue Operations',     '44444444-4444-4444-8444-444444444444', 'aaaa0001-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'active',   '2020-03-01', '1986-09-12'),
  ('aaaa0003-0000-4000-8000-000000000003', 'EMP-0003', 'Noor Hassan','Shah',      'noor.shah@premiumbposolutions.com',         '+92 300 1110003', 'Data & Analytics Engineer',           '44444444-4444-4444-8444-444444444444', 'aaaa0002-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'active',   '2024-06-10', '1995-02-20'),
  ('aaaa0004-0000-4000-8000-000000000004', 'EMP-0004', 'Ayesha',     'Siddiqui',  'ayesha.siddiqui@premiumbposolutions.com',   '+92 300 1110004', 'AI Solutions Architect',              '44444444-4444-4444-8444-444444444444', 'aaaa0002-0000-4000-8000-000000000002', '22222222-2222-4222-8222-222222222222', 'active',   '2023-02-01', '1991-11-08'),
  ('aaaa0005-0000-4000-8000-000000000005', 'EMP-0005', 'Sana',       'Malik',     'sana.malik@premiumbposolutions.com',        '+92 300 1110005', 'Head of People & Culture',            '55555555-5555-4555-8555-555555555555', 'aaaa0001-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'active',   '2021-08-16', '1988-07-25'),
  ('aaaa0006-0000-4000-8000-000000000006', 'EMP-0006', 'Bilal',      'Ahmed',     'bilal.ahmed@premiumbposolutions.com',        '+92 300 1110006', 'HR Business Partner',                '55555555-5555-4555-8555-555555555555', 'aaaa0005-0000-4000-8000-000000000005', '22222222-2222-4222-8222-222222222222', 'active',   '2024-01-08', '1993-05-14'),
  ('aaaa0007-0000-4000-8000-000000000007', 'EMP-0007', 'Fatima',     'Khan',      'fatima.khan@premiumbposolutions.com',       '+92 300 1110007', 'Payroll & Finance Specialist',        '66666666-6666-4666-8666-666666666666', 'aaaa0005-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111', 'active',   '2022-10-03', '1994-12-01'),
  ('aaaa0008-0000-4000-8000-000000000008', 'EMP-0008', 'Usman',      'Tariq',     'usman.tariq@premiumbposolutions.com',       '+92 300 1110008', 'Quality Assurance Analyst',           '55555555-5555-4555-8555-555555555555', 'aaaa0005-0000-4000-8000-000000000005', '22222222-2222-4222-8222-222222222222', 'on_leave', '2023-09-18', '1996-03-30')
on conflict (employee_code) do nothing;

-- Department heads (after employees exist) ------------------------------------
update public.departments d set head_employee_id = v.head_id
from (values
  ('EXEC',   'aaaa0001-0000-4000-8000-000000000001'::uuid),
  ('REVOPS', 'aaaa0002-0000-4000-8000-000000000002'),
  ('PPL',    'aaaa0005-0000-4000-8000-000000000005'),
  ('FIN',    'aaaa0007-0000-4000-8000-000000000007')
) as v(code, head_id)
where d.code = v.code;

-- Leave types ----------------------------------------------------------------
insert into public.leave_types (id, code, name, is_paid, accrual_rate_days_per_month) values
  ('bbbb0001-0000-4000-8000-000000000001', 'AL', 'Annual Leave', true,  1.75),
  ('bbbb0002-0000-4000-8000-000000000002', 'SL', 'Sick Leave',   true,  1.00),
  ('bbbb0003-0000-4000-8000-000000000003', 'CL', 'Casual Leave', true,  0.75),
  ('bbbb0004-0000-4000-8000-000000000004', 'UL', 'Unpaid Leave', false, 0)
on conflict (code) do nothing;

-- Leave policies (company defaults) ------------------------------------------
insert into public.leave_policies (leave_type_id, department_id, annual_entitlement_days, max_carryover_days)
values
  ('bbbb0001-0000-4000-8000-000000000001', null, 21, 5),
  ('bbbb0002-0000-4000-8000-000000000002', null, 12, 0),
  ('bbbb0003-0000-4000-8000-000000000003', null, 10, 0),
  ('bbbb0004-0000-4000-8000-000000000004', null,  0, 0)
on conflict (leave_type_id, department_id) do nothing;

-- Leave balances -------------------------------------------------------------
insert into public.leave_balances (id, employee_id, leave_type_id, year, entitled_days, carried_over_days, used_days, pending_days) values
  ('cccc0001-0000-4000-8000-000000000001', 'aaaa0003-0000-4000-8000-000000000003', 'bbbb0001-0000-4000-8000-000000000001', 2026, 21, 3, 6, 0),
  ('cccc0002-0000-4000-8000-000000000002', 'aaaa0003-0000-4000-8000-000000000003', 'bbbb0002-0000-4000-8000-000000000002', 2026, 12, 0, 2, 0),
  ('cccc0003-0000-4000-8000-000000000003', 'aaaa0004-0000-4000-8000-000000000004', 'bbbb0001-0000-4000-8000-000000000001', 2026, 21, 5, 4, 0),
  ('cccc0004-0000-4000-8000-000000000004', 'aaaa0008-0000-4000-8000-000000000008', 'bbbb0001-0000-4000-8000-000000000001', 2026, 21, 0, 3, 0),
  ('cccc0005-0000-4000-8000-000000000005', 'aaaa0006-0000-4000-8000-000000000006', 'bbbb0003-0000-4000-8000-000000000003', 2026, 10, 0, 5, 0)
on conflict (employee_id, leave_type_id, year) do nothing;

-- Leave requests ---------------------------------------------------------------
insert into public.leave_requests
  (id, employee_id, leave_type_id, start_date, end_date, days_requested, status, reason, decided_by, decided_at) values
  ('dddd0001-0000-4000-8000-000000000001', 'aaaa0003-0000-4000-8000-000000000003', 'bbbb0001-0000-4000-8000-000000000001', '2026-11-16', '2026-11-18', 3, 'approved', 'Family travel',      'aaaa0002-0000-4000-8000-000000000002', '2026-11-10T10:00:00Z'),
  ('dddd0002-0000-4000-8000-000000000002', 'aaaa0004-0000-4000-8000-000000000004', 'bbbb0001-0000-4000-8000-000000000001', '2026-12-20', '2026-12-24', 5, 'approved', 'Year-end vacation',  'aaaa0002-0000-4000-8000-000000000002', '2026-12-01T09:00:00Z'),
  ('dddd0003-0000-4000-8000-000000000003', 'aaaa0006-0000-4000-8000-000000000006', 'bbbb0003-0000-4000-8000-000000000003', '2026-12-15', '2026-12-15', 1, 'pending',  'Personal errand',    null, null)
on conflict (id) do nothing;

-- Holidays -------------------------------------------------------------------
insert into public.holidays (id, name, holiday_date, is_optional) values
  ('eeee0001-0000-4000-8000-000000000001', 'Kashmir Solidarity Day',       '2026-02-05', false),
  ('eeee0002-0000-4000-8000-000000000002', 'Pakistan Day',                  '2026-03-23', false),
  ('eeee0003-0000-4000-8000-000000000003', 'Independence Day',             '2026-08-14', false),
  ('eeee0004-0000-4000-8000-000000000004', 'Iqbal Day',                    '2026-11-09', false),
  ('eeee0005-0000-4000-8000-000000000005', 'Quaid-e-Azam Day / Christmas', '2026-12-25', false)
on conflict (holiday_date) do nothing;

-- Employee documents (metadata; upload the actual PDFs to the private bucket
-- at employee-documents/<employee_id>/... if you want live signed URLs) ------
insert into public.employee_documents
  (id, employee_id, document_type, file_name, storage_path, mime_type, size_bytes, uploaded_by) values
  ('ffff0001-0000-4000-8000-000000000001', 'aaaa0003-0000-4000-8000-000000000003', 'contract',    'Employment_Contract_2024.pdf', 'employee-documents/aaaa0003-0000-4000-8000-000000000003/contract-2024.pdf', 'application/pdf', 284512, 'aaaa0005-0000-4000-8000-000000000005'),
  ('ffff0002-0000-4000-8000-000000000002', 'aaaa0003-0000-4000-8000-000000000003', 'id_card',    'CNIC_Scan.pdf',                'employee-documents/aaaa0003-0000-4000-8000-000000000003/cnic.pdf',           'application/pdf',  96204, 'aaaa0005-0000-4000-8000-000000000005'),
  ('ffff0003-0000-4000-8000-000000000003', 'aaaa0002-0000-4000-8000-000000000002', 'contract',    'Employment_Contract_2020.pdf', 'employee-documents/aaaa0002-0000-4000-8000-000000000002/contract-2020.pdf', 'application/pdf', 301004, 'aaaa0005-0000-4000-8000-000000000005'),
  ('ffff0004-0000-4000-8000-000000000004', 'aaaa0004-0000-4000-8000-000000000004', 'certificate', 'AWS_Solutions_Architect.pdf',  'employee-documents/aaaa0004-0000-4000-8000-000000000004/aws-cert.pdf',       'application/pdf', 158720, 'aaaa0005-0000-4000-8000-000000000005'),
  ('ffff0005-0000-4000-8000-000000000005', 'aaaa0008-0000-4000-8000-000000000008', 'payslip',     'Payslip_Nov_2026.pdf',          'employee-documents/aaaa0008-0000-4000-8000-000000000008/payslip-2026-11.pdf', 'application/pdf', 88410, 'aaaa0007-0000-4000-8000-000000000007')
on conflict (id) do nothing;
