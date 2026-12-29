-- =============================================================================
-- HCM-T8: Performance indexes for UI rendering + org-chart traversal.
-- =============================================================================

-- Org chart / reporting-line traversal
create index idx_employees_manager_id  on public.employees (manager_id);
create index idx_employees_department  on public.employees (department_id);
create index idx_employees_status      on public.employees (employment_status);

-- Directory search
create index idx_employees_first_name on public.employees (first_name);
create index idx_employees_last_name  on public.employees (last_name);
create index idx_employees_work_email  on public.employees (work_email);
-- Optional fuzzy search (requires pg_trgm, available on Supabase):
--   create index idx_employees_code_trgm on public.employees using gin (employee_code gin_trgm_ops);

-- Leave workflow
create index idx_leave_requests_employee  on public.leave_requests (employee_id);
create index idx_leave_requests_status    on public.leave_requests (status);
create index idx_leave_balances_employee  on public.leave_balances (employee_id);
create index idx_leave_balances_year      on public.leave_balances (year);

-- Attendance
create index idx_attendance_daily_employee on public.attendance_daily (employee_id, work_date);
create index idx_punches_employee_time    on public.attendance_raw_punches (employee_id, punch_timestamp);

-- Documents
create index idx_documents_employee on public.employee_documents (employee_id);

-- Audit trail lookups
create index idx_audit_logs_table_record on public.audit_logs (table_name, record_id, changed_at desc);
create index idx_audit_logs_changed_at  on public.audit_logs (changed_at desc);
