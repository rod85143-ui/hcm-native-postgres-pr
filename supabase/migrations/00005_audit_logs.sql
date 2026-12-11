-- =============================================================================
-- HCM-T9: Immutable audit_logs + log_row_changes() trigger.
--
-- The trigger is SECURITY DEFINER so INSERTs succeed regardless of the
-- calling role. UPDATE and DELETE privileges are revoked from every
-- application/service role, making the log append-only.
-- =============================================================================

create table public.audit_logs (
  id         uuid primary key default gen_random_uuid(),
  table_name text not null,
  record_id  text not null,
  action     text not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  old_data   jsonb,
  new_data   jsonb,
  changed_by uuid,
  changed_at timestamptz not null default now()
);

alter table public.audit_logs enable row level security;
alter table public.audit_logs force row level security;

-- Only HR admins may read the audit trail; writes happen exclusively via the
-- SECURITY DEFINER trigger.
create policy "audit_logs_select_hr_admin"
  on public.audit_logs for select
  to authenticated
  using (public.jwt_role() in ('hr_admin', 'super_admin'));

-- BEFORE-INSERT-free, per-row AFTER trigger. old_data/new_data are full
-- JSONB row snapshots; the primary key is resolved from either row image.
create or replace function public.log_row_changes()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old jsonb;
  v_new jsonb;
  v_id  text;
begin
  v_old := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;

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

-- Attach to the tables required by HCM-T9
create trigger trg_audit_employees
  after insert or update or delete on public.employees
  for each row execute function public.log_row_changes();

create trigger trg_audit_employee_confidential
  after insert or update or delete on public.employee_confidential
  for each row execute function public.log_row_changes();

create trigger trg_audit_leave_balances
  after insert or update or delete on public.leave_balances
  for each row execute function public.log_row_changes();

create trigger trg_audit_user_roles
  after insert or update or delete on public.user_roles
  for each row execute function public.log_row_changes();

-- Immutability: no application or service role may UPDATE or DELETE
revoke update, delete on public.audit_logs from authenticated, anon, service_role;
revoke update, delete on public.audit_logs from public;   -- future app roles

comment on table public.audit_logs is
  'Append-only change log written by log_row_changes() triggers (HCM-T9). UPDATE/DELETE revoked for all application and service roles.';
