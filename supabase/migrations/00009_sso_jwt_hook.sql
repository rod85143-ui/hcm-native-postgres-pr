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
-- Security: never reads user_metadata.email (client-mutable via
-- supabase.auth.updateUser and spoofable). The verified email comes from
-- event ->> 'email', which is sourced from auth.users by Supabase Auth.
-- =============================================================================

create or replace function public.custom_access_token_hook(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  claims          jsonb;
  v_user_email    text;
  v_user_id       uuid;
  v_employee      record;
  v_role          public.app_role;
  v_employee_id   text;
  v_department_id text;
begin
  -- Defensive wrapper: if anything inside fails, return the event unchanged
  -- so login is never blocked by a hook error.
  begin

    v_user_id := (event ->> 'user_id')::uuid;

    -- Verified email from Supabase Auth (auth.users), NOT user_metadata.
    -- event ->> 'email' is populated by Supabase from auth.users and cannot
    -- be spoofed via supabase.auth.updateUser.
    v_user_email := event ->> 'email';

    -- Non-Azure providers are not managed by this hook.
    if coalesce(event -> 'app_metadata' ->> 'provider', '') <> 'azure' then
      return event;
    end if;

    if v_user_email is null or v_user_email = '' then
      return event;
    end if;

    select e.id, e.department_id, e.employment_status
      into v_employee
      from public.employees e
     where pg_catalog.lower(e.work_email) = pg_catalog.lower(v_user_email)
     limit 1;

    if v_employee.id is null or v_employee.employment_status = 'terminated' then
      return event;
    end if;

    select ur.role
      into v_role
      from public.user_roles ur
     where ur.user_id = v_user_id
       and ur.employee_id = v_employee.id
     limit 1;

    if v_role is null then
      v_role := 'employee';
    end if;

    v_employee_id   := v_employee.id::text;
    v_department_id := coalesce(v_employee.department_id::text, '');

    claims := pg_catalog.coalesce(event -> 'claims', '{}'::jsonb);
    claims := pg_catalog.jsonb_set(claims, '{user_role}',     pg_catalog.to_jsonb(v_role::text));
    claims := pg_catalog.jsonb_set(claims, '{employee_id}',   pg_catalog.to_jsonb(v_employee_id));
    claims := pg_catalog.jsonb_set(claims, '{department_id}', pg_catalog.to_jsonb(v_department_id));

    return pg_catalog.jsonb_set(event, '{claims}', claims);

  exception when others then
    -- Never let a hook error break login. Return the event unchanged.
    return event;
  end;
end;
$$;

grant usage on schema public to supabase_auth_admin;
grant execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin;
revoke execute on function public.custom_access_token_hook(jsonb) from authenticated, anon, public;
