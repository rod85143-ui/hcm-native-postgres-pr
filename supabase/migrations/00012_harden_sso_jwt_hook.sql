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
  v_employee      record;
  v_role          public.app_role;
  v_employee_id   text;
  v_department_id text;
begin
  claims := event -> 'claims';

  if claims -> 'app_metadata' ->> 'provider' is distinct from 'azure' then
    return event;
  end if;

  v_user_email := claims ->> 'email';

  select e.id, e.department_id
    into v_employee
    from public.employees e
   where pg_catalog.lower(e.work_email) = pg_catalog.lower(v_user_email)
   limit 1;

  select ur.role
    into v_role
    from public.user_roles ur
   where ur.user_id = (event ->> 'user_id')::uuid
   limit 1;

  if v_role is null then
    v_role := 'employee';
  end if;

  v_employee_id   := coalesce(v_employee.id::text, '');
  v_department_id := coalesce(v_employee.department_id::text, '');

  claims := pg_catalog.jsonb_set(claims, '{user_role}', pg_catalog.to_jsonb(v_role::text));
  claims := pg_catalog.jsonb_set(claims, '{employee_id}', pg_catalog.to_jsonb(v_employee_id));
  claims := pg_catalog.jsonb_set(claims, '{department_id}', pg_catalog.to_jsonb(v_department_id));

  return pg_catalog.jsonb_set(event, '{claims}', claims);
end;
$$;

grant usage on schema public to supabase_auth_admin;
grant execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin;
revoke execute on function public.custom_access_token_hook(jsonb) from authenticated, anon, public;
