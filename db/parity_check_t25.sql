-- =============================================================================
-- HCM Platform — T25 Staging Data Parity Check
--
-- Compares row counts and checksums/totals between the old Sprint 1-2 staging
-- data (Supabase) and Native PostgreSQL across three areas:
--   1. employees
--   2. leave_balances
--   3. compensation_structures
--
-- Usage: Run this script against BOTH databases (old Supabase staging and
--        new Native PostgreSQL) and compare the results side by side.
--        All counts and totals should match exactly.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. employees table parity check
-- ---------------------------------------------------------------------------
SELECT
  'employees' AS table_name,
  COUNT(*) AS row_count,
  COUNT(DISTINCT id) AS distinct_ids,
  COUNT(DISTINCT employee_code) AS distinct_employee_codes,
  COUNT(DISTINCT work_email) AS distinct_emails,
  SUM(CASE WHEN employment_status = 'active' THEN 1 ELSE 0 END) AS active_count,
  SUM(CASE WHEN employment_status = 'terminated' THEN 1 ELSE 0 END) AS terminated_count,
  SUM(CASE WHEN employment_status = 'probation' THEN 1 ELSE 0 END) AS probation_count,
  SUM(CASE WHEN employment_status = 'on_leave' THEN 1 ELSE 0 END) AS on_leave_count,
  MIN(created_at) AS earliest_created_at,
  MAX(updated_at) AS latest_updated_at
FROM public.employees;

-- ---------------------------------------------------------------------------
-- 2. leave_balances table parity check
-- ---------------------------------------------------------------------------
SELECT
  'leave_balances' AS table_name,
  COUNT(*) AS row_count,
  COUNT(DISTINCT id) AS distinct_ids,
  COUNT(DISTINCT employee_id) AS distinct_employees,
  COUNT(DISTINCT leave_type_id) AS distinct_leave_types,
  COUNT(DISTINCT year) AS distinct_years,
  SUM(entitled_days) AS total_entitled_days,
  SUM(carried_over_days) AS total_carried_over_days,
  SUM(used_days) AS total_used_days,
  SUM(pending_days) AS total_pending_days,
  MIN(created_at) AS earliest_created_at,
  MAX(updated_at) AS latest_updated_at
FROM public.leave_balances;

-- ---------------------------------------------------------------------------
-- 3. compensation_structures table parity check
-- ---------------------------------------------------------------------------
SELECT
  'compensation_structures' AS table_name,
  COUNT(*) AS row_count,
  COUNT(DISTINCT id) AS distinct_ids,
  COUNT(DISTINCT employee_id) AS distinct_employees,
  SUM(base_salary) AS total_base_salary,
  SUM(allowances) AS total_allowances,
  SUM(deductions) AS total_deductions,
  SUM(base_salary + allowances - deductions) AS total_net_compensation,
  COUNT(DISTINCT currency) AS distinct_currencies,
  COUNT(DISTINCT pay_frequency) AS distinct_pay_frequencies,
  MIN(effective_from) AS earliest_effective_from,
  MAX(effective_to) AS latest_effective_to,
  MIN(created_at) AS earliest_created_at,
  MAX(updated_at) AS latest_updated_at
FROM public.compensation_structures;

-- ---------------------------------------------------------------------------
-- 4. Cross-table integrity checks
-- ---------------------------------------------------------------------------

-- 4a. Employees with no user_roles mapping (should be 0 for active employees)
SELECT
  'employees_without_user_roles' AS check_name,
  COUNT(*) AS issue_count
FROM public.employees e
LEFT JOIN public.user_roles ur ON ur.employee_id = e.id
WHERE e.employment_status = 'active'
  AND ur.employee_id IS NULL;

-- 4b. Compensation structures with invalid employee references (should be 0)
SELECT
  'compensation_structures_invalid_employee' AS check_name,
  COUNT(*) AS issue_count
FROM public.compensation_structures cs
LEFT JOIN public.employees e ON e.id = cs.employee_id
WHERE e.id IS NULL;

-- 4c. Leave balances with invalid employee references (should be 0)
SELECT
  'leave_balances_invalid_employee' AS check_name,
  COUNT(*) AS issue_count
FROM public.leave_balances lb
LEFT JOIN public.employees e ON e.id = lb.employee_id
WHERE e.id IS NULL;

-- 4d. Leave balances with invalid leave_type references (should be 0)
SELECT
  'leave_balances_invalid_leave_type' AS check_name,
  COUNT(*) AS issue_count
FROM public.leave_balances lb
LEFT JOIN public.leave_types lt ON lt.id = lb.leave_type_id
WHERE lt.id IS NULL;

-- ---------------------------------------------------------------------------
-- 5. Leave types reference data parity
-- ---------------------------------------------------------------------------
SELECT
  'leave_types' AS table_name,
  COUNT(*) AS row_count,
  COUNT(DISTINCT code) AS distinct_codes,
  SUM(CASE WHEN is_paid THEN 1 ELSE 0 END) AS paid_count,
  SUM(CASE WHEN NOT is_paid THEN 1 ELSE 0 END) AS unpaid_count,
  SUM(accrual_rate_days_per_month) AS total_accrual_rate
FROM public.leave_types;

-- ---------------------------------------------------------------------------
-- 6. employee_bank_accounts parity check
-- ---------------------------------------------------------------------------
SELECT
  'employee_bank_accounts' AS table_name,
  COUNT(*) AS row_count,
  COUNT(DISTINCT employee_id) AS distinct_employees,
  SUM(CASE WHEN is_primary THEN 1 ELSE 0 END) AS primary_accounts,
  SUM(CASE WHEN is_verified THEN 1 ELSE 0 END) AS verified_accounts
FROM public.employee_bank_accounts;

-- =============================================================================
-- END OF PARITY CHECK
-- =============================================================================
