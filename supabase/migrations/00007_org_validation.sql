-- =============================================================================
-- HCM-T8: validate_org_integrity() — recursive CTE validation of the
-- reporting hierarchy. Returns one row per finding:
--   circular_loop        a manager chain that revisits itself
--   orphan_manager       manager_id not found in employees (FK prevents this,
--                        but legacy loads bypass FKs; kept as a safety net)
--   inactive_manager     an inactive employee still referenced as a manager
--   multiple_roots       more than one employee with no manager (expected: 1)
--
-- Acceptance: 0 circular loops, 0 orphan nodes on migrated data.
-- =============================================================================

create or replace function public.validate_org_integrity()
returns table (
  check_name text,
  severity   text,
  detail     jsonb
)
language sql stable
as $$
  -- 1) Circular reporting loops: every reachable chain that closes on itself.
  with recursive chain as (
    select id, manager_id, array[id] as path, false as is_cycle
    from public.employees
    union all
    select e.id, e.manager_id,
           c.path || e.id,
           e.id = any (c.path)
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
    'circular_loop' as check_name,
    'error' as severity,
    jsonb_build_object(
      'employee_id', id,
      'manager_id', manager_id,
      'path', path::text[]
    ) as detail
  from cycles

  union all

  -- 2) Orphan manager references (manager_id points at a non-existent or
  --    self-referencing employee).
  select
    'orphan_manager' as check_name,
    'error' as severity,
    jsonb_build_object(
      'employee_id', e.id,
      'employee_code', e.employee_code,
      'missing_manager_id', e.manager_id
    )
  from public.employees e
  where e.manager_id is not null
    and (e.manager_id = e.id
         or not exists (select 1 from public.employees m where m.id = e.manager_id))

  union all

  -- 3) Terminated managers assigned to active staff. Employees on leave remain
  --    valid managers and must not be reported as inactive.
  select
    'inactive_manager' as check_name,
    'warning' as severity,
    jsonb_build_object(
      'active_employee_id', e.id,
      'active_employee_code', e.employee_code,
      'inactive_manager_id', m.id,
      'inactive_manager_status', m.employment_status
    )
  from public.employees e
  join public.employees m on m.id = e.manager_id
  where e.employment_status in ('active', 'probation')
    and m.employment_status = 'terminated'

  union all

  -- 4) Root nodes (expected exactly one: the executive).
  select
    'multiple_roots' as check_name,
    'warning' as severity,
    jsonb_build_object(
      'root_count', (select count(*) from public.employees where manager_id is null),
      'roots', (
        select coalesce(jsonb_agg(jsonb_build_object('employee_code', employee_code)), '[]'::jsonb)
        from public.employees where manager_id is null
      )
    )
  from (select 1) s
  where (select count(*) from public.employees where manager_id is null) > 1;
$$;

comment on function public.validate_org_integrity is
  'Recursive-CTE org hierarchy validation: circular loops, orphan manager_id links, inactive managers, multiple roots (HCM-T8).';
