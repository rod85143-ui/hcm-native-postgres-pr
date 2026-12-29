-- ---------------------------------------------------------------------------
-- locations / departments / leave_types / leave_policies / holidays
-- reference data: readable by all authenticated, writable by HR only
-- ---------------------------------------------------------------------------
drop policy if exists "locations_select_authenticated" on public.locations;
create policy "locations_select_authenticated"
  on public.locations for select
  to authenticated using (true);

drop policy if exists "locations_write_hr_admin" on public.locations;
create policy "locations_write_hr_admin"
  on public.locations for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "departments_select_authenticated" on public.departments;
create policy "departments_select_authenticated"
  on public.departments for select
  to authenticated using (true);

drop policy if exists "departments_write_hr_admin" on public.departments;
create policy "departments_write_hr_admin"
  on public.departments for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "leave_types_select_authenticated" on public.leave_types;
create policy "leave_types_select_authenticated"
  on public.leave_types for select
  to authenticated using (true);

drop policy if exists "leave_types_write_hr_admin" on public.leave_types;
create policy "leave_types_write_hr_admin"
  on public.leave_types for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "leave_policies_select_authenticated" on public.leave_policies;
create policy "leave_policies_select_authenticated"
  on public.leave_policies for select
  to authenticated using (true);

drop policy if exists "leave_policies_write_hr_admin" on public.leave_policies;
create policy "leave_policies_write_hr_admin"
  on public.leave_policies for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "holidays_select_authenticated" on public.holidays;
create policy "holidays_select_authenticated"
  on public.holidays for select
  to authenticated using (true);

drop policy if exists "holidays_write_hr_admin" on public.holidays;
create policy "holidays_write_hr_admin"
  on public.holidays for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- ---------------------------------------------------------------------------
-- employees: self/reporting line/HR/finance can read; writes by HR.
-- Self-update is allowed by policy but restricted to safe columns
-- (personal_email, phone, avatar_url) by trigger
-- guard_employee_protected_columns in migration 00001.
-- ---------------------------------------------------------------------------
drop policy if exists "employees_select_authenticated" on public.employees;
create policy "employees_select_authenticated"
  on public.employees for select
  to authenticated
  using (
    auth.uid() is not null
    and (
      public.is_reporting_line(id)
      or public.is_hr_admin()
      or public.is_finance_admin()
    )
  );

drop policy if exists "employees_insert_hr_admin" on public.employees;
create policy "employees_insert_hr_admin"
  on public.employees for insert
  to authenticated with check (public.is_hr_admin());

drop policy if exists "employees_update_hr_admin_or_self" on public.employees;
create policy "employees_update_hr_admin_or_self"
  on public.employees for update
  to authenticated
  using (public.is_hr_admin() or id = public.jwt_employee_id())
  with check (public.is_hr_admin() or id = public.jwt_employee_id());

drop policy if exists "employees_delete_hr_admin" on public.employees;
create policy "employees_delete_hr_admin"
  on public.employees for delete
  to authenticated using (public.is_hr_admin());

-- ---------------------------------------------------------------------------
-- employee_confidential: hr_admin + finance_admin full; strictly scoped
-- self-read; no self-write.
-- ---------------------------------------------------------------------------
drop policy if exists "confidential_select_hr_finance_self" on public.employee_confidential;
create policy "confidential_select_hr_finance_self"
  on public.employee_confidential for select
  to authenticated
  using (
    public.is_hr_admin()
    or public.is_finance_admin()
    or employee_id = public.jwt_employee_id()
  );

drop policy if exists "confidential_write_hr_admin" on public.employee_confidential;
create policy "confidential_write_hr_admin"
  on public.employee_confidential for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- ---------------------------------------------------------------------------
-- employee_documents: owner + hr_admin read; owner may upload; HR manages.
-- ---------------------------------------------------------------------------
drop policy if exists "documents_select_owner_or_hr" on public.employee_documents;
create policy "documents_select_owner_or_hr"
  on public.employee_documents for select
  to authenticated
  using (
    public.is_hr_admin()
    or employee_id = public.jwt_employee_id()
  );

drop policy if exists "documents_insert_owner_or_hr" on public.employee_documents;
create policy "documents_insert_owner_or_hr"
  on public.employee_documents for insert
  to authenticated
  with check (
    public.is_hr_admin()
    or employee_id = public.jwt_employee_id()
  );

drop policy if exists "documents_delete_hr_admin" on public.employee_documents;
create policy "documents_delete_hr_admin"
  on public.employee_documents for delete
  to authenticated using (public.is_hr_admin());

-- ---------------------------------------------------------------------------
-- user_roles: a user may read their own role row; HR manages mappings.
-- ---------------------------------------------------------------------------
drop policy if exists "user_roles_select_self_or_hr" on public.user_roles;
create policy "user_roles_select_self_or_hr"
  on public.user_roles for select
  to authenticated
  using (user_id = auth.uid() or public.is_hr_admin());

drop policy if exists "user_roles_write_hr_admin" on public.user_roles;
create policy "user_roles_write_hr_admin"
  on public.user_roles for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- ---------------------------------------------------------------------------
-- leave_balances: self, reporting line, HR, finance.
-- ---------------------------------------------------------------------------
drop policy if exists "leave_balances_select_scoped" on public.leave_balances;
create policy "leave_balances_select_scoped"
  on public.leave_balances for select
  to authenticated
  using (public.is_reporting_line(employee_id) or public.is_finance_admin());

drop policy if exists "leave_balances_write_hr_admin" on public.leave_balances;
create policy "leave_balances_write_hr_admin"
  on public.leave_balances for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- ---------------------------------------------------------------------------
-- leave_requests: self + reporting line + HR read; employees request for
-- themselves; managers/HR decide.
-- ---------------------------------------------------------------------------
drop policy if exists "leave_requests_select_scoped" on public.leave_requests;
create policy "leave_requests_select_scoped"
  on public.leave_requests for select
  to authenticated
  using (public.is_reporting_line(employee_id));

drop policy if exists "leave_requests_insert_self" on public.leave_requests;
create policy "leave_requests_insert_self"
  on public.leave_requests for insert
  to authenticated
  with check (employee_id = public.jwt_employee_id());

drop policy if exists "leave_requests_update_manager_or_hr" on public.leave_requests;
create policy "leave_requests_update_manager_or_hr"
  on public.leave_requests for update
  to authenticated
  using (public.is_hr_admin() or public.is_reporting_line(employee_id));

drop policy if exists "leave_requests_delete_hr_admin" on public.leave_requests;
create policy "leave_requests_delete_hr_admin"
  on public.leave_requests for delete
  to authenticated using (public.is_hr_admin());

-- ---------------------------------------------------------------------------
-- attendance_raw_punches / attendance_daily: self + reporting line + HR.
-- ---------------------------------------------------------------------------
drop policy if exists "punches_select_scoped" on public.attendance_raw_punches;
create policy "punches_select_scoped"
  on public.attendance_raw_punches for select
  to authenticated
  using (public.is_reporting_line(employee_id));

drop policy if exists "punches_write_hr_admin" on public.attendance_raw_punches;
create policy "punches_write_hr_admin"
  on public.attendance_raw_punches for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "attendance_daily_select_scoped" on public.attendance_daily;
create policy "attendance_daily_select_scoped"
  on public.attendance_daily for select
  to authenticated
  using (public.is_reporting_line(employee_id));

drop policy if exists "attendance_daily_write_hr_admin" on public.attendance_daily;
create policy "attendance_daily_write_hr_admin"
  on public.attendance_daily for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());
