-- Helper: is_manager() — returns true if the current session user is a manager,
-- hr_admin, super_admin, or finance_admin
create or replace function public.is_manager() returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select app.current_employee_role() in ('manager', 'hr_admin', 'super_admin', 'finance_admin');
$$;

-- 2-Tier State Machine & Anti-Self-Approval Trigger
create or replace function public.guard_expense_claim_transition() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_current_status text;
  v_approver_role text;
  v_claim_employee_id uuid;
begin
  if tg_op = 'UPDATE' then
    v_current_status := old.status;
    v_claim_employee_id := old.employee_id;
    select app.current_user_role() into v_approver_role;

    if new.approver_id = v_claim_employee_id then
      raise exception 'Self-approval not allowed: approver_id cannot be the claim employee_id'
        using errcode = '42501';
    end if;

    case
      when v_current_status = 'submitted' then
        if new.status not in ('manager_approved', 'rejected') then
          raise exception 'Invalid transition from submitted to %', new.status using errcode = '42501';
        end if;
        if new.status = 'manager_approved' and v_approver_role not in ('manager', 'hr_admin', 'super_admin') then
          raise exception 'Only manager can approve submitted claims' using errcode = '42501';
        end if;

      when v_current_status = 'manager_approved' then
        if new.status not in ('finance_approved', 'rejected') then
          raise exception 'Invalid transition from manager_approved to %', new.status using errcode = '42501';
        end if;
        if new.status = 'finance_approved' and v_approver_role not in ('finance_admin', 'super_admin') then
          raise exception 'Only finance_admin can approve manager-approved claims' using errcode = '42501';
        end if;

      when v_current_status = 'rejected' then
        raise exception 'Cannot transition from rejected status' using errcode = '42501';

      when v_current_status = 'finance_approved' then
        if new.status not in ('reimbursed') then
          raise exception 'Invalid transition from finance_approved to %', new.status using errcode = '42501';
        end if;
        if new.status = 'reimbursed' and v_approver_role not in ('finance_admin', 'super_admin') then
          raise exception 'Only finance_admin can approve reimbursed claims' using errcode = '42501';
        end if;

      when v_current_status = 'reimbursed' then
        raise exception 'Cannot transition from reimbursed status' using errcode = '42501';

      else
        raise exception 'Invalid current status: %', v_current_status using errcode = '42501';
    end case;
  end if;

  return new;
end;
$$;

create trigger trg_guard_expense_claim_transition
  before update on public.expense_claims
  for each row execute function public.guard_expense_claim_transition();

-- Outbox trigger
create or replace function public.emit_expense_claim_outbox() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_event_type text;
begin
  if tg_op = 'UPDATE' and old.status is distinct from new.status then
    if new.status = 'manager_approved' then
      v_event_type := 'expense.manager_approved';
    elsif new.status = 'finance_approved' then
      v_event_type := 'expense.finance_approved';
    elsif new.status = 'reimbursed' then
      v_event_type := 'expense.reimbursed';
    elsif new.status = 'rejected' then
      v_event_type := 'expense.rejected';
    else
      return new;
    end if;

    insert into public.outbox_events (
      event_type,
      aggregate_id,
      payload,
      status,
      max_attempts,
      run_at,
      created_at,
      updated_at
    ) values (
      v_event_type,
      new.id,
      jsonb_build_object(
        'claim_id', new.id,
        'employee_id', new.employee_id,
        'status', new.status,
        'amount', new.amount,
        'currency', new.currency,
        'description', new.description,
        'previous_status', old.status
      ),
      'pending',
      5,
      now(),
      now(),
      now()
    );
  end if;

  return new;
end;
$$;

create trigger trg_emit_expense_claim_outbox
  after update on public.expense_claims
  for each row execute function public.emit_expense_claim_outbox();