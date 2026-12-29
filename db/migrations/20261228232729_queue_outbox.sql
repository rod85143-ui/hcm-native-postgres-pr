-- =============================================================================
-- HCM Platform — Postgres Queue & Outbox Tables
-- Reliable async processing for n8n-equivalent workflows (accruals, attendance sync,
-- Slack/Teams/SMTP alerts). Uses SKIP LOCKED for concurrent worker safety.
-- =============================================================================

-- migrate:up
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- job_queue — durable task queue consumed by Python worker
-- ---------------------------------------------------------------------------
create table public.job_queue (
  id          uuid primary key default gen_random_uuid(),
  job_type    text not null,
  payload     jsonb not null default '{}'::jsonb,
  status      text not null default 'pending'
              check (status in ('pending', 'processing', 'completed', 'failed')),
  attempts    integer not null default 0,
  max_attempts integer not null default 5,
  run_at      timestamptz not null default now(),
  last_error  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create trigger trg_job_queue_set_updated_at
  before update on public.job_queue
  for each row execute function public.set_updated_at();

-- Index for worker polling: pending jobs due to run, ordered by run_at
create index idx_job_queue_pending_run_at
  on public.job_queue (status, run_at)
  where status = 'pending';

-- Index for failed job inspection
create index idx_job_queue_failed
  on public.job_queue (status, job_type)
  where status = 'failed';

alter table public.job_queue enable row level security;

-- hcm_worker can claim and update jobs; hcm_app can enqueue; hcm_readonly can inspect
drop policy if exists "job_queue_select_worker" on public.job_queue;
drop policy if exists "job_queue_update_worker" on public.job_queue;
create policy "job_queue_worker_all"
  on public.job_queue for all
  to hcm_worker
  using (true)
  with check (true);

drop policy if exists "job_queue_insert_app" on public.job_queue;
create policy "job_queue_insert_app"
  on public.job_queue for insert
  to hcm_app
  with check (true);

drop policy if exists "job_queue_select_readonly" on public.job_queue;
create policy "job_queue_select_readonly"
  on public.job_queue for select
  to hcm_readonly
  using (true);

-- ---------------------------------------------------------------------------
-- outbox_events — CDC-style event outbox for reliable message publishing
-- ---------------------------------------------------------------------------
create table public.outbox_events (
  id          uuid primary key default gen_random_uuid(),
  event_type  text not null,
  aggregate_id uuid not null,
  payload     jsonb not null default '{}'::jsonb,
  status      text not null default 'pending'
              check (status in ('pending', 'processing', 'completed', 'failed')),
  attempts    integer not null default 0,
  max_attempts integer not null default 5,
  run_at      timestamptz not null default now(),
  last_error  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create trigger trg_outbox_events_set_updated_at
  before update on public.outbox_events
  for each row execute function public.set_updated_at();

-- Index for worker polling: pending outbox events due to run
create index idx_outbox_events_pending_run_at
  on public.outbox_events (status, run_at)
  where status = 'pending';

-- Index for completed events (for cleanup/archival)
create index idx_outbox_events_completed
  on public.outbox_events (status, created_at desc)
  where status = 'completed';

alter table public.outbox_events enable row level security;

-- hcm_worker processes outbox events; hcm_app inserts new events
drop policy if exists "outbox_events_select_worker" on public.outbox_events;
drop policy if exists "outbox_events_update_worker" on public.outbox_events;
create policy "outbox_events_worker_all"
  on public.outbox_events for all
  to hcm_worker
  using (true)
  with check (true);

drop policy if exists "outbox_events_insert_app" on public.outbox_events;
create policy "outbox_events_insert_app"
  on public.outbox_events for insert
  to hcm_app
  with check (true);

drop policy if exists "outbox_events_select_readonly" on public.outbox_events;
create policy "outbox_events_select_readonly"
  on public.outbox_events for select
  to hcm_readonly
  using (true);

-- =============================================================================
-- Grants for queue/outbox tables
-- =============================================================================

grant select, insert, update, delete on public.job_queue to hcm_worker, hcm_app, hcm_readonly;

grant select, insert, update, delete on public.outbox_events to hcm_worker, hcm_app, hcm_readonly;

-- =============================================================================
-- Commentary
-- =============================================================================
comment on table public.job_queue is
  'Durable task queue for async workers. Workers claim rows with SELECT ... FOR UPDATE SKIP LOCKED.';
comment on table public.outbox_events is
  'Outbox event log for reliable external message publishing (Slack, Teams, SMTP, etc.).';

-- migrate:down
drop table if exists public.job_queue cascade;
drop table if exists public.outbox_events cascade;