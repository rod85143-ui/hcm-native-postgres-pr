-- Test RLS behavior
CREATE TABLE public.test_rls (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'pending' check (status in ('pending', 'processing')),
  attempts integer not null default 0
);

ALTER TABLE public.test_rls ENABLE ROW LEVEL SECURITY;

CREATE POLICY test_rls_all ON public.test_rls
  FOR ALL TO hcm_worker
  USING (true)
  WITH CHECK (true);

GRANT ALL ON public.test_rls TO hcm_worker;

INSERT INTO public.test_rls (status) VALUES ('pending'), ('pending');

-- Test as hcm_worker
SET ROLE hcm_worker;
SET app.employee_id = '00000000-0000-0000-0000-000000000000';
SET app.user_role = 'hr_admin';

-- Update status to same value (should work)
UPDATE public.test_rls SET status = 'pending' WHERE status = 'pending';

-- Update status to different value (might fail?)
UPDATE public.test_rls SET status = 'processing' WHERE status = 'pending';

-- Update other column (should work)
UPDATE public.test_rls SET attempts = attempts + 1 WHERE status = 'processing';

RESET ROLE;