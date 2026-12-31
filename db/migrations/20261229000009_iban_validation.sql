-- =============================================================================
-- HCM Platform — T29 IBAN Pre-Lock Validation & Bank CSV Export Support
--
-- 1. Add iban_check_digit function for MOD-97 IBAN validation
-- 2. Add validate_payroll_run_ibans() function that returns violations:
--    - Missing/NULL IBAN
--    - Duplicate IBAN shared by two employees
--    - Invalid IBAN format/length/MOD-97 checksum
-- 3. Modify transition_payroll_status() to block in_review -> locked when
--    IBAN validation errors exist
-- =============================================================================

-- migrate:up
-- ---------------------------------------------------------------------------

-- 1. IBAN MOD-97 validation helper
--    Standard IBAN validation algorithm:
--      a) Move first 4 characters to the end
--      b) Replace A=10..Z=35
--      c) Compute MOD 97, result must be 1
create or replace function public.iban_check_digit(p_iban text)
returns integer
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
  v_iban text;
  v_rearranged text;
  v_char text;
  v_numeric text;
  v_i integer;
  v_len integer;
  v_remainder bigint;
  v_chunk text;
begin
  -- Normalize: uppercase, remove spaces
  v_iban := upper(trim(p_iban));
  v_iban := regexp_replace(v_iban, '\s', '', 'g');

  -- Minimum IBAN length check (country code 2 + check digits 2 + at least 1)
  if length(v_iban) < 5 then
    return 0;
  end if;

  -- Move first 4 chars to end
  v_rearranged := substring(v_iban from 5) || substring(v_iban from 1 for 4);

  -- Convert letters to numbers (A=10, B=11, ..., Z=35)
  v_numeric := '';
  v_len := length(v_rearranged);
  for v_i in 1..v_len loop
    v_char := substring(v_rearranged from v_i for 1);
    if v_char ~ '[A-Z]' then
      v_numeric := v_numeric || (ascii(v_char) - ascii('A') + 10)::text;
    else
      v_numeric := v_numeric || v_char;
    end if;
  end loop;

  -- Compute MOD 97 by processing in chunks (to avoid bigint overflow)
  v_remainder := 0;
  v_i := 1;
  while v_i <= length(v_numeric) loop
    v_chunk := substring(v_numeric from v_i for 9);
    v_remainder := ((v_remainder::text || v_chunk)::bigint) % 97;
    v_i := v_i + 9;
  end loop;

  return v_remainder;
end;
$$;

comment on function public.iban_check_digit(text) is
  'Returns MOD-97 remainder of IBAN. Valid IBANs return 1.';

-- 2. Pre-lock IBAN validation function
--    Returns a set of violations for active employees in a payroll run
create or replace function public.validate_payroll_run_ibans(p_payroll_run_id uuid)
returns table (
  violation_type text,
  employee_id uuid,
  employee_code text,
  employee_name text,
  iban_value text,
  reason text
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_run_exists boolean;
begin
  -- Verify payroll run exists
  select exists(select 1 from public.payroll_runs where id = p_payroll_run_id)
  into v_run_exists;

  if not v_run_exists then
    raise exception 'Payroll run not found: %', p_payroll_run_id
      using errcode = 'P0001';
  end if;

  -- (a) Missing/NULL IBAN
  return query
  select
    'missing_iban' as violation_type,
    e.id as employee_id,
    e.employee_code,
    e.first_name || ' ' || e.last_name as employee_name,
    null::text as iban_value,
    'No IBAN on file for employee' as reason
  from public.employees e
  join public.payslips p on p.employee_id = e.id
  left join public.employee_bank_accounts b on b.employee_id = e.id and b.is_primary = true
  where p.payroll_run_id = p_payroll_run_id
    and e.employment_status <> 'terminated'
    and (b.iban is null or trim(b.iban) = '');

  -- (b) Duplicate IBAN shared by two employees
  return query
  select
    'duplicate_iban' as violation_type,
    e.id as employee_id,
    e.employee_code,
    e.first_name || ' ' || e.last_name as employee_name,
    b.iban as iban_value,
    'IBAN is shared with another employee' as reason
  from public.employees e
  join public.payslips p on p.employee_id = e.id
  join public.employee_bank_accounts b on b.employee_id = e.id and b.is_primary = true
  where p.payroll_run_id = p_payroll_run_id
    and e.employment_status <> 'terminated'
    and b.iban is not null
    and trim(b.iban) <> ''
    and (
      select count(*)
      from public.employees e2
      join public.employee_bank_accounts b2 on b2.employee_id = e2.id and b2.is_primary = true
      where b2.iban = b.iban
        and b2.iban is not null
    ) > 1
  order by b.iban, e.employee_code;

  -- (c) Invalid IBAN format/length/MOD-97 checksum
  return query
  select
    'invalid_iban' as violation_type,
    e.id as employee_id,
    e.employee_code,
    e.first_name || ' ' || e.last_name as employee_name,
    b.iban as iban_value,
    case
      when length(upper(regexp_replace(b.iban, '\s', '', 'g'))) < 5 then 'IBAN too short'
      when not upper(b.iban) ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]+$' then 'IBAN contains invalid characters'
      when public.iban_check_digit(b.iban) <> 1 then 'IBAN MOD-97 checksum failed'
      else 'IBAN validation failed'
    end as reason
  from public.employees e
  join public.payslips p on p.employee_id = e.id
  join public.employee_bank_accounts b on b.employee_id = e.id and b.is_primary = true
  where p.payroll_run_id = p_payroll_run_id
    and e.employment_status <> 'terminated'
    and b.iban is not null
    and trim(b.iban) <> ''
    and (
      length(upper(regexp_replace(b.iban, '\s', '', 'g'))) < 5
      or not upper(b.iban) ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]+$'
      or public.iban_check_digit(b.iban) <> 1
    );
