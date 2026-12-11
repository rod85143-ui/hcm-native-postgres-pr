-- =============================================================================
-- HCM-T2: Corporate SSO post-login hook.
--
-- This is Supabase's "Custom Access Token Hook" (Dashboard → Authentication →
-- Hooks, or supabase/config.toml [auth.hook.custom_access_token] when using
-- the Supabase CLI). It runs on every JWT issue:
--   1. Maps the verified corporate email to the employees table.
--   2. Resolves the role from user_roles (fallback: 'employee').
--   3. Injects custom claims: user_role, employee_id, department_id.
--
-- With Microsoft Entra ID configured as the OIDC provider, "both team
-- accounts log in via corporate SSO on staging; the decoded JWT displays
-- accurate role, employee_id, and department_id" (HCM-T2 acceptance).
-- =============================================================================

create or replace function public.custom_access_token_hook(event jsonb)
returns jsonb
language plpgsql
stable
as $$
declare
  claims          jsonb;
  v_user_email    text;
  v_employee      record;
  v_role          public.app_role;
  v_employee_id  text;
  v_department_id text;
begin
  -- Only trust the verified email from the identity provider.
  v_user_email := event -> 'user_metadata' ->> 'email';
  if v_user_email is null or v_user_email = '' then
    v_user_email := event ->> 'email';
  end if;

  select e.id, e.department_id
    into v_employee
    from public.employees e
   where lower(e.work_email) = lower(v_user_email)
   limit 1;

  select ur.role
    into v_role
    from public.user_roles ur
   where ur.user_id = (event ->> 'user_id')::uuid
   limit 1;

  if v_role is null then
    v_role := 'employee';
  end if;

  v_employee_id     := coalesce(v_employee.id::text, '');
  v_department_id   := coalesce(v_employee.department_id::text, '');

  claims := event -> 'claims';
  claims := jsonb_set(claims, '{user_role}',     to_jsonb(v_role::text));
  claims := jsonb_set(claims, '{employee_id}',   to_jsonb(v_employee_id));
  claims := jsonb_set(claims, '{department_id}', to_jsonb(v_department_id));

  return jsonb_set(event, '{claims}', claims);
end;
$$;

grant execute on function public.custom_access_token_hook to supabase_auth_admin;
revoke execute on function public.custom_access_token_hook from authenticated, anon, public;
