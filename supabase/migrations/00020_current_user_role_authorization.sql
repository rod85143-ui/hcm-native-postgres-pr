-- Use the current role and employee mapping for authorization decisions.
-- JWT claims can remain valid until token expiry after a role change or
-- employee termination, so they must not be the source of truth for RLS.

create or replace function public.jwt_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (
      select case
        when ur.employee_id is null then ur.role
        when e.employment_status <> 'terminated' then ur.role
        else 'employee'::public.app_role
      end
      from public.user_roles ur
      left join public.employees e on e.id = ur.employee_id
      where ur.user_id = auth.uid()
    ),
    'employee'::public.app_role
  );
$$;

create or replace function public.jwt_employee_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select e.id
  from public.user_roles ur
  join public.employees e on e.id = ur.employee_id
  where ur.user_id = auth.uid()
    and e.employment_status <> 'terminated';
$$;

revoke execute on function public.jwt_role() from public, anon;
revoke execute on function public.jwt_employee_id() from public, anon;
grant execute on function public.jwt_role() to authenticated, service_role;
grant execute on function public.jwt_employee_id() to authenticated, service_role;

create or replace view public.directory_profiles
with (security_invoker = false, security_barrier = true) as
select
  e.id,
  e.employee_code,
  e.first_name || ' ' || e.last_name as full_name,
  e.title,
  d.name                          as department,
  e.department_id,
  l.city || ' (' || l.code || ')' as location,
  m.first_name || ' ' || m.last_name as manager_name,
  e.manager_id,
  e.work_email,
  e.avatar_url,
  e.employment_status
from public.employees e
left join public.departments d on d.id = e.department_id
left join public.locations   l on l.id = e.location_id
left join public.employees   m on m.id = e.manager_id
where e.employment_status <> 'terminated'
  and auth.uid() is not null
  and exists (
    select 1
    from public.user_roles ur
    left join public.employees viewer on viewer.id = ur.employee_id
    where ur.user_id = auth.uid()
      and (
        (ur.employee_id is not null and viewer.employment_status <> 'terminated')
        or (
          ur.employee_id is null
          and ur.role in ('hr_admin', 'super_admin', 'finance_admin')
        )
      )
  );

comment on view public.directory_profiles is
  'Read-only directory for authorized active employees and privileged admins; excludes terminated users.';

revoke all privileges on public.directory_profiles from anon;
grant select on public.directory_profiles to authenticated;

drop policy if exists "storage_employee_docs_select_owner_or_hr" on storage.objects;
create policy "storage_employee_docs_select_owner_or_hr"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'employee-documents'
    and (
      public.is_hr_admin()
      or (storage.foldername(name))[1] = public.jwt_employee_id()::text
    )
  );

drop policy if exists "storage_employee_docs_insert_owner_or_hr" on storage.objects;
create policy "storage_employee_docs_insert_owner_or_hr"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'employee-documents'
    and (
      public.is_hr_admin()
      or (storage.foldername(name))[1] = public.jwt_employee_id()::text
    )
  );
