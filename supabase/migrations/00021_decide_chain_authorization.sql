-- =============================================================================
-- Decision authorization + head/chief profile visibility.
--
-- can_decide_for(target): an employee may decide leave/attendance requests
-- only when ALL of the following hold:
--   * never for themselves (no self-acceptance / self-rejection, HR included);
--   * the decider is in the requester's reporting chain (manager or any
--     ancestor), OR the decider is HR admin / super admin AND the requester
--     is not themselves HR admin / super admin. When an HR admin raises a
--     request, only their reporting head (e.g. the CEO above them) decides.
--
-- is_org_full_access(): Department Heads and Chiefs (title contains "Head"
-- or "Chief") can read every employee profile row. Confidential data stays
-- HR/finance-only — this only widens the employees table read.
-- =============================================================================

create or replace function public.is_in_reporting_chain(viewer uuid, target uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  if viewer is null or target is null then
    return false;
  end if;
  return exists (
    with recursive chain as (
      select id from public.employees where id = viewer
      union all
      select e.id
      from public.employees e
      join chain c on e.manager_id = c.id
    )
    select 1 from chain where id = target
  );
end;
$$;

create or replace function public.can_decide_for(target_employee uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  viewer uuid := public.jwt_employee_id();
begin
  if viewer is null or viewer = target_employee then
    return false;
  end if;
  if public.is_in_reporting_chain(viewer, target_employee) then
    return true;
  end if;
  if public.is_hr_admin() then
    return not exists (
      select 1
      from public.user_roles ur
      where ur.employee_id = target_employee
        and ur.role in ('hr_admin', 'super_admin')
    );
  end if;
  return false;
end;
$$;

create or replace function public.is_org_full_access()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.employees e
    where e.id = public.jwt_employee_id()
      and e.employment_status <> 'terminated'
      and (e.title ilike '%head%' or e.title ilike '%chief%')
  );
$$;

revoke execute on function public.is_in_reporting_chain(uuid, uuid) from public, anon;
revoke execute on function public.can_decide_for(uuid) from public, anon;
revoke execute on function public.is_org_full_access() from public, anon;
grant execute on function public.is_in_reporting_chain(uuid, uuid) to authenticated, service_role;
grant execute on function public.can_decide_for(uuid) to authenticated, service_role;
grant execute on function public.is_org_full_access() to authenticated, service_role;

-- Employees: heads/chiefs gain full profile-row read (confidential stays scoped).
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
      or public.is_org_full_access()
    )
  );

-- Decide policies now delegate to can_decide_for (no self-decision for anyone).
drop policy if exists "attendance_adjustments_update_decider" on public.attendance_adjustments;
create policy "attendance_adjustments_update_decider"
  on public.attendance_adjustments for update
  to authenticated
  using (public.can_decide_for(employee_id))
  with check (public.can_decide_for(employee_id));

drop policy if exists "leave_requests_update_decider" on public.leave_requests;
create policy "leave_requests_update_decider"
  on public.leave_requests for update
  to authenticated
  using (public.can_decide_for(employee_id))
  with check (public.can_decide_for(employee_id));

-- decide_leave_request RPC: same authorization (can_decide_for), body otherwise
-- identical to migration 00015.
create or replace function public.decide_leave_request(
  p_request_id uuid,
  p_decision text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.leave_requests%rowtype;
  v_balance public.leave_balances%rowtype;
  v_actor_employee_id uuid;
  v_days numeric;
begin
  if auth.uid() is null then
    raise exception 'Sign in required'
      using errcode = '42501';
  end if;

  if p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected'
      using errcode = '22023';
  end if;

  select *
    into v_request
    from public.leave_requests
   where id = p_request_id
   for update;

  if not found then
    raise exception 'Leave request not found'
      using errcode = 'P0002';
  end if;

  if not public.can_decide_for(v_request.employee_id) then
    raise exception 'Decision rejected by RLS'
      using errcode = '42501';
  end if;

  if v_request.status <> 'pending' then
    raise exception 'Only pending leave requests can be decided'
      using errcode = '55000';
  end if;

  v_actor_employee_id := public.jwt_employee_id();
  if v_actor_employee_id is null then
    select ur.employee_id
      into v_actor_employee_id
      from public.user_roles ur
     where ur.user_id = auth.uid();
  end if;
  if v_actor_employee_id is null and auth.jwt() ->> 'email' is not null then
    select e.id
      into v_actor_employee_id
      from public.employees e
     where e.work_email = auth.jwt() ->> 'email'
     limit 1;
  end if;

  if p_decision = 'approved' then
    select *
      into v_balance
      from public.leave_balances
     where employee_id = v_request.employee_id
       and leave_type_id = v_request.leave_type_id
       and year = extract(year from v_request.start_date)::integer
     for update;

    if not found then
      raise exception 'No matching leave balance exists for this request'
        using errcode = '23514';
    end if;

    v_days := v_request.days_requested;
    update public.leave_balances
       set used_days = least(
             v_balance.entitled_days + v_balance.carried_over_days,
             v_balance.used_days + v_days
           ),
           pending_days = greatest(0, v_balance.pending_days - v_days),
           updated_at = now()
     where id = v_balance.id;
  end if;

  update public.leave_requests
     set status = p_decision::public.leave_request_status,
         decided_by = v_actor_employee_id,
         decided_at = now(),
         updated_at = now()
   where id = v_request.id;
end;
$$;

revoke all on function public.decide_leave_request(uuid, text)
  from public, anon, service_role;
grant execute on function public.decide_leave_request(uuid, text)
  to authenticated;

comment on function public.can_decide_for(uuid) is
  'Decision eligibility: never self; reporting chain, or HR/super admin deciding non-HR requesters (HR requesters are decided by their reporting head).';
comment on function public.is_org_full_access() is
  'True for Department Heads / Chiefs (title contains Head or Chief) mapped to an active employee.';
