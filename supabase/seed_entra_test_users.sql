-- Optional staging-only employee records for Entra guest sign-in tests.
-- Apply after migrations and seed.sql; never apply to production or the ETL target.
insert into public.employees
  (id, employee_code, first_name, last_name, work_email, title,
   department_id, manager_id, location_id, employment_status, hire_date)
values
  (
    'aaaa0009-0000-4000-8000-000000000009',
    'EMP-0009',
    'Ahsan',
    'Ali',
    'ahsanaliko9456@gmail.com',
    'AI Data Analyst',
    '44444444-4444-4444-8444-444444444444',
    'aaaa0002-0000-4000-8000-000000000002',
    '11111111-1111-4111-8111-111111111111',
    'active',
    date '2026-12-12'
  ),
  (
    'aaaa0010-0000-4000-8000-000000000010',
    'EMP-0010',
    'Ameed',
    'Qureshi',
    'premiumbposolutionhr@gmail.com',
    'HR Officer',
    '55555555-5555-4555-8555-555555555555',
    'aaaa0005-0000-4000-8000-000000000005',
    '11111111-1111-4111-8111-111111111111',
    'active',
    date '2026-12-12'
  )
on conflict (employee_code) do update
  set first_name = excluded.first_name,
      last_name = excluded.last_name,
      work_email = excluded.work_email,
      title = excluded.title,
      department_id = excluded.department_id,
      manager_id = excluded.manager_id,
      location_id = excluded.location_id,
      employment_status = excluded.employment_status,
      hire_date = excluded.hire_date;
