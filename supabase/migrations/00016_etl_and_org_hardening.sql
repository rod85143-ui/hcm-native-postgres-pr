-- ETL/data-integrity hardening. Safe to apply after 00015.

-- A genuine no-op must neither advance updated_at nor produce a row audit.
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  if (to_jsonb(new) - 'updated_at')
       is distinct from (to_jsonb(old) - 'updated_at') then
    new.updated_at = now();
  else
    new.updated_at = old.updated_at;
  end if;
  return new;
end;
$$;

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

  if tg_op = 'UPDATE'
     and (v_new - 'updated_at') is not distinct from (v_old - 'updated_at') then
    return null;
  end if;

  if v_new is not null then
    v_id := coalesce(v_new ->> 'id', v_new ->> 'employee_id');
  else
    v_id := coalesce(v_old ->> 'id', v_old ->> 'employee_id');
  end if;

  insert into public.audit_logs
    (table_name, record_id, action, old_data, new_data, changed_by)
  values
    (tg_table_name, coalesce(v_id, '<no-pk>'), tg_op, v_old, v_new, auth.uid());
  return null;
end;
$$;

-- Refuse hard-deleting a manager while reports remain. Retain the employee as
-- a terminated record instead of silently turning their reports into roots.
alter table public.employees
  drop constraint if exists employees_manager_id_fkey;
alter table public.employees
  add constraint employees_manager_id_fkey
  foreign key (manager_id) references public.employees (id) on delete restrict;

create or replace function public.prevent_employee_manager_cycle()
returns trigger
language plpgsql
as $$
declare
  v_cycle boolean;
begin
  if new.manager_id is null then
    return new;
  end if;
  if new.manager_id = new.id then
    raise exception 'An employee cannot manage themselves'
      using errcode = '23514';
  end if;

  with recursive manager_chain(id, manager_id, path) as (
    select e.id, e.manager_id, array[e.id]
    from public.employees e
    where e.id = new.manager_id
    union all
    select e.id, e.manager_id, c.path || e.id
    from public.employees e
    join manager_chain c on e.id = c.manager_id
    where not e.id = any(c.path)
  )
  select exists (
    select 1 from manager_chain where id = new.id
  ) into v_cycle;

  if v_cycle then
    raise exception 'Manager assignment would create a reporting cycle'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_employees_prevent_manager_cycle on public.employees;
create trigger trg_employees_prevent_manager_cycle
  before insert or update of manager_id on public.employees
  for each row execute function public.prevent_employee_manager_cycle();

-- Keep this function consistent with the fresh-install definition in 00007.
create or replace function public.validate_org_integrity()
returns table (
  check_name text,
  severity   text,
  detail     jsonb
)
language sql stable
as $$
  with recursive chain as (
    select id, manager_id, array[id] as path, false as is_cycle
    from public.employees
    union all
    select e.id, e.manager_id, c.path || e.id, e.id = any(c.path)
    from public.employees e
    join chain c on e.id = c.manager_id
    where not c.is_cycle and e.manager_id is not null
  ),
  cycles as (
    select distinct on (least(id, manager_id), greatest(id, manager_id))
           id, manager_id, path
    from chain
    where is_cycle
  )
  select
    'circular_loop'::text,
    'error'::text,
    jsonb_build_object('employee_id', id, 'manager_id', manager_id,
                       'path', path::text[])
  from cycles
  union all
  select
    'orphan_manager'::text,
    'error'::text,
    jsonb_build_object('employee_id', e.id, 'employee_code', e.employee_code,
                       'missing_manager_id', e.manager_id)
  from public.employees e
  where e.manager_id is not null
    and (e.manager_id = e.id or not exists (
      select 1 from public.employees m where m.id = e.manager_id
    ))
  union all
  select
    'inactive_manager'::text,
    'warning'::text,
    jsonb_build_object('active_employee_id', e.id,
                       'active_employee_code', e.employee_code,
                       'inactive_manager_id', m.id,
                       'inactive_manager_status', m.employment_status)
  from public.employees e
  join public.employees m on m.id = e.manager_id
  where e.employment_status in ('active', 'probation')
    and m.employment_status = 'terminated'
  union all
  select
    'multiple_roots'::text,
    'warning'::text,
    jsonb_build_object(
      'root_count', (select count(*) from public.employees where manager_id is null),
      'roots', (select coalesce(jsonb_agg(jsonb_build_object(
                        'employee_code', employee_code)), '[]'::jsonb)
                from public.employees where manager_id is null)
    )
  from (select 1) s
  where (select count(*) from public.employees where manager_id is null) > 1;
$$;

comment on function public.prevent_employee_manager_cycle is
  'Reject self-management and transitive cycles in the employee reporting hierarchy.';
comment on constraint employees_manager_id_fkey on public.employees is
  'Manager deletion is restricted while reports reference the employee; terminate managers instead.';
