-- =============================================================================
-- HCM-T11 (hardening): Concurrent overlap protection + approval balance integrity + working-day fix.
--
-- This migration hardens the atomic leave engine introduced in 00022:
--
--   1. GiST exclusion constraint on leave_requests — prevents overlapping
--      pending/approved date ranges for the same employee + leave type at the
--      database level, eliminating the race window where two concurrent
--      submissions both pass the application-level overlap check before either
--      inserts.
--
--   2. Rewritten approve_leave_request() — replaces silent balance capping
--      (least()) with explicit validation: rejects the transaction atomically
--      when the pending reservation is insufficient or the approval would
--      exceed the entitled + carried_over entitlement.
--
--   3. Fixed calculate_working_days() — prevents double subtraction when a
--      holiday falls on a configured weekend day.
--
-- All changes are idempotent and safe to apply after 00022 has already run.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Enable btree_gist extension (required for GiST exclusion on scalars + ranges)
-- ---------------------------------------------------------------------------
create extension if not exists btree_gist;

-- ---------------------------------------------------------------------------
-- 2. Fix calculate_working_days() — avoid double-subtraction of weekend+holiday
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

  -- Count holidays in range that fall on non-weekend days only.
  -- Holidays on weekends are already excluded as weekend days; counting them
  -- again would double-subtract.
  select count(*)
    into v_holiday_count
    from public.holidays
   where holiday_date between p_start_date and p_end_date
     and is_optional = false
     and not (extract(isodow from holiday_date)::int = any(v_weekend_days));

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
  'Returns the number of working days between start_date and end_date inclusive, excluding configured weekends and non-optional holidays. Holidays falling on weekends are not double-subtracted.';

-- ---------------------------------------------------------------------------
-- 3. GiST exclusion constraint — no overlapping pending/approved leave ranges
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'leave_requests_no_overlap'
      and conrelid = 'public.leave_requests'::regclass
  ) then
    alter table public.leave_requests
      add constraint leave_requests_no_overlap
      exclude using gist (
        employee_id with =,
        leave_type_id with =,
        daterange(start_date, end_date, '[]') with &&
      )
      where (status in ('pending', 'approved'));
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Rewritten approve_leave_request() — explicit balance validation, no silent cap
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
    raise exception 'Sign in required'
      using errcode = '42501';
  end if;

  -- Lock the request row (serializes concurrent decisions on the same request)
  select *
    into v_request
    from public.leave_requests
   where id = p_request_id
   for update;

  if not found then
    raise exception 'Leave request not found'
      using errcode = 'P0002';
  end if;

  -- Authorization: can_decide_for enforces reporting chain + HR rules + no self-decide
  if not public.can_decide_for(v_request.employee_id) then
    raise exception 'Decision rejected by RLS'
      using errcode = '42501';
  end if;

  if v_request.status <> 'pending' then
    raise exception 'Only pending leave requests can be approved'
      using errcode = '55000';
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

  -- Lock the balance row (serializes concurrent balance mutations)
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

  -- Validate that the pending reservation covers the requested days
  if v_balance.pending_days < v_days then
    raise exception 'Insufficient pending reservation. Pending: ' || v_balance.pending_days::text ||
      ', Required: ' || v_days::text
      using errcode = '55000';
  end if;

  -- Validate that moving pending -> used does not exceed entitlement
  if v_balance.used_days + v_days > v_balance.entitled_days + v_balance.carried_over_days then
    raise exception 'Approval would exceed entitlement. Entitled+Carried: ' ||
      (v_balance.entitled_days + v_balance.carried_over_days)::text ||
      ', Used+Requested: ' || (v_balance.used_days + v_days)::text
      using errcode = '55000';
  end if;

  -- Move days from pending to used (no silent cap — validated above)
  update public.leave_balances
     set used_days = v_balance.used_days + v_days,
         pending_days = v_balance.pending_days - v_days,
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
  'Approves a pending leave request. Authorization via can_decide_for. Validates pending reservation and entitlement before moving days from pending_days to used_days. Rejects atomically if insufficient.';

-- ---------------------------------------------------------------------------
-- 5. Refresh existing partial index for overlap checks (application-level hint)
-- ---------------------------------------------------------------------------
create index if not exists leave_requests_overlap_check_idx
  on public.leave_requests (employee_id, leave_type_id, start_date, end_date)
  where status in ('pending', 'approved');

comment on constraint leave_requests_no_overlap on public.leave_requests is
  'Prevents overlapping pending/approved leave date ranges for the same employee and leave type. Enforced at the database level via GiST exclusion.';