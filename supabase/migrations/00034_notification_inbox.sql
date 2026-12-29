-- =============================================================================
-- HCM-T02: In-Platform Notification Infrastructure & Database Foundation.
--
-- Creates a new `notifications` table for in-app notifications, separate from
-- the existing email-oriented `notification_log` / `notification_delivery`
-- tables (HCM-T13). The new table is employee-scoped (employee_id FK), not
-- email-scoped, and enforces recipient-level Row-Level Security so that
-- employees can only read/update their own notifications.
--
-- Migration number: 00034 (next sequential after 00033)
-- Non-destructive: only creates new objects; existing tables are untouched.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. notifications table (in-app notification storage)
-- ---------------------------------------------------------------------------
create table public.notifications (
  id              uuid        primary key default gen_random_uuid(),
  employee_id     uuid        not null,
  title           text        not null,
  message         text        not null,
  category        text        not null,
                   -- 'leave_approval', 'leave_rejection', 'leave_cancellation',
                   -- 'hr_escalation', 'system_alert', 'attendance_alert'
  event_type      text        not null,
                   -- 'leave_request_approved', 'leave_request_rejected',
                   -- 'leave_request_cancelled', 'hr_escalation', 'system_alert',
                   -- 'attendance_regularisation_approved'
  source_record_id uuid       null,
                   -- ID of the source record (e.g. leave_requests.id)
  source_table    text        null,
                   -- Table name of the source record (e.g. 'leave_requests')
  is_read         boolean     not null default false,
  read_at         timestamptz null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  destination_route text      null,
                   -- Optional route to navigate to (e.g. '/leave-requests/abc-123')
  expires_at      timestamptz null,
                   -- Optional expiration; notifications are hidden after this
  dedup_key       text        not null,
                   -- Unique per (employee, event) to prevent duplicates
                   -- Format: '<event_type>:<source_record_id>' or similar
  constraint notifications_employee_id_fkey
    foreign key (employee_id) references public.employees (id) on delete cascade,
  constraint notifications_dedup_unique
    unique (employee_id, dedup_key)
);

create trigger trg_notifications_set_updated_at
  before update on public.notifications
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. Indexes
-- ---------------------------------------------------------------------------
-- Recipient + unread status: for unread count queries
create index if not exists notifications_employee_unread_idx
  on public.notifications (employee_id, is_read)
  where is_read = false;

-- Recipient + creation timestamp: for recent notifications list (newest first)
create index if not exists notifications_employee_created_idx
  on public.notifications (employee_id, created_at desc);

-- Dedup key lookup: for duplicate prevention checks
create index if not exists notifications_dedup_key_idx
  on public.notifications (dedup_key);

-- Source lookup: for finding notifications related to a specific record
create index if not exists notifications_source_idx
  on public.notifications (source_table, source_record_id)
  where source_table is not null and source_record_id is not null;

-- Expiration cleanup: for finding expired notifications
create index if not exists notifications_expires_at_idx
  on public.notifications (expires_at)
  where expires_at is not null;

-- ---------------------------------------------------------------------------
-- 3. Row-Level Security
-- ---------------------------------------------------------------------------
alter table public.notifications enable row level security;

-- Employees can read their own notifications.
drop policy if exists "notifications_select_own" on public.notifications;
create policy "notifications_select_own"
  on public.notifications for select
  to authenticated
  using (employee_id = public.jwt_employee_id());

-- Employees can update their own read/unread status (is_read, read_at only).
-- RLS USING ensures the user only sees their own rows; WITH CHECK ensures
-- updates keep the row owned by the same employee.
drop policy if exists "notifications_update_own_read_status" on public.notifications;
create policy "notifications_update_own_read_status"
  on public.notifications for update
  to authenticated
  using (employee_id = public.jwt_employee_id())
  with check (employee_id = public.jwt_employee_id());

-- Service-role (server-side) can insert notifications.
-- No authenticated-user INSERT policy: notifications are created only
-- server-side via the data access layer.
drop policy if exists "notifications_insert_service" on public.notifications;
create policy "notifications_insert_service"
  on public.notifications for insert
  to service_role
  with check (true);

-- Service-role can update any notification (for server-side read marking, expiry, etc.)
drop policy if exists "notifications_update_service" on public.notifications;
create policy "notifications_update_service"
  on public.notifications for update
  to service_role
  using (true)
  with check (true);

-- Service-role can delete notifications (cleanup, expiry)
drop policy if exists "notifications_delete_service" on public.notifications;
create policy "notifications_delete_service"
  on public.notifications for delete
  to service_role
  using (true);

-- ---------------------------------------------------------------------------
-- 4. Comments
-- ---------------------------------------------------------------------------
comment on table public.notifications is
  'In-app notification store for HCM platform. One row per notification
   delivered to an employee. Separate from the email-oriented
   notification_log / notification_delivery tables (HCM-T13).';

comment on column public.notifications.employee_id is
  'Recipient employee. Foreign key to employees.id.';

comment on column public.notifications.category is
  'Notification category: leave_approval, leave_rejection, leave_cancellation,
   hr_escalation, system_alert, attendance_alert.';

comment on column public.notifications.event_type is
  'Specific event type: leave_request_approved, leave_request_rejected,
   leave_request_cancelled, hr_escalation, system_alert,
   attendance_regularisation_approved.';

comment on column public.notifications.dedup_key is
  'Unique per (employee, event) to prevent duplicate notifications.
   Format: "<event_type>:<source_record_id>" or similar.';

comment on column public.notifications.destination_route is
  'Optional frontend route to navigate to when the notification is clicked
   (e.g. "/leave-requests/abc-123").';

comment on column public.notifications.expires_at is
  'Optional expiration timestamp. Notifications are hidden after this time.';
  
-- ---------------------------------------------------------------------------
-- 5. Rollback notes (do not run)
-- ---------------------------------------------------------------------------
-- To rollback this migration:
--   drop policy if exists "notifications_delete_service" on public.notifications;
--   drop policy if exists "notifications_update_service" on public.notifications;
--   drop policy if exists "notifications_insert_service" on public.notifications;
--   drop policy if exists "notifications_update_own_read_status" on public.notifications;
--   drop policy if exists "notifications_select_own" on public.notifications;
--   alter table public.notifications disable row level security;
--   drop index if exists public.notifications_expires_at_idx;
--   drop index if exists public.notifications_source_idx;
--   drop index if exists public.notifications_dedup_key_idx;
--   drop index if exists public.notifications_employee_created_idx;
--   drop index if exists public.notifications_employee_unread_idx;
--   drop table public.notifications;
