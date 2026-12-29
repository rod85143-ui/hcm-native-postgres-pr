update public.employee_documents
set storage_path = pg_catalog.regexp_replace(storage_path, '^employee-documents/', '')
where storage_path like 'employee-documents/%';

alter table public.employee_documents
  add column if not exists updated_at timestamptz not null default now();

alter table public.holidays
  add column if not exists updated_at timestamptz not null default now();

alter table public.attendance_raw_punches
  add column if not exists updated_at timestamptz not null default now();

drop trigger if exists trg_employee_documents_set_updated_at on public.employee_documents;
create trigger trg_employee_documents_set_updated_at
  before update on public.employee_documents
  for each row execute function public.set_updated_at();

drop trigger if exists trg_holidays_set_updated_at on public.holidays;
create trigger trg_holidays_set_updated_at
  before update on public.holidays
  for each row execute function public.set_updated_at();

drop trigger if exists trg_attendance_raw_punches_set_updated_at on public.attendance_raw_punches;
create trigger trg_attendance_raw_punches_set_updated_at
  before update on public.attendance_raw_punches
  for each row execute function public.set_updated_at();
