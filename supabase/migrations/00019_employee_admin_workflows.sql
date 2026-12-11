create or replace function public.hr_terminate_employee(
  p_employee_id uuid,
  p_termination_date date,
  p_replacement_manager_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee public.employees%rowtype;
  v_replacement public.employees%rowtype;
  v_active_reports integer;
begin
  if auth.uid() is null or not public.is_hr_admin() then
    raise exception 'HR administrator access required'
      using errcode = '42501';
  end if;

  select *
    into v_employee
    from public.employees
   where id = p_employee_id
   for update;

  if not found then
    raise exception 'Employee not found'
      using errcode = 'P0002';
  end if;

  if v_employee.employment_status = 'terminated' then
    raise exception 'Employee is already terminated'
      using errcode = '55000';
  end if;

  if p_employee_id = public.jwt_employee_id() then
    raise exception 'You cannot terminate your own employee record'
      using errcode = '42501';
  end if;

  if p_termination_date is null or p_termination_date < v_employee.hire_date then
    raise exception 'Termination date must be on or after the hire date'
      using errcode = '22023';
  end if;

  select count(*)
    into v_active_reports
    from public.employees
   where manager_id = p_employee_id
     and employment_status <> 'terminated';

  if v_active_reports > 0 and p_replacement_manager_id is null then
    raise exception 'Choose a replacement manager before terminating this employee'
      using errcode = '23514';
  end if;

  if p_replacement_manager_id is not null then
    if p_replacement_manager_id = p_employee_id then
      raise exception 'An employee cannot replace themselves as manager'
        using errcode = '23514';
    end if;

    select *
      into v_replacement
      from public.employees
     where id = p_replacement_manager_id
     for update;

    if not found or v_replacement.employment_status not in ('active', 'probation') then
      raise exception 'Replacement manager must be an active employee'
        using errcode = '23514';
    end if;

    update public.employees
       set manager_id = p_replacement_manager_id
     where manager_id = p_employee_id
       and employment_status <> 'terminated';
  end if;

  update public.employees
     set employment_status = 'terminated',
         termination_date = p_termination_date
   where id = p_employee_id;
end;
$$;

revoke all on function public.hr_terminate_employee(uuid, date, uuid)
  from public, anon, service_role;
grant execute on function public.hr_terminate_employee(uuid, date, uuid)
  to authenticated;

comment on function public.hr_terminate_employee(uuid, date, uuid) is
  'HR-only atomic termination; retains the employee, reassigns active reports, and audits each change.';
