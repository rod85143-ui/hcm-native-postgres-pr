CREATE OR REPLACE FUNCTION app.current_employee_role() returns public.app_role
language sql stable
security definer
set search_path = pg_catalog, public, app
as $$
  select coalesce(
    nullif(app.current_user_role(), '')::public.app_role,
    (
      select ur.role
      from public.user_roles ur
      where ur.employee_id = app.current_employee_id()
    ),
    'employee'::public.app_role
  );
$$;