end;
$$;

comment on function public.validate_payroll_run_ibans(uuid) is
  'Returns IBAN violations for all active employees in a payroll run. Empty result means all IBANs valid.';

-- 3. Update transition_payroll_status to block lock when IBAN violations exist
create or replace function public.transition_payroll_status(
  p_run_id uuid,
  p_new_status text
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_current_status text;
  v_now timestamptz := now();
  v_violation_count integer;
begin
  select status into v_current_status
  from public.payroll_runs
  where id = p_run_id;

  if v_current_status is null then
    raise exception 'Payroll run not found: %', p_run_id
      using errcode = 'P0001';
  end if;

  -- When transitioning TO locked, run IBAN pre-lock validation
  if p_new_status = 'locked' and v_current_status <> 'locked' then
    select count(*) into v_violation_count
    from public.validate_payroll_run_ibans(p_run_id);

    if v_violation_count > 0 then
      raise exception 'Payroll run cannot be locked: % employee(s) have IBAN violations. Run validate_payroll_run_ibans(%s) for details.',
        v_violation_count, p_run_id
        using errcode = '42501';
    end if;
  end if;

  -- Validate sequential transition
  case
    when v_current_status = 'in_review' then
      if p_new_status not in ('locked') then
        raise exception 'Invalid transition from in_review to %', p_new_status
          using errcode = '42501';
      end if;

    when v_current_status = 'locked' then
      if p_new_status not in ('disbursed') then
        raise exception 'Invalid transition from locked to %', p_new_status
          using errcode = '42501';
      end if;

    when v_current_status = 'disbursed' then
      raise exception 'Cannot transition from disbursed status'
        using errcode = '42501';

    else
      raise exception 'Invalid current status: %', v_current_status
        using errcode = '42501';
  end case;

  update public.payroll_runs
  set status = p_new_status,
      updated_at = v_now,
      locked_at = case when p_new_status = 'locked' then v_now else locked_at end,
      disbursed_at = case when p_new_status = 'disbursed' then v_now else disbursed_at end
  where id = p_run_id;

  return p_new_status;
end;
$$;

-- migrate:down
-- ---------------------------------------------------------------------------

-- Revert transition_payroll_status to original (no IBAN check)
create or replace function public.transition_payroll_status(
  p_run_id uuid,
  p_new_status text
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_current_status text;
  v_now timestamptz := now();
begin
  select status into v_current_status
  from public.payroll_runs
  where id = p_run_id;

  if v_current_status is null then
    raise exception 'Payroll run not found: %', p_run_id
      using errcode = 'P0001';
  end if;

  case
    when v_current_status = 'in_review' then
      if p_new_status not in ('locked') then
        raise exception 'Invalid transition from in_review to %', p_new_status
          using errcode = '42501';
      end if;

    when v_current_status = 'locked' then
      if p_new_status not in ('disbursed') then
        raise exception 'Invalid transition from locked to %', p_new_status
          using errcode = '42501';
      end if;

    when v_current_status = 'disbursed' then
      raise exception 'Cannot transition from disbursed status'
        using errcode = '42501';

    else
      raise exception 'Invalid current status: %', v_current_status
        using errcode = '42501';
  end case;

  update public.payroll_runs
  set status = p_new_status,
      updated_at = v_now,
      locked_at = case when p_new_status = 'locked' then v_now else locked_at end,
      disbursed_at = case when p_new_status = 'disbursed' then v_now else disbursed_at end
  where id = p_run_id;

  return p_new_status;
end;
$$;

drop function if exists public.validate_payroll_run_ibans(uuid);
drop function if exists public.iban_check_digit(text);
