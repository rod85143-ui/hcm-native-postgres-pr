-- =============================================================================
-- HCM Platform — T24 Payroll Idempotency Migration
--
-- Add unique constraint on (payroll_run_id, employee_id) to payslips table
-- to support idempotent INSERT ... ON CONFLICT DO UPDATE writes.
-- =============================================================================

-- migrate:up
-- ---------------------------------------------------------------------------

-- Add unique constraint on (payroll_run_id, employee_id) without status
-- to support idempotent upserts. The existing constraint includes status,
-- which would allow duplicate rows for the same employee+run with different
-- statuses. This new constraint ensures one row per employee per run.
alter table public.payslips
  add constraint payslips_run_employee_unique
    unique (payroll_run_id, employee_id);

-- migrate:down
-- ---------------------------------------------------------------------------
alter table public.payslips
  drop constraint if exists payslips_run_employee_unique;
