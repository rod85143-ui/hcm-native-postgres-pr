-- =============================================================================
-- HCM-T11: Atomic Leave Engine & Transactional PostgreSQL RPCs.
--
-- This migration introduces:
--   1. Company weekend configuration (leave_settings table).
--   2. calculate_working_days(start_date, end_date) -> numeric
--      Excludes configured weekends and dates in holidays table.
--   3. submit_leave_request  — validates, prevents overlap, reserves pending_days.
--   4. approve_leave_request — moves reserved pending_days to used_days.
--   5. reject_leave_request  — releases reserved pending_days.
--   6. cancel_leave_request  — employee cancels own request; releases pending_days.
--   All RPCs are SECURITY DEFINER, run atomically, enforce authorization via
--   can_decide_for / jwt_employee_id, and write to audit_logs via triggers.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Company leave settings (weekend days, etc.)
-- ---------------------------------------------------------------------------
create table if not exists public.leave_settings (
  id                uuid primary key default gen_random_uuid(),
  key               text not null unique,
  value             jsonb not null,
  description       text,
  updated_at        timestamptz not null default now()
);

drop trigger if exists trg_leave_settings_set_updated_at on public.leave_settings;
create trigger trg_leave_settings_set_updated_at
  before update on public.leave_settings
  for each row execute function public.set_updated_at();

alter table public.leave_settings enable row level security;

-- Readable by all authenticated; writable by HR only.
drop policy if exists "leave_settings_select_authenticated" on public.leave_settings;
create policy "leave_settings_select_authenticated"
  on public.leave_settings for select
  to authenticated using (true);

drop policy if exists "leave_settings_write_hr_admin" on public.leave_settings;
create policy "leave_settings_write_hr_admin"
  on public.leave_settings for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- Seed default weekend days: Saturday (6) and Sunday (7) per ISO-8601 (Monday=1..Sunday=7).
-- Stored as JSON array of integers for flexibility.
insert into public.leave_settings (key, value, description)
values ('weekend_days', '[6,7]'::jsonb, 'ISO-8601 day numbers treated as weekends (1=Mon .. 7=Sun). Default: Sat/Sun.')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Helper: get configured weekend days as int[]
-- ---------------------------------------------------------------------------
create or replace function public.get_weekend_days()
returns int[]
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(
    (select array_agg(elem::int)
     from jsonb_array_elements_text((select value from public.leave_settings where key = 'weekend_days')) as elem),
    '{6,7}'::int[]
  );
$$;

revoke execute on function public.get_weekend_days() from public, anon;
grant execute on function public.get_weekend_days() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. calculate_working_days(start_date, end_date) -> numeric
--    Counts working days in [start_date, end_date] inclusive,
--    excluding weekends and holidays.
-- ---------------------------------------------------------------------------
create or replace function public.calculate_working_days(
  p_start_date date,
  p_end_date date
)
returns numeric
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_weekend_days int[];
  v_holiday_count int;
  v_total_days int;
  v_weekend_count int;
  v_working_days numeric;
begin
  -- Validate input
  if p_start_date is null or p_end_date is null then
    raise exception 'start_date and end_date are required'
      using errcode = '22023';
  end if;
  if p_end_date < p_start_date then
    raise exception 'end_date must be on or after start_date'
      using errcode = '22023';
  end if;

  v_weekend_days := public.get_weekend_days();

  -- Total calendar days inclusive
  v_total_days := (p_end_date - p_start_date) + 1;

  -- Count weekend days in range using generate_series
  select count(*)
    into v_weekend_count
    from generate_series(p_start_date, p_end_date, interval '1 day') as gs(d)
    where extract(isodow from gs.d)::int = any(v_weekend_days);

  -- Count holidays in range (non-optional holidays only)
  select count(*)
    into v_holiday_count
    from public.holidays
    where holiday_date between p_start_date and p_end_date
      and is_optional = false;

  v_working_days := v_total_days - v_weekend_count - v_holiday_count;

  -- Ensure non-negative
  if v_working_days < 0 then
    v_working_days := 0;
  end if;

  return v_working_days;
end;
$$;

