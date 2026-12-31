ALTER TABLE public.expense_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_approvals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "expense_categories_select_all" ON public.expense_categories;
CREATE POLICY "expense_categories_select_all" ON public.expense_categories FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "expense_categories_write_hr_finance" ON public.expense_categories;
CREATE POLICY "expense_categories_write_hr_finance" ON public.expense_categories FOR ALL TO authenticated USING (public.is_hr_admin() OR public.is_finance_admin()) WITH CHECK (public.is_hr_admin() OR public.is_finance_admin());

DROP POLICY IF EXISTS "expense_claims_select_hr_finance" ON public.expense_claims;
CREATE POLICY "expense_claims_select_hr_finance" ON public.expense_claims FOR SELECT TO authenticated USING (public.is_hr_admin() OR public.is_finance_admin());

DROP POLICY IF EXISTS "expense_claims_select_own" ON public.expense_claims;
CREATE POLICY "expense_claims_select_own" ON public.expense_claims FOR SELECT TO authenticated USING (employee_id = app.current_employee_id());

DROP POLICY IF EXISTS "expense_claims_select_manager_reports" ON public.expense_claims;
CREATE POLICY "expense_claims_select_manager_reports" ON public.expense_claims FOR SELECT TO authenticated USING (public.is_manager() AND employee_id IN (SELECT e.id FROM public.employees e WHERE e.manager_id = app.current_employee_id()));

DROP POLICY IF EXISTS "expense_claims_insert_own" ON public.expense_claims;
CREATE POLICY "expense_claims_insert_own" ON public.expense_claims FOR INSERT TO authenticated WITH CHECK (employee_id = app.current_employee_id());

DROP POLICY IF EXISTS "expense_claims_update_own_pending" ON public.expense_claims;
CREATE POLICY "expense_claims_update_own_pending" ON public.expense_claims FOR UPDATE TO authenticated USING (employee_id = app.current_employee_id() AND status = 'submitted') WITH CHECK (employee_id = app.current_employee_id() AND status IN ('submitted', 'rejected'));

DROP POLICY IF EXISTS "expense_claims_delete_own_pending" ON public.expense_claims;
CREATE POLICY "expense_claims_delete_own_pending" ON public.expense_claims FOR DELETE TO authenticated USING (employee_id = app.current_employee_id() AND status = 'submitted');

DROP POLICY IF EXISTS "expense_approvals_select_hr_finance" ON public.expense_approvals;
CREATE POLICY "expense_approvals_select_hr_finance" ON public.expense_approvals FOR SELECT TO authenticated USING (public.is_hr_admin() OR public.is_finance_admin());

DROP POLICY IF EXISTS "expense_approvals_select_own" ON public.expense_approvals;
CREATE POLICY "expense_approvals_select_own" ON public.expense_approvals FOR SELECT TO authenticated USING (approver_id = app.current_employee_id());

DROP POLICY IF EXISTS "expense_approvals_select_manager_reports" ON public.expense_approvals;
CREATE POLICY "expense_approvals_select_manager_reports" ON public.expense_approvals FOR SELECT TO authenticated USING (public.is_manager() AND EXISTS (SELECT 1 FROM public.expense_claims ec WHERE ec.id = expense_approvals.claim_id AND ec.employee_id IN (SELECT e.id FROM public.employees e WHERE e.manager_id = app.current_employee_id())));

DROP POLICY IF EXISTS "expense_approvals_insert_approver" ON public.expense_approvals;
CREATE POLICY "expense_approvals_insert_approver" ON public.expense_approvals FOR INSERT TO authenticated WITH CHECK (approver_id = app.current_employee_id());