-- =============================================================================
-- Attendance regularisation workflow: attendance_adjustments.
--
-- Employees raise a regularisation request when a punch-derived record is
-- wrong (forgot badge, client visit, outage). The employee's manager or an
-- HR admin approves / rejects it; approving applies the requested values to
-- attendance_daily and both decisions land in the immutable audit trail.
-- =============================================================================

create type public.attendance_adjustment_status as enum ('pending', 'approved', 'rejected');

create table public.attendance_adjustments (
  id                       uuid primary key default gen_random_uuid(),
  employee_id              uuid not null references public.employees (id) on delete cascade,
  work_date                date not null,
  current_status           text,
  requested_status         text not null,
  requested_first_in       time,
  requested_last_out       time,
  requested_minutes_worked integer check (requested_minutes_worked is null or requested_minutes_worked >= 0),
  reason                   text not null,
  status                   public.attendance_adjustment_status not null default 'pending',
  decided_by               uuid references public.employees (id) on delete set null,
  decided_at               timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

create trigger trg_attendance_adjustments_set_updated_at
  before update on public.attendance_adjustments
  for each row execute function public.set_updated_at();

-- Every approval decision is audited (HCM-T9 pattern).
create trigger trg_audit_attendance_adjustments
  after insert or update or delete on public.attendance_adjustments
  for each row execute function public.log_row_changes();

-- At most one open request per employee per day.
create unique index attendance_adjustments_one_pending
  on public.attendance_adjustments (employee_id, work_date)
  where status = 'pending';

alter table public.attendance_adjustments enable row level security;

-- Read: self + reporting line + HR (same scope as attendance_daily).
drop policy if exists "attendance_adjustments_select_scoped" on public.attendance_adjustments;
create policy "attendance_adjustments_select_scoped"
  on public.attendance_adjustments for select
  to authenticated
  using (public.is_reporting_line(employee_id));

-- Employees request regularisation for themselves only.
drop policy if exists "attendance_adjustments_insert_self" on public.attendance_adjustments;
create policy "attendance_adjustments_insert_self"
  on public.attendance_adjustments for insert
  to authenticated
  with check (employee_id = public.jwt_employee_id());

-- Decisions: HR admin, or anyone in the reporting line EXCEPT the requester
-- (you cannot approve your own regularisation).
drop policy if exists "attendance_adjustments_update_decider" on public.attendance_adjustments;
create policy "attendance_adjustments_update_decider"
  on public.attendance_adjustments for update
  to authenticated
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

drop policy if exists "attendance_adjustments_delete_hr_admin" on public.attendance_adjustments;
create policy "attendance_adjustments_delete_hr_admin"
  on public.attendance_adjustments for delete
  to authenticated using (public.is_hr_admin());

comment on table public.attendance_adjustments is
  'Attendance regularisation requests (approve/reject workflow). Approving applies requested_status/times to attendance_daily; all changes audited.';
