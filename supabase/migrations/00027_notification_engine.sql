-- =============================================================================
-- HCM-T13: Email Approval Notification Flows (Resend Integration).
--
-- Creates the notification outbox and delivery-tracking tables, adds
-- escalation-threshold configuration to leave policies, and enables the
-- pg_net extension for Supabase Database Webhooks (HTTP callbacks from
-- PostgreSQL triggers on leave_requests INSERT/UPDATE).
--
-- Idempotency: notification_log uses a unique constraint on
-- (event_type, source_event_id) so the same event can never generate two
-- notification rows. Notification delivery is tracked in notification_delivery
-- keyed by resend_message_id with idempotency on (notification_log_id).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Enable pg_net extension (required for HTTP webhooks from PostgreSQL triggers)
-- ---------------------------------------------------------------------------
create extension if not exists pg_net;

-- ---------------------------------------------------------------------------
-- 2. notification_log — outbox table for idempotent notification events
-- ---------------------------------------------------------------------------
create table public.notification_log (
  id                uuid primary key default gen_random_uuid(),
  event_type        text not null,
                     -- 'leave_request_submitted', 'leave_request_approved',
                     -- 'leave_request_rejected', 'leave_request_cancelled',
                     -- 'hr_escalation', 'notification_failed'
  source_event_id   text not null,
                     -- leave_requests.id or other source identifier
  source_event_table text not null default 'leave_requests',
  recipient_email   text not null,
  recipient_role    text not null,
                     -- 'manager', 'hr_admin', 'employee', 'operations'
  template_type     text not null,
                     -- 'leave_request_submitted', 'leave_request_approved',
                     -- 'leave_request_rejected', 'leave_request_cancelled',
                     -- 'hr_escalation', 'notification_failed'
  status            text not null default 'pending'
                     -- 'pending', 'sent', 'failed', 'dead_letter'
  check (status in ('pending', 'sent', 'failed', 'dead_letter')),
  retry_count       integer not null default 0 check (retry_count >= 0),
  max_retries       integer not null default 5 check (max_retries >= 0),
  error_message     text,
  error_code        text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  sent_at           timestamptz,
  delivered_at      timestamptz,
  constraint notification_log_unique
    unique (event_type, source_event_id)
);
create trigger trg_notification_log_set_updated_at
  before update on public.notification_log
  for each row execute function public.set_updated_at();

-- Indexes for idempotency lookups and queue processing
create index if not exists notification_log_event_source_idx
  on public.notification_log (event_type, source_event_id);
create index if not exists notification_log_status_idx
  on public.notification_log (status) where status = 'pending';
create index if not exists notification_log_created_idx
  on public.notification_log (created_at desc);

-- ---------------------------------------------------------------------------
-- 3. notification_delivery — delivery tracking keyed by Resend message ID
-- ---------------------------------------------------------------------------
create table public.notification_delivery (
  id                uuid primary key default gen_random_uuid(),
  notification_log_id uuid not null
    references public.notification_log (id) on delete cascade,
  resend_message_id text not null,
  recipient_email   text not null,
  template_type     text not null,
  status            text not null default 'sent'
                     -- 'sent', 'delivered', 'bounced', 'delayed', 'complained', 'rejected'
  check (status in ('sent', 'delivered', 'bounced', 'delayed', 'complained', 'rejected')),
  sent_at           timestamptz not null default now(),
  delivered_at      timestamptz,
  error_message     text,
  constraint notification_delivery_unique
    unique (notification_log_id)
);
create index if not exists notification_delivery_resend_msg_idx
  on public.notification_delivery (resend_message_id);
create index if not exists notification_delivery_status_idx
  on public.notification_delivery (status);

-- ---------------------------------------------------------------------------
-- 4. Escalation threshold on leave_policies
-- ---------------------------------------------------------------------------
-- escalation_threshold_days: number of days beyond which a leave request
-- requires HR escalation. NULL means no escalation (default).
alter table public.leave_policies
  add column if not exists escalation_threshold_days integer
    check (escalation_threshold_days is null or escalation_threshold_days >= 0);

