-- =============================================================================
-- HCM-T11 follow-up: Allow employees to read their own leave balances.
--
-- The existing leave_balances_select_scoped policy (migration 00003) only
-- permits reading balances via reporting line or finance admin. There is no
-- self-select policy, so a regular employee cannot see their own balance
-- records, which makes the Submit Request dropdown appear empty.
--
-- This migration adds a self-read policy: an authenticated employee may read
-- leave_balances rows where employee_id = jwt_employee_id().
-- =============================================================================

drop policy if exists "leave_balances_select_self" on public.leave_balances;
create policy "leave_balances_select_self"
  on public.leave_balances for select
  to authenticated
  using (employee_id = public.jwt_employee_id());

comment on policy "leave_balances_select_self" on public.leave_balances is
  'Employees may read their own leave balance records.';