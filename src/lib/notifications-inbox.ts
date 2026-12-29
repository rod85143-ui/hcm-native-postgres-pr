/**
 * HCM-T02: In-Platform Notification Infrastructure — Data Access Layer.
 *
 * Server-side data access for the `notifications` table (in-app
 * notifications, separate from the email-oriented `notification_log` /
 * `notification_delivery` tables used by HCM-T13).
 *
 * All functions operate server-side only. Client components never call
 * the database directly; they call Next.js API Routes which in turn call
 * these functions.
 *
 * Access model:
 *   - Reads use the session-bound client, so RLS ensures users only see
 *     their own notifications.
 *   - Writes (creation) use the service client, which can bypass RLS.
 *     Only server-side code may create notifications; authenticated
 *     browser clients cannot.
 */

import { getServiceClient, queryOne, query, execute } from "@/lib/db"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type Notification = {
  id: string
  employee_id: string
  title: string
  message: string
  category: string
  event_type: string
  source_record_id: string | null
  source_table: string | null
  is_read: boolean
  read_at: string | null
  created_at: string
  updated_at: string
  destination_route: string | null
  expires_at: string | null
  dedup_key: string
}

// ---------------------------------------------------------------------------
// Read operations (session-bound client, RLS-scoped to the signed-in user)
// ---------------------------------------------------------------------------

/**
 * Fetch notifications for the authenticated employee, newest first.
 *
 * @param limit - Maximum number of rows to return (default 50).
 * @param offset - Number of rows to skip (default 0).
 * @returns Array of notification rows, newest first.
 */
export async function getNotificationsForEmployee(params?: {
  limit?: number
  offset?: number
}): Promise<Notification[]> {
  const limit = params?.limit ?? 50
  const offset = params?.offset ?? 0

  const rows = await query<Notification>(
    `SELECT * FROM public.notifications
     ORDER BY created_at DESC
     LIMIT $1 OFFSET $2`,
    [limit, offset],
  )

  return (rows ?? []) as Notification[]
}

/**
 * Fetch unread notification count for the authenticated employee.
 */
export async function getUnreadNotificationCount(): Promise<number> {
  const row = await queryOne<{ count: string }>(
    `SELECT count(*) AS count FROM public.notifications WHERE is_read = false`,
  )
  return parseInt(row?.count ?? "0", 10)
}

/**
 * Fetch a single notification by ID, only if it belongs to the
 * authenticated employee.
 */
export async function getNotificationById(notificationId: string): Promise<Notification | null> {
  const row = await queryOne<Notification>(
    `SELECT * FROM public.notifications WHERE id = $1`,
    [notificationId],
  )
  return row ?? null
}

// ---------------------------------------------------------------------------
// Write operations (user updates own read status)
// ---------------------------------------------------------------------------

/**
 * Mark a single notification as read. Only the notification's owner
 * (employee_id = current_employee_id()) may update it, enforced by RLS.
 *
 * @returns true if the notification was found and updated, false otherwise.
 */
export async function markNotificationAsRead(notificationId: string): Promise<boolean> {
  const client = await getServiceClient()
  try {
    const row = await queryOne<{ id: string }>(
      `UPDATE public.notifications
       SET is_read = true, read_at = $1, updated_at = $1
       WHERE id = $2
       RETURNING id`,
      [new Date().toISOString(), notificationId],
    )
    return !!row
  } finally {
    client.release()
  }
}

/**
 * Mark all unread notifications as read for the authenticated employee.
 *
 * @returns The number of notifications marked as read.
 */
export async function markAllNotificationsAsRead(): Promise<number> {
  const client = await getServiceClient()
  try {
    const rows = await query<{ id: string }>(
      `UPDATE public.notifications
       SET is_read = true, read_at = $1, updated_at = $1
       WHERE is_read = false
       RETURNING id`,
      [new Date().toISOString()],
    )
    return rows.length
  } finally {
    client.release()
  }
}

// ---------------------------------------------------------------------------
// Write operations (service client, server-side creation only)
// ---------------------------------------------------------------------------

/**
 * Create a new in-app notification for an employee.
 *
 * This function uses the service client (can bypass RLS) and is intended
 * for server-side use only — e.g., called from API routes after a leave
 * request is approved, or from the attendance ETL pipeline. It is NOT safe
 * to call from browser code.
 *
 * Duplicate prevention: the `dedup_key` column has a unique constraint on
 * (employee_id, dedup_key). If a notification with the same dedup key already
 * exists for the same employee, this function returns null instead of
 * creating a duplicate.
 *
 * @param params - Notification fields.
 * @returns The created notification row, or null if a duplicate was suppressed.
 */
export async function createNotification(params: {
  employeeId: string
  title: string
  message: string
  category: string
  eventType: string
  sourceRecordId?: string | null
  sourceTable?: string | null
  destinationRoute?: string | null
  expiresAt?: string | null
  dedupKey: string
}): Promise<Notification | null> {
  const client = await getServiceClient()
  try {
    const row = await queryOne<Notification>(
      `INSERT INTO public.notifications
        (employee_id, title, message, category, event_type,
         source_record_id, source_table, is_read, read_at,
         destination_route, expires_at, dedup_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, false, null,
               $8, $9, $10)
       ON CONFLICT (employee_id, dedup_key) DO NOTHING
       RETURNING *`,
      [
        params.employeeId,
        params.title,
        params.message,
        params.category,
        params.eventType,
        params.sourceRecordId ?? null,
        params.sourceTable ?? null,
        params.destinationRoute ?? null,
        params.expiresAt ?? null,
        params.dedupKey,
      ],
    )
    return (row ?? null) as Notification | null
  } finally {
    client.release()
  }
}

/**
 * Create notifications for multiple employees (batch).
 * Each notification is inserted independently; duplicates are suppressed
 * individually. Returns the list of created notification rows.
 */
export async function createNotificationsBatch(params: Array<{
  employeeId: string
  title: string
  message: string
  category: string
  eventType: string
  sourceRecordId?: string | null
  sourceTable?: string | null
  destinationRoute?: string | null
  expiresAt?: string | null
  dedupKey: string
}>): Promise<Notification[]> {
  const created: Notification[] = []

  // Insert one at a time to leverage per-row dedup (ON CONFLICT DO NOTHING
  // per row). A single multi-row INSERT would fail entirely if any row
  // violates the unique constraint.
  for (const p of params) {
    const createdOne = await createNotification(p)
    if (createdOne) created.push(createdOne)
  }

  return created
}

/**
 * Mark all unread notifications as read for a specific employee
 * (service client, server-side only).
 */
export async function markAllNotificationsAsReadForEmployee(
  employeeId: string,
): Promise<number> {
  const client = await getServiceClient()
  try {
    const rows = await query<{ id: string }>(
      `UPDATE public.notifications
       SET is_read = true, read_at = $1, updated_at = $1
       WHERE employee_id = $2 AND is_read = false
       RETURNING id`,
      [new Date().toISOString(), employeeId],
    )
    return rows.length
  } finally {
    client.release()
  }
}

/**
 * Delete expired notifications (service client, server-side cleanup).
 * Removes notifications where expires_at is in the past.
 */
export async function deleteExpiredNotifications(): Promise<number> {
  const client = await getServiceClient()
  try {
    const now = new Date().toISOString()
    const rows = await query<{ id: string }>(
      `DELETE FROM public.notifications
       WHERE expires_at IS NOT NULL AND expires_at < $1
       RETURNING id`,
      [now],
    )
    return rows.length
  } finally {
    client.release()
  }
}
