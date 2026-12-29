-- Apply the HCM-T9 audit protections and atomic leave-approval workflow to
-- databases that already ran the original audit migration.

create or replace function public.log_row_changes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_id  text;
begin
  v_old := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;

  if tg_table_name = 'employee_confidential' then
    v_old := v_old - 'national_id' - 'bank_iban' - 'base_salary';
    v_new := v_new - 'national_id' - 'bank_iban' - 'base_salary';
  end if;

  if v_new is not null then
    v_id := coalesce(v_new ->> 'id', v_new ->> 'employee_id');
  else
    v_id := coalesce(v_old ->> 'id', v_old ->> 'employee_id');
  end if;

  insert into public.audit_logs (table_name, record_id, action, old_data, new_data, changed_by)
  values (tg_table_name, coalesce(v_id, '<no-pk>'), tg_op, v_old, v_new, auth.uid());

  return null;
end;
$$;

create or replace function public.prevent_audit_log_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  raise exception 'audit_logs is append-only'
    using errcode = '55000';
end;
$$;

drop trigger if exists trg_audit_logs_prevent_update_delete on public.audit_logs;
drop trigger if exists trg_audit_logs_prevent_truncate on public.audit_logs;

create trigger trg_audit_logs_prevent_update_delete
  before update or delete on public.audit_logs
  for each row execute function public.prevent_audit_log_mutation();

create trigger trg_audit_logs_prevent_truncate
  before truncate on public.audit_logs
  for each statement execute function public.prevent_audit_log_mutation();

revoke insert, update, delete, truncate on public.audit_logs
  from authenticated, anon, service_role, public;

drop trigger if exists trg_audit_leave_requests on public.leave_requests;
create trigger trg_audit_leave_requests
  after insert or update or delete on public.leave_requests
  for each row execute function public.log_row_changes();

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

  if not (
    public.is_hr_admin()
    or (
      public.is_reporting_line(v_request.employee_id)
      and v_request.employee_id <> public.jwt_employee_id()
    )
  ) then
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

comment on table public.audit_logs is
  'Append-only change log written by log_row_changes() triggers (HCM-T9); confidential identifiers, bank details, and salary are omitted.';
