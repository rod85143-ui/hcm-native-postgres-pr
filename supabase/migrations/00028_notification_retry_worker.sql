-- =============================================================================
-- HCM-T13: Notification retry worker concurrency protection.
--
-- Adds next_retry_at (scheduling) and claimed_at (atomic claiming) columns
-- plus supporting indexes so that the retry processor can atomically claim
-- notification rows for processing, preventing multiple workers from sending
-- the same notification simultaneously.
--
-- Non-destructive: only adds columns and indexes; no existing data is
-- modified or removed.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. next_retry_at column on notification_log
-- ---------------------------------------------------------------------------
-- Stores the earliest timestamp at which a failed notification may be retried.
-- Computed as: last_attempt_at + backoff(retry_count).
-- NULL means the row is not currently schedulable for retry
-- (e.g. pending with no backoff yet, sent, or dead_letter).
alter table public.notification_log
  add column if not exists next_retry_at timestamptz;

comment on column public.notification_log.next_retry_at is
  'Earliest timestamp at which a failed notification may be retried.
   NULL for non-schedulable rows (pending, sent, dead_letter).';

-- ---------------------------------------------------------------------------
-- 2. claimed_at column for atomic worker claiming
-- ---------------------------------------------------------------------------
-- When a worker picks up a row for processing, it sets claimed_at = now().
-- The atomic claim UPDATE uses `WHERE claimed_at IS NULL` so only one worker
-- can claim a given row. A stale claim (older than 10 minutes) can be
-- reclaimed by another worker, providing crash recovery.
alter table public.notification_log
  add column if not exists claimed_at timestamptz;

comment on column public.notification_log.claimed_at is
  'Timestamp when a worker claimed this row for processing.
   NULL means unclaimed. Set by the retry processor when it starts
   processing a row; cleared to NULL when processing completes.
   Claims older than 10 minutes are considered stale and reclaimable.';

-- ---------------------------------------------------------------------------
-- 3. Indexes for atomic worker claiming
-- ---------------------------------------------------------------------------
-- Composite index so the worker can efficiently find claimable rows:
--   status in ('pending', 'failed') AND next_retry_at <= now()
create index if not exists notification_log_retry_claim_idx
  on public.notification_log (status, next_retry_at)
  where status in ('pending', 'failed');

-- Supporting index for looking up a row by id for the atomic claim UPDATE.
create index if not exists notification_log_id_claim_idx
  on public.notification_log (id);

-- ---------------------------------------------------------------------------
-- 4. Backfill next_retry_at for existing failed rows
-- ---------------------------------------------------------------------------
-- For rows already in 'failed' state, compute next_retry_at from updated_at
-- using the same exponential backoff schedule as the application code.
update public.notification_log
set next_retry_at = updated_at +
  case retry_count
    when 0 then interval '0 seconds'
    when 1 then interval '30 seconds'
    when 2 then interval '2 minutes'
    when 3 then interval '10 minutes'
    else interval '30 minutes'
  end
where status = 'failed'
  and next_retry_at is null;