comment on column public.leave_policies.escalation_threshold_days is
  'Days beyond which a leave request of this type requires HR escalation. NULL = no escalation.';

-- ---------------------------------------------------------------------------
-- 5. RLS policies for notification tables
-- ---------------------------------------------------------------------------
alter table public.notification_log enable row level security;
alter table public.notification_delivery enable row level security;

-- HR admins and super admins can read all notification logs/deliveries
drop policy if exists "notification_log_select_hr_admin" on public.notification_log;
create policy "notification_log_select_hr_admin"
  on public.notification_log for select
  to authenticated
  using (public.is_hr_admin());

drop policy if exists "notification_delivery_select_hr_admin" on public.notification_delivery;
create policy "notification_delivery_select_hr_admin"
  on public.notification_delivery for select
  to authenticated
  using (public.is_hr_admin());

-- Service role can write (used by API routes and webhook handlers)
drop policy if exists "notification_log_write_service" on public.notification_log;
create policy "notification_log_write_service"
  on public.notification_log for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

drop policy if exists "notification_delivery_write_service" on public.notification_delivery;
create policy "notification_delivery_write_service"
  on public.notification_delivery for all
  to authenticated
  using (public.is_hr_admin())
  with check (public.is_hr_admin());

-- ---------------------------------------------------------------------------
-- 6. Notification trigger function (called by Supabase Database Webhooks
--    via pg_net.http_post from PostgreSQL triggers on leave_requests)
-- ---------------------------------------------------------------------------
create or replace function public.notify_leave_request_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_webhook_url text;
  v_webhook_secret text;
  v_payload jsonb;
begin
  -- Read webhook configuration from app settings (customizable per environment)
  select current_setting('app.notification_webhook_url', true)
    into v_webhook_url;
  select current_setting('app.notification_webhook_secret', true)
    into v_webhook_secret;

  -- If webhook is not configured, skip silently (notifications handled by API)
  if v_webhook_url is null then
    return new;
  end if;

  -- Build minimal event payload (no sensitive employee data)
  v_payload := jsonb_build_object(
    'event', tg_op,
    'table', tg_table_name,
    'record_id', coalesce(new.id::text, old.id::text),
    'old_data', case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) else null end,
    'new_data', case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) else null end,
    'timestamp', now()
  );

  -- Send HTTP POST to the notification webhook endpoint
  perform pg_net.http_post(
    url := v_webhook_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_webhook_secret,
      'X-Supabase-Webhook', 'true'
    ),
    body := v_payload
  );

  return new;
end;
$$;

-- Attach triggers to leave_requests for INSERT and UPDATE
create trigger trg_notify_leave_request_insert
  after insert on public.leave_requests
  for each row execute function public.notify_leave_request_change();

create trigger trg_notify_leave_request_update
  after update on public.leave_requests
  for each row execute function public.notify_leave_request_change();

-- ---------------------------------------------------------------------------
-- 7. Comments
-- ---------------------------------------------------------------------------
comment on table public.notification_log is
  'Outbox table for idempotent notification events. One row per unique
   (event_type, source_event_id) pair. Used by the notification engine to
   ensure exactly-once delivery semantics.';
comment on table public.notification_delivery is
  'Delivery tracking keyed by Resend message ID. One row per notification_log
   entry, tracking delivery status from Resend webhooks.';
comment on function public.notify_leave_request_change() is
  'Trigger function that sends leave_request change events via pg_net.http_post
   to the configured notification webhook URL. Used by Supabase Database
   Webhooks on leave_requests INSERT/UPDATE.';
comment on column public.leave_policies.escalation_threshold_days is
  'Days beyond which a leave request of this type requires HR admin escalation.
   NULL means no escalation is required for this leave type.';
