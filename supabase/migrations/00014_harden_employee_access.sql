-- HCM-T4 forward hardening for databases created by migrations 00001-00013.
-- This migration is intentionally idempotent.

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

-- ---------------------------------------------------------------------------
-- Protected employee columns
-- ---------------------------------------------------------------------------
create or replace function public.guard_employee_protected_columns()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  is_privileged boolean;
begin
  if auth.uid() is null then
    return new;
  end if;

  select exists (
    select 1
    from public.user_roles ur
    where ur.user_id = auth.uid()
      and ur.role in ('hr_admin', 'super_admin')
  ) into is_privileged;

  if not is_privileged and (
       new.employee_code     is distinct from old.employee_code
    or new.work_email        is distinct from old.work_email
    or new.first_name        is distinct from old.first_name
    or new.last_name         is distinct from old.last_name
    or new.date_of_birth     is distinct from old.date_of_birth
    or new.title             is distinct from old.title
    or new.department_id     is distinct from old.department_id
    or new.manager_id        is distinct from old.manager_id
    or new.location_id       is distinct from old.location_id
    or new.employment_status is distinct from old.employment_status
    or new.hire_date         is distinct from old.hire_date
    or new.termination_date  is distinct from old.termination_date
  ) then
    raise exception 'HR-0403: protected employee columns may only be changed by hr_admin'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_employees_guard_columns on public.employees;
create trigger trg_employees_guard_columns
  before update on public.employees
  for each row execute function public.guard_employee_protected_columns();

-- ---------------------------------------------------------------------------
-- Reporting-line helper: SECURITY DEFINER with a fixed search_path
-- ---------------------------------------------------------------------------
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
    select 1
    from chain
    where id = target_employee
  );
end;
$$;

revoke execute on function public.is_reporting_line(uuid) from public, anon;
grant execute on function public.is_reporting_line(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Employee SELECT scope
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

-- ---------------------------------------------------------------------------
-- HR FOR ALL policies require both USING (existing rows) and WITH CHECK
-- (incoming rows) so SELECT/UPDATE/DELETE work under RLS.
-- ---------------------------------------------------------------------------
drop policy if exists "locations_write_hr_admin" on public.locations;
create policy "locations_write_hr_admin"
  on public.locations for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "departments_write_hr_admin" on public.departments;
create policy "departments_write_hr_admin"
  on public.departments for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "leave_types_write_hr_admin" on public.leave_types;
create policy "leave_types_write_hr_admin"
  on public.leave_types for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "leave_policies_write_hr_admin" on public.leave_policies;
create policy "leave_policies_write_hr_admin"
  on public.leave_policies for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "holidays_write_hr_admin" on public.holidays;
create policy "holidays_write_hr_admin"
  on public.holidays for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "confidential_write_hr_admin" on public.employee_confidential;
create policy "confidential_write_hr_admin"
  on public.employee_confidential for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "user_roles_write_hr_admin" on public.user_roles;
create policy "user_roles_write_hr_admin"
  on public.user_roles for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "leave_balances_write_hr_admin" on public.leave_balances;
create policy "leave_balances_write_hr_admin"
  on public.leave_balances for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "punches_write_hr_admin" on public.attendance_raw_punches;
create policy "punches_write_hr_admin"
  on public.attendance_raw_punches for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "attendance_daily_write_hr_admin" on public.attendance_daily;
create policy "attendance_daily_write_hr_admin"
  on public.attendance_daily for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- ---------------------------------------------------------------------------
-- Authenticated, active-staff directory view
-- ---------------------------------------------------------------------------
drop view if exists public.directory_profiles;
create view public.directory_profiles
with (security_invoker = false, security_barrier = true) as
select
  e.id,
  e.employee_code,
  e.first_name || ' ' || e.last_name as full_name,
  e.title,
  d.name                          as department,
  e.department_id,
  l.city || ' (' || l.code || ')' as location,
  m.first_name || ' ' || m.last_name as manager_name,
  e.manager_id,
  e.work_email,
  e.avatar_url,
  e.employment_status
from public.employees e
left join public.departments d on d.id = e.department_id
left join public.locations   l on l.id = e.location_id
left join public.employees   m on m.id = e.manager_id
where e.employment_status <> 'terminated'
  and auth.uid() is not null;

comment on view public.directory_profiles is
  'Read-only directory for authenticated active staff (HCM-T4).';

revoke all privileges on public.directory_profiles from anon;
grant select on public.directory_profiles to authenticated;
