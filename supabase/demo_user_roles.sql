-- =============================================================================
-- Demo SSO account → role mapping (run AFTER creating the two demo users in
-- Dashboard → Authentication → Users → Add user; see SETUP.md §2b).
--
-- The custom access token hook (00009_sso_jwt_hook.sql) resolves the role on
-- every login from user_roles; without a row the default is `employee`.
-- Run this once in Dashboard → SQL Editor (runs as postgres, bypasses RLS).
-- =============================================================================

-- Sana Malik — Head of People & Culture → HR admin (sees everything incl.
-- audit trail, can write leave balances / employees).
insert into public.user_roles (user_id, employee_id, role)
select u.id, e.id, 'hr_admin'::public.app_role
from auth.users u
join public.employees e on e.work_email = u.email
where u.email = 'sana.malik@premiumbposolutions.com'
on conflict (user_id) do update
  set role = excluded.role, employee_id = excluded.employee_id;

-- Noor Hassan Shah — Data & Analytics Engineer → standard employee scope.
insert into public.user_roles (user_id, employee_id, role)
select u.id, e.id, 'employee'::public.app_role
from auth.users u
join public.employees e on e.work_email = u.email
where u.email = 'noor.shah@premiumbposolutions.com'
on conflict (user_id) do update
  set role = excluded.role, employee_id = excluded.employee_id;

-- Verify:
--   select u.email, ur.role from auth.users u join public.user_roles ur on ur.user_id = u.id;
