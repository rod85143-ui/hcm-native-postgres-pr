drop policy leave_requests_update_manager_or_hr on public.leave_requests;

create policy leave_requests_update_decider on public.leave_requests
for update to authenticated
using (
  public.is_hr_admin()
  or (
    public.is_reporting_line(employee_id)
    and employee_id <> public.jwt_employee_id()
  )
)
with check (
  public.is_hr_admin()
  or (
    public.is_reporting_line(employee_id)
    and employee_id <> public.jwt_employee_id()
  )
);
