-- Add app schema and helper functions to hcm_platform
CREATE SCHEMA IF NOT EXISTS app;

CREATE OR REPLACE FUNCTION app.current_employee_id() RETURNS uuid
LANGUAGE sql STABLE
AS $$
  SELECT nullif(current_setting('app.employee_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION app.current_user_role() RETURNS text
LANGUAGE sql STABLE
AS $$
  SELECT current_setting('app.user_role', true);
$$;

CREATE OR REPLACE FUNCTION app.current_employee_role() RETURNS public.app_role
LANGUAGE sql STABLE
AS $$
  SELECT coalesce(
    nullif(app.current_user_role(), '')::public.app_role,
    (
      SELECT ur.role
      FROM public.user_roles ur
      WHERE ur.employee_id = app.current_employee_id()
    ),
    'employee'::public.app_role
  );
$$;

COMMENT ON FUNCTION app.current_employee_id() IS 'Returns the current employee_id from session setting app.employee_id (replaces auth.uid()).';
COMMENT ON FUNCTION app.current_user_role() IS 'Returns the current user_role from session setting app.user_role (replaces auth.jwt() claims).';
COMMENT ON FUNCTION app.current_employee_role() IS 'Returns the current employee role from session or user_roles mapping.';

GRANT USAGE ON SCHEMA app TO hcm_app, hcm_worker, hcm_readonly;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO hcm_app, hcm_worker, hcm_readonly;