-- =============================================================================
-- HCM-T14: Attendance ingestion pipeline fixes.
--
-- 1. Add unique constraint on attendance_raw_punches(employee_id,
--    punch_timestamp, direction, source) so re-ingestion and concurrent
--    processing never create duplicate raw punches. This makes the
--    ON CONFLICT DO NOTHING in etl.load.attendance_loader and the 23505
--    handling in src/app/api/attendance/punches/route.ts actually work.
--
-- 2. Add source_punch_ids to attendance_daily so every daily record can be
--    traced back to its raw punch records.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Unique constraint on attendance_raw_punches
-- ---------------------------------------------------------------------------
alter table public.attendance_raw_punches
  add constraint attendance_raw_punches_unique
  unique (employee_id, punch_timestamp, direction, source);

-- ---------------------------------------------------------------------------
-- 2. source_punch_ids column on attendance_daily
-- ---------------------------------------------------------------------------
alter table public.attendance_daily
  add column if not exists source_punch_ids uuid[] not null default '{}';

comment on column public.attendance_daily.source_punch_ids is
  'IDs of the raw punch records that contributed to this daily record.
   Enables full traceability from daily attendance back to raw punches.';

create index if not exists idx_attendance_daily_source_punch_ids
  on public.attendance_daily using gin (source_punch_ids);
