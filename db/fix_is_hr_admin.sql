-- Fix: add security definer to is_hr_admin and is_finance_admin
CREATE OR REPLACE FUNCTION public.is_hr_admin() returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select app.current_employee_role() in ('hr_admin', 'super_admin');
$$;

CREATE OR REPLACE FUNCTION public.is_finance_admin() returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select app.current_employee_role() = 'finance_admin';
$$;

CREATE OR REPLACE FUNCTION public.is_org_full_access() returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select app.current_employee_role() = 'super_admin';
$$;

REVOKE EXECUTE ON FUNCTION public.is_hr_admin() FROM public;
REVOKE EXECUTE ON FUNCTION public.is_finance_admin() FROM public;
REVOKE EXECUTE ON FUNCTION public.is_org_full_access() FROM public;
GRANT EXECUTE ON FUNCTION public.is_hr_admin() TO authenticated, hcm_app, hcm_worker, hcm_readonly;
GRANT EXECUTE ON FUNCTION public.is_finance_admin() TO authenticated, hcm_app, hcm_worker, hcm_readonly;
GRANT EXECUTE ON FUNCTION public.is_org_full_access() TO authenticated, hcm_app, hcm_worker, hcm_readonly;