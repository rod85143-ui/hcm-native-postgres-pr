-- Add missing RLS policies for leave_accrual_ledger
DROP POLICY IF EXISTS "leave_accrual_ledger_select_hr" ON public.leave_accrual_ledger;
CREATE POLICY "leave_accrual_ledger_select_hr"
  ON public.leave_accrual_ledger FOR SELECT
  TO authenticated
  USING (public.is_hr_admin() OR public.is_finance_admin());

DROP POLICY IF EXISTS "leave_accrual_ledger_write_hr" ON public.leave_accrual_ledger;
CREATE POLICY "leave_accrual_ledger_write_hr"
  ON public.leave_accrual_ledger FOR ALL
  TO authenticated
  USING (public.is_hr_admin())
  WITH CHECK (public.is_hr_admin());