revoke execute on function public.calculate_working_days(date, date) from public, anon;
grant execute on function public.calculate_working_days(date, date) to authenticated, service_role;

comment on function public.calculate_working_days(date, date) is
  'Returns the number of working days between start_date and end_date inclusive, excluding configured weekends and non-optional holidays.';

-- ---------------------------------------------------------------------------
-- 4. submit_leave_request
--    Employee submits a leave request for themselves.
--    - Calculates working days using calculate_working_days
--    - Validates available balance (entitled + carried_over - used - pending >= requested)
--    - Prevents overlapping pending/approved requests for same employee + leave_type
--    - Inserts leave_request with status='pending' and calculated days_requested
--    - Increments leave_balances.pending_days
-- ---------------------------------------------------------------------------
create or replace function public.submit_leave_request(
  p_leave_type_id uuid,
  p_start_date date,
  p_end_date date,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_employee_id uuid;
  v_days_requested numeric;
  v_balance public.leave_balances%rowtype;
  v_available_days numeric;
  v_overlap_count int;
  v_request_id uuid;
begin
  -- Authenticate and resolve employee
  if auth.uid() is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  v_employee_id := public.jwt_employee_id();
  if v_employee_id is null then
    raise exception 'No employee mapping for current user' using errcode = '42501';
  end if;

  -- Validate dates
  if p_start_date is null or p_end_date is null then
    raise exception 'start_date and end_date are required' using errcode = '22023';
  end if;
  if p_end_date < p_start_date then
    raise exception 'end_date must be on or after start_date' using errcode = '22023';
  end if;

  -- Calculate working days
  v_days_requested := public.calculate_working_days(p_start_date, p_end_date);
  if v_days_requested <= 0 then
    raise exception 'No working days in the requested range (all weekends/holidays)' using errcode = '22023';
  end if;

  -- Fetch and lock the leave balance for the request's year
  select *
    into v_balance
    from public.leave_balances
   where employee_id = v_employee_id
     and leave_type_id = p_leave_type_id
     and year = extract(year from p_start_date)::integer
   for update;

  if not found then
    raise exception 'No leave balance found for this leave type and year' using errcode = '23514';
  end if;

  -- Available = entitled + carried_over - used - pending
  v_available_days := v_balance.entitled_days + v_balance.carried_over_days - v_balance.used_days - v_balance.pending_days;

  if v_days_requested > v_available_days then
    raise exception 'Insufficient leave balance. Available: ' || v_available_days::text || ' days, Requested: ' || v_days_requested::text || ' days'
      using errcode = '55000';
  end if;

  -- Prevent overlapping requests (pending or approved) for same employee + leave_type
  -- Overlap condition: existing.start_date <= new.end_date AND existing.end_date >= new.start_date
  select count(*)
    into v_overlap_count
    from public.leave_requests
   where employee_id = v_employee_id
     and leave_type_id = p_leave_type_id
     and status in ('pending', 'approved')
     and start_date <= p_end_date
     and end_date >= p_start_date;

  if v_overlap_count > 0 then
    raise exception 'Overlapping leave request exists for this leave type' using errcode = '55000';
  end if;

  -- Insert the leave request
  insert into public.leave_requests (employee_id, leave_type_id, start_date, end_date, days_requested, status, reason)
  values (v_employee_id, p_leave_type_id, p_start_date, p_end_date, v_days_requested, 'pending', p_reason)
  returning id into v_request_id;

  -- Increment pending_days on the balance
  update public.leave_balances
     set pending_days = pending_days + v_days_requested,
         updated_at = now()
   where id = v_balance.id;

  return v_request_id;
end;
$$;

revoke all on function public.submit_leave_request(uuid, date, date, text) from public, anon, service_role;
grant execute on function public.submit_leave_request(uuid, date, date, text) to authenticated;

comment on function public.submit_leave_request(uuid, date, date, text) is
  'Submits a leave request for the current employee. Calculates working days, validates balance, prevents overlaps, reserves pending_days. Returns request UUID.';

-- ---------------------------------------------------------------------------
-- 5. approve_leave_request
--    Manager/HR approves a pending leave request.
--    - Authorization via can_decide_for(request.employee_id)
--    - Moves days from pending_days to used_days on leave_balances
--    - Updates leave_request status to 'approved', sets decided_by/decided_at
-- ---------------------------------------------------------------------------
create or replace function public.approve_leave_request(
  p_request_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_request public.leave_requests%rowtype;
  v_balance public.leave_balances%rowtype;
  v_actor_employee_id uuid;
  v_days numeric;
begin
  if auth.uid() is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  -- Lock the request
  select *
    into v_request
    from public.leave_requests
   where id = p_request_id
   for update;

  if not found then
    raise exception 'Leave request not found' using errcode = 'P0002';
  end if;

  -- Authorization: can_decide_for enforces reporting chain + HR rules + no self-decide
  if not public.can_decide_for(v_request.employee_id) then
    raise exception 'Decision rejected by RLS' using errcode = '42501';
  end if;

  if v_request.status <> 'pending' then
    raise exception 'Only pending leave requests can be approved' using errcode = '55000';
  end if;

  -- Resolve actor employee_id for decided_by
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

  -- Lock and update the balance: move days from pending -> used
  select *
    into v_balance
    from public.leave_balances
   where employee_id = v_request.employee_id
     and leave_type_id = v_request.leave_type_id
     and year = extract(year from v_request.start_date)::integer
   for update;

  if not found then
    raise exception 'No matching leave balance exists for this request' using errcode = '23514';
  end if;

  v_days := v_request.days_requested;

  -- Decrement pending_days, increment used_days (capped at entitled + carried_over)
  update public.leave_balances
     set used_days = least(
           v_balance.entitled_days + v_balance.carried_over_days,
           v_balance.used_days + v_days
         ),
         pending_days = greatest(0, v_balance.pending_days - v_days),
         updated_at = now()
   where id = v_balance.id;

  -- Update the request status
  update public.leave_requests
     set status = 'approved'::public.leave_request_status,
         decided_by = v_actor_employee_id,
         decided_at = now(),
         updated_at = now()
   where id = v_request.id;
end;
$$;

revoke all on function public.approve_leave_request(uuid) from public, anon, service_role;
grant execute on function public.approve_leave_request(uuid) to authenticated;

comment on function public.approve_leave_request(uuid) is
  'Approves a pending leave request. Authorization via can_decide_for. Moves reserved pending_days to used_days.';

-- ---------------------------------------------------------------------------
-- 6. reject_leave_request
--    Manager/HR rejects a pending leave request.
--    - Authorization via can_decide_for(request.employee_id)
--    - Releases reserved pending_days on leave_balances
--    - Updates leave_request status to 'rejected', sets decided_by/decided_at
-- ---------------------------------------------------------------------------
create or replace function public.reject_leave_request(
  p_request_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_request public.leave_requests%rowtype;
  v_balance public.leave_balances%rowtype;
  v_actor_employee_id uuid;
  v_days numeric;
begin
  if auth.uid() is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  -- Lock the request
  select *
    into v_request
    from public.leave_requests
   where id = p_request_id
   for update;

  if not found then
    raise exception 'Leave request not found' using errcode = 'P0002';
  end if;

  -- Authorization
  if not public.can_decide_for(v_request.employee_id) then
    raise exception 'Decision rejected by RLS' using errcode = '42501';
  end if;

  if v_request.status <> 'pending' then
    raise exception 'Only pending leave requests can be rejected' using errcode = '55000';
  end if;

  -- Resolve actor employee_id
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

  -- Lock and update the balance: release pending_days
  select *
    into v_balance
    from public.leave_balances
   where employee_id = v_request.employee_id
     and leave_type_id = v_request.leave_type_id
     and year = extract(year from v_request.start_date)::integer
   for update;

  if not found then
    raise exception 'No matching leave balance exists for this request' using errcode = '23514';
  end if;

  v_days := v_request.days_requested;

  -- Decrement pending_days (don't go below 0)
  update public.leave_balances
     set pending_days = greatest(0, v_balance.pending_days - v_days),
         updated_at = now()
   where id = v_balance.id;

  -- Update the request status
  update public.leave_requests
     set status = 'rejected'::public.leave_request_status,
         decided_by = v_actor_employee_id,
         decided_at = now(),
         updated_at = now()
   where id = v_request.id;
end;
$$;

revoke all on function public.reject_leave_request(uuid) from public, anon, service_role;
grant execute on function public.reject_leave_request(uuid) to authenticated;

comment on function public.reject_leave_request(uuid) is
  'Rejects a pending leave request. Authorization via can_decide_for. Releases reserved pending_days.';

-- ---------------------------------------------------------------------------
-- 7. cancel_leave_request
--    Employee cancels their own leave request.
--    Rules:
--      - Only the requester can cancel (never a manager/HR).
--      - If status = 'pending': release pending_days, set status = 'cancelled'.
--      - If status = 'approved': requires manager/HR to revert (not implemented here;
--        employee cannot cancel an approved request directly — they must request
--        a manager/HR to reject/revert). We raise an error for approved.
--      - If status = 'rejected' or 'cancelled': no-op / error.
-- ---------------------------------------------------------------------------
create or replace function public.cancel_leave_request(
  p_request_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_request public.leave_requests%rowtype;
  v_balance public.leave_balances%rowtype;
  v_employee_id uuid;
  v_days numeric;
begin
  if auth.uid() is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  v_employee_id := public.jwt_employee_id();
  if v_employee_id is null then
    raise exception 'No employee mapping for current user' using errcode = '42501';
  end if;

  -- Lock the request
  select *
    into v_request
    from public.leave_requests
   where id = p_request_id
   for update;

  if not found then
    raise exception 'Leave request not found' using errcode = 'P0002';
  end if;

  -- Only the requester may cancel
  if v_request.employee_id <> v_employee_id then
    raise exception 'Only the requester may cancel their own leave request' using errcode = '42501';
  end if;

  if v_request.status = 'cancelled' then
    raise exception 'Leave request is already cancelled' using errcode = '55000';
  end if;

  if v_request.status = 'rejected' then
    raise exception 'Cannot cancel a rejected leave request' using errcode = '55000';
  end if;

  if v_request.status = 'approved' then
    raise exception 'Approved leave requests cannot be cancelled by the employee. Contact your manager or HR to revert.'
      using errcode = '55000';
  end if;

  -- status = 'pending': release pending_days
  v_days := v_request.days_requested;

  select *
    into v_balance
    from public.leave_balances
   where employee_id = v_request.employee_id
     and leave_type_id = v_request.leave_type_id
     and year = extract(year from v_request.start_date)::integer
   for update;

  if found then
    update public.leave_balances
       set pending_days = greatest(0, v_balance.pending_days - v_days),
           updated_at = now()
     where id = v_balance.id;
  end if;

  -- Update request status to cancelled
  update public.leave_requests
     set status = 'cancelled'::public.leave_request_status,
         updated_at = now()
   where id = v_request.id;
end;
$$;

revoke all on function public.cancel_leave_request(uuid) from public, anon, service_role;
grant execute on function public.cancel_leave_request(uuid) to authenticated;

comment on function public.cancel_leave_request(uuid) is
  'Cancels a pending leave request by the requester. Releases reserved pending_days. Approved requests cannot be cancelled by the employee.';

-- ---------------------------------------------------------------------------
-- 8. Indexes for performance
-- ---------------------------------------------------------------------------
-- Overlap check index
create index if not exists leave_requests_overlap_check_idx
  on public.leave_requests (employee_id, leave_type_id, start_date, end_date)
  where status in ('pending', 'approved');

-- Balance lookup index (already have unique constraint, but this helps with year filter)
create index if not exists leave_balances_employee_type_year_idx
  on public.leave_balances (employee_id, leave_type_id, year);

-- Holiday date index (already unique on holiday_date)

-- ---------------------------------------------------------------------------
-- 9. Grant select on leave_settings for authenticated
-- ---------------------------------------------------------------------------
grant select on public.leave_settings to authenticated;

comment on table public.leave_settings is
  'Company-wide leave configuration (e.g., weekend days). Readable by all authenticated; writable by HR admin.';