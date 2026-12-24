-- =============================================================================
-- HCM-T15: Add user_roles for pilot employees (EMP-0011 through EMP-0020).
--
-- PREREQUISITE: Create auth users via Supabase Auth dashboard first:
--   1. Go to Authentication > Users in Supabase dashboard
--   2. Invite/create users with these emails:
--      EMP-0011: sana.malik.pilot@premiumbposolutions.com  (HR Admin)
--      EMP-0012: fatima.khan.pilot@premiumbposolutions.com  (HR Admin)
--      EMP-0013: bilal.ahmed.pilot@premiumbposolutions.com  (Manager)
--      EMP-0014: ayesha.siddiqui.pilot@premiumbposolutions.com (Manager)
--      EMP-0015: usman.tariq.pilot@premiumbposolutions.com   (Manager)
--      EMP-0016: ali.raza@premiumbposolutions.com            (Staff)
--      EMP-0017: zara.khan@premiumbposolutions.com           (Staff)
--      EMP-0018: hina.malik@premiumbposolutions.com          (Staff)
--      EMP-0019: omar.farooq@premiumbposolutions.com         (Staff)
--      EMP-0020: nadia.hussain@premiumbposolutions.com       (Staff)
--   3. Copy each user's UUID from auth.users
--   4. Replace the nil UUID placeholders below with the real auth.users UUIDs
--   5. Re-apply this migration
--
-- Role assignments per HCM-T15 spec:
--   EMP-0011, EMP-0012 -> hr_admin
--   EMP-0013, EMP-0014, EMP-0015 -> manager
--   EMP-0016 - EMP-0020 -> employee
-- =============================================================================

-- Helper: safely insert user_roles, skipping if auth user doesn't exist yet
-- Nil UUID (00000000-0000-0000-0000-000000000000) is a valid UUID format
-- but won't match any real auth user, so FK violation is caught gracefully.
do $$
begin
  insert into public.user_roles (user_id, employee_id, role) values
    ('00000000-0000-0000-0000-000000000000', '0da3cb79-cbf7-5147-b7a9-9f4c54bad6fa', 'hr_admin');
exception when foreign_key_violation then
  raise notice 'Skipping EMP-0011: auth user not found. Create auth user first.';
end $$;

do $$
begin
  insert into public.user_roles (user_id, employee_id, role) values
    ('00000000-0000-0000-0000-000000000000', 'f7d0b485-6722-5bb4-9811-bfce745f86b8', 'hr_admin');
exception when foreign_key_violation then
  raise notice 'Skipping EMP-0012: auth user not found. Create auth user first.';
end $$;

do $$
begin
  insert into public.user_roles (user_id, employee_id, role) values
    ('00000000-0000-0000-0000-000000000000', '14ff4aa1-b587-5b84-8eb0-7ec07e84aec1', 'manager');
exception when foreign_key_violation then
  raise notice 'Skipping EMP-0013: auth user not found. Create auth user first.';
end $$;

do $$
begin
  insert into public.user_roles (user_id, employee_id, role) values
    ('00000000-0000-0000-0000-000000000000', 'eabc6fb0-688d-508d-bf8d-c0061d33b9ad', 'manager');
exception when foreign_key_violation then
  raise notice 'Skipping EMP-0014: auth user not found. Create auth user first.';
end $$;

do $$
begin
  insert into public.user_roles (user_id, employee_id, role) values
    ('00000000-0000-0000-0000-000000000000', 'e8ade9d9-b249-5e32-aaf4-ec28b862a9e8', 'manager');
exception when foreign_key_violation then
  raise notice 'Skipping EMP-0015: auth user not found. Create auth user first.';
end $$;

do $$
begin
  insert into public.user_roles (user_id, employee_id, role) values
    ('00000000-0000-0000-0000-000000000000', 'ca4eba31-e15c-55d2-b753-679fa973b14b', 'employee');
exception when foreign_key_violation then
  raise notice 'Skipping EMP-0016: auth user not found. Create auth user first.';
end $$;

do $$
begin
  insert into public.user_roles (user_id, employee_id, role) values
    ('00000000-0000-0000-0000-000000000000', 'a6dc0722-55ee-5c14-9d24-9fd16f431beb', 'employee');
exception when foreign_key_violation then
  raise notice 'Skipping EMP-0017: auth user not found. Create auth user first.';
end $$;

do $$
begin
  insert into public.user_roles (user_id, employee_id, role) values
    ('00000000-0000-0000-0000-000000000000', '896460a6-c060-5f9a-a1a5-421111b9125e', 'employee');
exception when foreign_key_violation then
  raise notice 'Skipping EMP-0018: auth user not found. Create auth user first.';
end $$;

do $$
begin
  insert into public.user_roles (user_id, employee_id, role) values
    ('00000000-0000-0000-0000-000000000000', '67bb30ee-de1c-538d-9144-01bc93bdca57', 'employee');
exception when foreign_key_violation then
  raise notice 'Skipping EMP-0019: auth user not found. Create auth user first.';
end $$;

do $$
begin
  insert into public.user_roles (user_id, employee_id, role) values
    ('00000000-0000-0000-0000-000000000000', '92595500-39ae-51bf-9266-a21ad35d960a', 'employee');
exception when foreign_key_violation then
  raise notice 'Skipping EMP-0020: auth user not found. Create auth user first.';
end $$;
