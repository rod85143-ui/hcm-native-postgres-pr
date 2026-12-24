/**
 * HCM-T02: In-Platform Notification Infrastructure — Data Access Layer.
 *
 * Server-side data access for the `notifications` table (in-app
 * notifications, separate from the email-oriented `notification_log` /
 * `notification_delivery` tables used by HCM-T13).
 *
 * All functions operate server-side only. Client components never call
 * Supabase directly; they call Next.js API Routes which in turn call these
 * functions.
 *
 * Access model:
 *   - Reads use the cookie-bound server client (`getLiveSupabaseClient`),
 *     so RLS (`employee_id = jwt_employee_id()`) ensures users only see
 *     their own notifications.
 *   - Writes (creation) use the service-role client
 *     (`getServiceSupabaseClient`), which bypasses RLS. Only server-side
 *     code may create notifications; authenticated browser clients cannot.
 */

import { getLiveSupabaseClient, getServiceSupabaseClient } from "@/lib/supabase/server"

// Note: The `notifications` table is not yet in the generated TypeScript
// database types (Database["public"]["Tables"]["notifications"]). The
// Supabase client is therefore cast to `any` when accessing this table.
// Once migration 00034 is applied to Supabase and types are regenerated,
// these casts can be replaced with proper typing.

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
// Read operations (cookie-bound client, RLS-scoped to the signed-in user)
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
  const supabase = await getLiveSupabaseClient()
  if (!supabase) return []

  const limit = params?.limit ?? 50
  const offset = params?.offset ?? 0

  const { data, error } = await (supabase as any)
    .from("notifications")
    .select("*")
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1)

  if (error) {
    // RLS will filter to the signed-in user's employee_id automatically.
    return []
  }

  return (data ?? []) as Notification[]
}

/**
 * Fetch unread notification count for the authenticated employee.
 */
export async function getUnreadNotificationCount(): Promise<number> {
  const supabase = await getLiveSupabaseClient()
  if (!supabase) return 0

  const { count, error } = await (supabase as any)
    .from("notifications")
    .select("*", { head: true, count: "exact" })
    .eq("is_read", false)

  if (error) return 0

  return count ?? 0
}

/**
 * Fetch a single notification by ID, only if it belongs to the
 * authenticated employee.
 */
export async function getNotificationById(notificationId: string): Promise<Notification | null> {
  const supabase = await getLiveSupabaseClient()
  if (!supabase) return null

  const { data, error } = await (supabase as any)
    .from("notifications")
    .select("*")
    .eq("id", notificationId)
    .maybeSingle()

  if (error || !data) return null

  return data as Notification
}

// ---------------------------------------------------------------------------
// Write operations (cookie-bound client, user updates own read status)
// ---------------------------------------------------------------------------

/**
 * Mark a single notification as read. Only the notification's owner
 * (employee_id = jwt_employee_id()) may update it, enforced by RLS.
 *
 * @returns true if the notification was found and updated, false otherwise.
 */
export async function markNotificationAsRead(notificationId: string): Promise<boolean> {
  const supabase = await getLiveSupabaseClient()
  if (!supabase) return false

  const { data, error } = await (supabase as any)
    .from("notifications")
    .update({
      is_read: true,
      read_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", notificationId)
    .select("id")

  if (error || !data || data.length === 0) return false

  return true
}

/**
 * Mark all unread notifications as read for the authenticated employee.
 *
 * @returns The number of notifications marked as read.
 */
export async function markAllNotificationsAsRead(): Promise<number> {
  const supabase = await getLiveSupabaseClient()
  if (!supabase) return 0

  const { data, error } = await (supabase as any)
    .from("notifications")
    .update({
      is_read: true,
      read_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("is_read", false)
    .select("id")

  if (error || !data) return 0

  return data.length
}

// ---------------------------------------------------------------------------
// Write operations (service-role client, server-side creation only)
// ---------------------------------------------------------------------------

/**
 * Create a new in-app notification for an employee.
 *
 * This function uses the service-role client (bypasses RLS) and is intended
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
  const supabase = getServiceSupabaseClient()
  if (!supabase) {
    throw new Error("Supabase service client is not configured")
  }

  const insertPayload: Record<string, unknown> = {
    employee_id: params.employeeId,
    title: params.title,
    message: params.message,
    category: params.category,
    event_type: params.eventType,
    source_record_id: params.sourceRecordId ?? null,
    source_table: params.sourceTable ?? null,
    is_read: false,
    read_at: null,
    destination_route: params.destinationRoute ?? null,
    expires_at: params.expiresAt ?? null,
    dedup_key: params.dedupKey,
  }

  const { data, error } = await (supabase as any)
    .from("notifications")
    .insert(insertPayload)
    .select("*")
    .maybeSingle()

  if (error) {
    // Unique constraint violation (23505) means duplicate —
    // suppress and return null rather than throwing.
    if (error.code === "23505") return null
    throw error
  }

  return (data ?? null) as Notification | null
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
  const supabase = getServiceSupabaseClient()
  if (!supabase) {
    throw new Error("Supabase service client is not configured")
  }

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
 * (service-role, server-side only).
 */
export async function markAllNotificationsAsReadForEmployee(
  employeeId: string,
): Promise<number> {
  const supabase = getServiceSupabaseClient()
  if (!supabase) return 0

  const { data, error } = await (supabase as any)
    .from("notifications")
    .update({
      is_read: true,
      read_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("employee_id", employeeId)
    .eq("is_read", false)
    .select("id")

  if (error || !data) return 0

  return data.length
}

/**
 * Delete expired notifications (service-role, server-side cleanup).
 * Removes notifications where expires_at is in the past.
 */
export async function deleteExpiredNotifications(): Promise<number> {
  const supabase = getServiceSupabaseClient()
  if (!supabase) return 0

  const now = new Date().toISOString()

  const { data, error } = await (supabase as any)
    .from("notifications")
    .delete()
    .not("expires_at", "is", null)
    .lt("expires_at", now)
    .select("id")

  if (error || !data) return 0

  return data.length
}
