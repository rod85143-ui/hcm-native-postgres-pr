-- =============================================================================
-- HCM Platform — T25 Payroll Admin SQL Contract
--
-- Typed SQL functions powering the Payroll Admin UI:
--   1. enqueue_payroll_draft(run_id) — Create/enqueue a draft payroll run
--   2. get_job_status(job_id) — Poll job status
--   3. get_mom_variance(current_run_id, prev_run_id) — Employee-by-employee
--      gross/net difference between two payroll runs
--   4. add_payroll_adjustment(...) — Add one-off bonus/deduction/allowance
--   5. transition_payroll_status(run_id, new_status) — Enforce valid transitions:
--      draft → in_review → locked
--
-- migrate:up
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- Add 'draft' status to payroll_runs (workflow: draft → in_review → locked)
-- ---------------------------------------------------------------------------
ALTER TABLE public.payroll_runs
  DROP CONSTRAINT IF EXISTS payroll_runs_status_check;

ALTER TABLE public.payroll_runs
  ADD CONSTRAINT payroll_runs_status_check
    CHECK (status IN ('draft', 'in_review', 'locked', 'disbursed'));

-- ---------------------------------------------------------------------------
-- 1. enqueue_payroll_draft(run_id)
-- Creates or updates a payroll run as draft status.
-- Returns the run_id.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enqueue_payroll_draft(
  p_run_id uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_existing boolean;
BEGIN
  -- Check if run already exists
  SELECT EXISTS (
    SELECT 1 FROM public.payroll_runs WHERE id = p_run_id
  ) INTO v_existing;

  IF v_existing THEN
    -- Update existing run to draft status (only if not locked/disbursed)
    UPDATE public.payroll_runs
    SET status = 'draft',
        updated_at = now()
    WHERE id = p_run_id
      AND status NOT IN ('locked', 'disbursed');

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Cannot reopen locked or disbursed payroll run'
        USING errcode = '42501';
    END IF;
  ELSE
    -- Create new draft run
    INSERT INTO public.payroll_runs (id, run_name, pay_period_from, pay_period_to, pay_date, status, created_by)
    VALUES (p_run_id, 'Draft Payroll ' || to_char(now(), 'YYYY-MM-DD'), 
            CURRENT_DATE, CURRENT_DATE + INTERVAL '1 month', CURRENT_DATE + INTERVAL '1 month' + INTERVAL '5 days',
            'draft', app.current_employee_id())
    RETURNING id INTO p_run_id;
  END IF;

  RETURN p_run_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. get_job_status(job_id)
-- Returns the current status of a payroll run (job).
-- Returns NULL if the run does not exist.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_job_status(
  p_run_id uuid
)
RETURNS TABLE (
  job_id uuid,
  status text,
  run_name text,
  pay_period_from date,
  pay_period_to date,
  pay_date date,
  total_gross numeric(12, 2),
  total_deductions numeric(12, 2),
  total_net numeric(12, 2),
  created_at timestamptz,
  updated_at timestamptz,
  locked_at timestamptz,
  disbursed_at timestamptz
)
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT
    pr.id AS job_id,
    pr.status,
    pr.run_name,
    pr.pay_period_from,
    pr.pay_period_to,
    pr.pay_date,
    pr.total_gross,
    pr.total_deductions,
    pr.total_net,
    pr.created_at,
    pr.updated_at,
    pr.locked_at,
    pr.disbursed_at
  FROM public.payroll_runs pr
  WHERE pr.id = p_run_id;
$$;

-- ---------------------------------------------------------------------------
-- 3. get_mom_variance(current_run_id, prev_run_id)
-- Computes employee-by-employee gross/net difference between two payroll runs.
-- Returns one row per employee present in either run.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_mom_variance(
  p_current_run_id uuid,
  p_prev_run_id uuid
)
RETURNS TABLE (
  employee_id uuid,
  employee_code text,
  first_name text,
  last_name text,
  current_gross numeric(12, 2),
  current_net numeric(12, 2),
  prev_gross numeric(12, 2),
  prev_net numeric(12, 2),
  gross_delta numeric(12, 2),
  net_delta numeric(12, 2),
  gross_delta_percent numeric(5, 2),
  net_delta_percent numeric(5, 2)
)
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT
    e.id AS employee_id,
    e.employee_code,
    e.first_name,
    e.last_name,
    COALESCE(c_p.gross_pay, 0) AS current_gross,
    COALESCE(c_p.net_pay, 0) AS current_net,
    COALESCE(c_prev.gross_pay, 0) AS prev_gross,
    COALESCE(c_prev.net_pay, 0) AS prev_net,
    COALESCE(c_p.gross_pay, 0) - COALESCE(c_prev.gross_pay, 0) AS gross_delta,
    COALESCE(c_p.net_pay, 0) - COALESCE(c_prev.net_pay, 0) AS net_delta,
    CASE 
      WHEN COALESCE(c_prev.gross_pay, 0) = 0 THEN NULL
      ELSE round(((COALESCE(c_p.gross_pay, 0) - COALESCE(c_prev.gross_pay, 0))::numeric / 
                  COALESCE(c_prev.gross_pay, 0)) * 100, 2)
    END AS gross_delta_percent,
    CASE 
      WHEN COALESCE(c_prev.net_pay, 0) = 0 THEN NULL
      ELSE round(((COALESCE(c_p.net_pay, 0) - COALESCE(c_prev.net_pay, 0))::numeric / 
                  COALESCE(c_prev.net_pay, 0)) * 100, 2)
    END AS net_delta_percent
  FROM public.employees e
  LEFT JOIN public.payslips c_p 
    ON c_p.employee_id = e.id 
   AND c_p.payroll_run_id = p_current_run_id
   AND c_p.status IN ('confirmed', 'paid')
  LEFT JOIN public.payslips c_prev
    ON c_prev.employee_id = e.id 
   AND c_prev.payroll_run_id = p_prev_run_id
   AND c_prev.status IN ('confirmed', 'paid')
  WHERE e.employment_status = 'active'
    AND (c_p.id IS NOT NULL OR c_prev.id IS NOT NULL)
  ORDER BY e.employee_code;
$$;

-- ---------------------------------------------------------------------------
-- 4. add_payroll_adjustment(...)
-- Adds a one-off bonus/deduction/allowance/recovery adjustment to a payroll run.
-- Returns the adjustment id.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.add_payroll_adjustment(
  p_payroll_run_id uuid,
  p_employee_id uuid,
  p_adjustment_type text,
  p_amount numeric(12, 2),
  p_reason text,
  p_effective_date date,
  p_created_by uuid
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_adjustment_id uuid;
  v_run_status text;
BEGIN
  -- Verify payroll run exists and is not locked/disbursed
  SELECT pr.status INTO v_run_status
  FROM public.payroll_runs pr
  WHERE pr.id = p_payroll_run_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payroll run not found'
      USING errcode = '42501';
  END IF;

  IF v_run_status IN ('locked', 'disbursed') THEN
    RAISE EXCEPTION 'Cannot add adjustment to locked or disbursed payroll run'
      USING errcode = '42501';
  END IF;

  -- Verify employee exists and is active
  IF NOT EXISTS (
    SELECT 1 FROM public.employees e 
    WHERE e.id = p_employee_id 
      AND e.employment_status = 'active'
  ) THEN
    RAISE EXCEPTION 'Employee not found or not active'
      USING errcode = '42501';
  END IF;

  -- Insert adjustment
  INSERT INTO public.payroll_adjustments (
    id, payroll_run_id, employee_id, adjustment_type, 
    amount, reason, effective_date, created_by,
    created_at, updated_at
  )
  VALUES (
    gen_random_uuid(),
    p_payroll_run_id,
    p_employee_id,
    p_adjustment_type,
    p_amount,
    p_reason,
    p_effective_date,
    p_created_by,
    now(),
    now()
  )
  RETURNING id INTO v_adjustment_id;

  RETURN v_adjustment_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. transition_payroll_status(run_id, new_status)
-- Enforces valid state transitions:
--   draft → in_review → locked
-- Returns the new status.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.transition_payroll_status(
  p_run_id uuid,
  p_new_status text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_current_status text;
BEGIN
  -- Get current status
  SELECT pr.status INTO v_current_status
  FROM public.payroll_runs pr
  WHERE pr.id = p_run_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payroll run not found'
      USING errcode = '42501';
  END IF;

  -- Validate transition
  IF v_current_status = 'draft' AND p_new_status = 'in_review' THEN
    -- Valid: draft → in_review
  ELSIF v_current_status = 'in_review' AND p_new_status = 'locked' THEN
    -- Valid: in_review → locked
  ELSIF v_current_status = p_new_status THEN
    -- No-op: same status
    RETURN v_current_status;
  ELSE
    RAISE EXCEPTION 'Invalid status transition: % → %', v_current_status, p_new_status
      USING errcode = '42501';
  END IF;

  -- Update status
  UPDATE public.payroll_runs
  SET status = p_new_status,
      updated_at = now(),
      locked_at = CASE WHEN p_new_status = 'locked' THEN now() ELSE locked_at END,
      disbursed_at = CASE WHEN p_new_status = 'disbursed' THEN now() ELSE disbursed_at END
  WHERE id = p_run_id;

  RETURN p_new_status;
END;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
GRANT EXECUTE ON FUNCTION public.enqueue_payroll_draft(uuid) TO hcm_app;
GRANT EXECUTE ON FUNCTION public.get_job_status(uuid) TO hcm_app;
GRANT EXECUTE ON FUNCTION public.get_mom_variance(uuid, uuid) TO hcm_app;
GRANT EXECUTE ON FUNCTION public.add_payroll_adjustment(uuid, uuid, text, numeric(12,2), text, date, uuid) TO hcm_app;
GRANT EXECUTE ON FUNCTION public.transition_payroll_status(uuid, text) TO hcm_app;

GRANT EXECUTE ON FUNCTION public.enqueue_payroll_draft(uuid) TO hcm_readonly;
GRANT EXECUTE ON FUNCTION public.get_job_status(uuid) TO hcm_readonly;
GRANT EXECUTE ON FUNCTION public.get_mom_variance(uuid, uuid) TO hcm_readonly;

-- migrate:down
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.transition_payroll_status(uuid, text);
DROP FUNCTION IF EXISTS public.add_payroll_adjustment(uuid, uuid, text, numeric(12,2), text, date, uuid);
DROP FUNCTION IF EXISTS public.get_mom_variance(uuid, uuid);
DROP FUNCTION IF EXISTS public.get_job_status(uuid);
DROP FUNCTION IF EXISTS public.enqueue_payroll_draft(uuid);

-- Revert status constraint (remove 'draft')
ALTER TABLE public.payroll_runs
  DROP CONSTRAINT IF EXISTS payroll_runs_status_check;

ALTER TABLE public.payroll_runs
  ADD CONSTRAINT payroll_runs_status_check
    CHECK (status IN ('in_review', 'locked', 'disbursed'));
