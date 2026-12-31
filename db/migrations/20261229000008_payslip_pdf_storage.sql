-- =============================================================================
-- HCM Platform — T28 Payslip PDF Storage & Generation Trigger
--
-- 1. Add pdf_storage_key column to payslips table to store object storage key
-- 2. Create trigger on payroll_runs: when status transitions from in_review
--    to locked, enqueue a generate_payslips job in job_queue
-- 3. Allow hcm_worker role to update pdf_storage_key on payslips even when
--    parent run is locked (metadata-only bypass of immutability trigger)
-- =============================================================================

-- migrate:up
-- ---------------------------------------------------------------------------

-- 1. Add pdf_storage_key column to payslips
alter table public.payslips
  add column if not exists pdf_storage_key text;

comment on column public.payslips.pdf_storage_key is
  'Object storage key for the generated payslip PDF (e.g. payroll-payslips/2026/12/<employee_id>.pdf).';

-- 2. Index for payslip PDF storage key lookups
create index if not exists idx_payslips_pdf_storage_key
  on public.payslips (pdf_storage_key)
  where pdf_storage_key is not null;

-- 3. Function to enqueue payslip generation job when payroll run is locked
create or replace function public.enqueue_payslip_generation_job()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_run_id uuid;
  v_run_status text;
begin
  -- Only fire on UPDATE where status changed TO 'locked' FROM 'in_review'
  if tg_op = 'UPDATE' then
    v_run_id := new.id;
    v_run_status := new.status;

    if v_run_status = 'locked' and old.status <> 'locked' then
      insert into public.job_queue (job_type, payload, max_attempts, run_at)
      values (
        'generate_payslips',
        jsonb_build_object('run_id', v_run_id::text),
        5,
        now()
      );
    end if;
  end if;

  return new;
end;
$$;

-- 4. Create trigger on payroll_runs for automatic job enqueueing
create trigger trg_enqueue_payslip_generation
  after update of status on public.payroll_runs
  for each row
  execute function public.enqueue_payslip_generation_job();

-- 5. Grant hcm_worker permission to update pdf_storage_key on payslips
--    This allows the worker to update only the storage key metadata
--    even when the parent payroll run is locked.
grant update (pdf_storage_key) on public.payslips to hcm_worker;

-- 6. Add RLS policy allowing hcm_worker to update pdf_storage_key
drop policy if exists "payslips_update_storage_key_worker" on public.payslips;
create policy "payslips_update_storage_key_worker"
  on public.payslips for update
  to hcm_worker
  using (true)
  with check (
    -- Only allow updating pdf_storage_key column, nothing else
    (new.gross_pay is not distinct from old.gross_pay)
    and (new.total_deductions is not distinct from old.total_deductions)
    and (new.net_pay is not distinct from old.net_pay)
    and (new.line_items is not distinct from old.line_items)
    and (new.status is not distinct from old.status)
    and (new.employee_id is not distinct from old.employee_id)
    and (new.payroll_run_id is not distinct from old.payroll_run_id)
  );

-- migrate:down
-- ---------------------------------------------------------------------------

drop trigger if exists trg_enqueue_payslip_generation on public.payroll_runs;
drop function if exists public.enqueue_payslip_generation_job();

drop policy if exists "payslips_update_storage_key_worker" on public.payslips;

alter table public.payslips
  drop column if exists pdf_storage_key;

drop index if exists public.idx_payslips_pdf_storage_key;
