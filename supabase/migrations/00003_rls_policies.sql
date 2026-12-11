-- =============================================================================
-- HCM-T4: Row-Level Security on every table.
--
-- Role model (from JWT claims injected by the custom access token hook,
-- migration 00009, with fallback to the user_roles table):
--   super_admin   – full access everywhere (break-glass)
--   hr_admin      – full HR data incl. confidential, documents, leave, audit
--   finance_admin – read confidential + leave balances; no leave workflow
--   manager       – self + direct/indirect reports (leave, attendance)
--   employee      – self only
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Helper functions (STABLE so they can be inlined into RLS policies)
-- ---------------------------------------------------------------------------
create or replace function public.jwt_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    nullif(auth.jwt() ->> 'user_role', '')::public.app_role,
    (
      select ur.role
      from public.user_roles ur
      where ur.user_id = auth.uid()
    ),
    'employee'::public.app_role
  );
$$;

create or replace function public.jwt_employee_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    nullif(auth.jwt() ->> 'employee_id', '')::uuid,
    (
      select ur.employee_id
      from public.user_roles ur
      where ur.user_id = auth.uid()
    )
  );
$$;

revoke execute on function public.jwt_role() from public, anon;
revoke execute on function public.jwt_employee_id() from public, anon;
grant execute on function public.jwt_role() to authenticated, service_role;
grant execute on function public.jwt_employee_id() to authenticated, service_role;

create or replace function public.jwt_department_id()
returns uuid
language sql stable
as $$
  select nullif(auth.jwt() ->> 'department_id', '')::uuid;
$$;

create or replace function public.is_hr_admin()
returns boolean
language sql stable
as $$
  select public.jwt_role() in ('hr_admin', 'super_admin');
$$;

create or replace function public.is_finance_admin()
returns boolean
language sql stable
as $$
  select public.jwt_role() in ('finance_admin', 'super_admin');
$$;

-- True when the session user's employee is the target, or manages the target
-- anywhere in the reporting chain (self + reporting line scope).
create or replace function public.is_reporting_line(target_employee uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  session_emp uuid := public.jwt_employee_id();
begin
  if session_emp is null then
    return false;
  end if;
  if public.is_hr_admin() then
    return true;
  end if;
  if session_emp = target_employee then
    return true;
  end if;
  return exists (
    with recursive chain as (
      select id from public.employees where id = session_emp
      union all
      select e.id
      from public.employees e
      join chain c on e.manager_id = c.id
    )
    select 1 from chain where id = target_employee
  );
end;
$$;

revoke execute on function public.is_reporting_line(uuid) from public, anon;
grant execute on function public.is_reporting_line(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- locations / departments / leave_types / leave_policies / holidays
-- reference data: readable by all authenticated, writable by HR only
-- ---------------------------------------------------------------------------
create policy "locations_select_authenticated"
  on public.locations for select
  to authenticated using (true);

create policy "locations_write_hr_admin"
  on public.locations for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

create policy "departments_select_authenticated"
  on public.departments for select
  to authenticated using (true);

create policy "departments_write_hr_admin"
  on public.departments for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

create policy "leave_types_select_authenticated"
  on public.leave_types for select
  to authenticated using (true);

create policy "leave_types_write_hr_admin"
  on public.leave_types for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

create policy "leave_policies_select_authenticated"
  on public.leave_policies for select
  to authenticated using (true);

create policy "leave_policies_write_hr_admin"
  on public.leave_policies for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

create policy "holidays_select_authenticated"
  on public.holidays for select
  to authenticated using (true);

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

create policy "employees_insert_hr_admin"
  on public.employees for insert
  to authenticated with check (public.is_hr_admin());

create policy "employees_update_hr_admin_or_self"
  on public.employees for update
  to authenticated
  using (public.is_hr_admin() or id = public.jwt_employee_id())
  with check (public.is_hr_admin() or id = public.jwt_employee_id());

create policy "employees_delete_hr_admin"
  on public.employees for delete
  to authenticated using (public.is_hr_admin());

-- ---------------------------------------------------------------------------
-- employee_confidential: hr_admin + finance_admin full; strictly scoped
-- self-read; no self-write.
-- ---------------------------------------------------------------------------
create policy "confidential_select_hr_finance_self"
  on public.employee_confidential for select
  to authenticated
  using (
    public.is_hr_admin()
    or public.is_finance_admin()
    or employee_id = public.jwt_employee_id()
  );

create policy "confidential_write_hr_admin"
  on public.employee_confidential for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- ---------------------------------------------------------------------------
-- employee_documents: owner + hr_admin read; owner may upload; HR manages.
-- ---------------------------------------------------------------------------
create policy "documents_select_owner_or_hr"
  on public.employee_documents for select
  to authenticated
  using (
    public.is_hr_admin()
    or employee_id = public.jwt_employee_id()
  );

create policy "documents_insert_owner_or_hr"
  on public.employee_documents for insert
  to authenticated
  with check (
    public.is_hr_admin()
    or employee_id = public.jwt_employee_id()
  );

create policy "documents_delete_hr_admin"
  on public.employee_documents for delete
  to authenticated using (public.is_hr_admin());

-- ---------------------------------------------------------------------------
-- user_roles: a user may read their own role row; HR manages mappings.
-- ---------------------------------------------------------------------------
create policy "user_roles_select_self_or_hr"
  on public.user_roles for select
  to authenticated
  using (user_id = auth.uid() or public.is_hr_admin());

create policy "user_roles_write_hr_admin"
  on public.user_roles for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- ---------------------------------------------------------------------------
-- leave_balances: self, reporting line, HR, finance.
-- ---------------------------------------------------------------------------
create policy "leave_balances_select_scoped"
  on public.leave_balances for select
  to authenticated
  using (public.is_reporting_line(employee_id) or public.is_finance_admin());

create policy "leave_balances_write_hr_admin"
  on public.leave_balances for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- ---------------------------------------------------------------------------
-- leave_requests: self + reporting line + HR read; employees request for
-- themselves; managers/HR decide.
-- ---------------------------------------------------------------------------
create policy "leave_requests_select_scoped"
  on public.leave_requests for select
  to authenticated
  using (public.is_reporting_line(employee_id));

create policy "leave_requests_insert_self"
  on public.leave_requests for insert
  to authenticated
  with check (employee_id = public.jwt_employee_id());

create policy "leave_requests_update_manager_or_hr"
  on public.leave_requests for update
  to authenticated
  using (public.is_hr_admin() or public.is_reporting_line(employee_id));

create policy "leave_requests_delete_hr_admin"
  on public.leave_requests for delete
  to authenticated using (public.is_hr_admin());

-- ---------------------------------------------------------------------------
-- attendance_raw_punches / attendance_daily: self + reporting line + HR.
-- ---------------------------------------------------------------------------
create policy "punches_select_scoped"
  on public.attendance_raw_punches for select
  to authenticated
  using (public.is_reporting_line(employee_id));

create policy "punches_write_hr_admin"
  on public.attendance_raw_punches for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

create policy "attendance_daily_select_scoped"
  on public.attendance_daily for select
  to authenticated
  using (public.is_reporting_line(employee_id));

create policy "attendance_daily_write_hr_admin"
  on public.attendance_daily for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());
