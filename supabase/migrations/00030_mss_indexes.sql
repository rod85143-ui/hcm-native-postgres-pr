-- =============================================================================
-- HCM-T15: MSS Query Indexing & Pilot Seed Prep.
-- Part 1: Performance indexes for Team Calendar, Holiday Calendar,
-- Manager Approval Dashboard, direct-report and manager-subtree scoping.
--
-- Non-destructive: only adds indexes; no existing data is modified or removed.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Team Calendar indexes
--
-- Queries filter attendance_daily by employee_id + work_date range (Mon–Fri
-- span), join employees for names/departments, and scope by manager reporting
-- line. The composite index supports the common "this employee, this month"
-- calendar lookup; the employee_id+status index supports filtering by
-- attendance status on the calendar grid.
-- ---------------------------------------------------------------------------
create index if not exists idx_attendance_daily_emp_date_status
  on public.attendance_daily (employee_id, work_date, status);

create index if not exists idx_attendance_daily_work_date
  on public.attendance_daily (work_date);

-- Leave requests also appear on the calendar (approved leave blocks days).
create index if not exists idx_leave_requests_emp_date_status
  on public.leave_requests (employee_id, start_date, end_date, status);

-- ---------------------------------------------------------------------------
-- 2. Holiday Calendar indexes
--
-- Queries filter holidays by holiday_date range and by is_optional flag.
-- ---------------------------------------------------------------------------
create index if not exists idx_holidays_holiday_date
  on public.holidays (holiday_date);

create index if not exists idx_holidays_date_optional
  on public.holidays (holiday_date, is_optional);

-- ---------------------------------------------------------------------------
-- 3. Manager Approval Dashboard indexes
--
-- Approval inbox queries filter by status (pending first), employee_id
-- (scoped to reporting line), and order by created_at desc for pagination.
-- Composite indexes cover both leave_requests and attendance_adjustments.
-- ---------------------------------------------------------------------------
create index if not exists idx_leave_requests_status_emp_created
  on public.leave_requests (status, employee_id, created_at desc);

create index if not exists idx_leave_requests_created_desc
  on public.leave_requests (created_at desc);

create index if not exists idx_attendance_adjustments_status_emp_created
  on public.attendance_adjustments (status, employee_id, created_at desc);

create index if not exists idx_attendance_adjustments_created_desc
  on public.attendance_adjustments (created_at desc);

-- ---------------------------------------------------------------------------
-- 4. Direct-report and manager-subtree scoping indexes
--
-- is_reporting_line() uses a recursive CTE starting from employees.manager_id.
-- The existing idx_employees_manager_id (migration 00006) covers single-level
-- lookups; this composite index adds employment_status so subtree traversal
-- can skip terminated records without touching the heap.
-- ---------------------------------------------------------------------------
create index if not exists idx_employees_manager_status
  on public.employees (manager_id, employment_status);

create index if not exists idx_employees_department_status
  on public.employees (department_id, employment_status);

-- ---------------------------------------------------------------------------
-- 5. Leave balance indexes (used by manager approval dashboard widgets)
-- ---------------------------------------------------------------------------
create index if not exists idx_leave_balances_emp_year_status
  on public.leave_balances (employee_id, year);

-- ---------------------------------------------------------------------------
-- 6. Notification delivery indexes (used by Resend webhook lookups)
-- ---------------------------------------------------------------------------
create index if not exists idx_notification_delivery_resend_msg_id
  on public.notification_delivery (resend_message_id);

create index if not exists idx_notification_delivery_log_id
  on public.notification_delivery (notification_log_id);

-- ---------------------------------------------------------------------------
-- 7. Leave balance composite index (employee + leave_type + year)
-- ---------------------------------------------------------------------------
create index if not exists idx_leave_balances_emp_type_year
  on public.leave_balances (employee_id, leave_type_id, year);

-- =============================================================================
-- End of HCM-T15 Part 1: MSS performance indexes
-- =============================================================================
