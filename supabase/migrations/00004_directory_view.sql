-- =============================================================================
-- HCM-T4: Read-only directory_profiles view for all authenticated active
-- staff (name, title, department, manager, email, avatar). security_invoker
-- so employees-table RLS still applies.
-- =============================================================================

create or replace view public.directory_profiles
with (security_invoker = true, security_barrier = true) as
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
left join public.employees   m on m.id = e.manager_id;

comment on view public.directory_profiles is
  'Read-only directory for all authenticated active staff (HCM-T4).';
