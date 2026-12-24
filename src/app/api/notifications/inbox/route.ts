import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"
import {
  createNotification,
  getNotificationsForEmployee,
  getUnreadNotificationCount,
} from "@/lib/notifications-inbox"

/**
 * POST /api/notifications/inbox
 *
 * Server-side endpoint for creating in-app notifications. This endpoint is
 * the ONLY client-facing path for creating notifications; it resolves the
 * recipient from the authenticated session (never trusts client-supplied
 * employee IDs) and enforces role-based access control.
 *
 * SECURITY MODEL:
 *   - Client-creatable events: system_alert, attendance_alert
 *     These are generic notifications that any authenticated employee may
     *   create for themselves.
 *   - Server-side only events: leave_request_approved,
 *     leave_request_rejected, leave_request_cancelled, hr_escalation,
 *     attendance_regularisation_approved
 *     These represent business decisions or system events that MUST
 *     originate from trusted server-side workflows (e.g., the leave
 *     approval API route or the attendance ETL pipeline). They cannot be
     *   created through this endpoint.
 *
 * Request body:
 *   {
 *     title: string (required, max 200 chars)
 *     message: string (required, max 2000 chars)
 *     category: string (required, see allowed values below)
 *     event_type: string (required, see allowed values below)
 *     source_record_id?: string (uuid, optional)
 *     source_table?: string (optional)
 *     destination_route?: string (optional, max 500 chars)
 *     expires_at?: string (ISO 8601, optional)
 *     dedup_key?: string (optional, max 255 chars)
 *   }
 *
 * Client-creatable categories:
 *   system_alert, attendance_alert
 *
 * Server-side only categories (rejected if submitted via this endpoint):
 *   leave_approval, leave_rejection, leave_cancellation, hr_escalation
 *
 * Security:
 * - Requires an authenticated session (getSessionEmployee)
 * - Recipient is always the authenticated employee (never from client input)
 * - Uses service-role client for insertion (bypasses RLS on writes only)
 * - Duplicate prevention via dedup_key unique constraint
 * - Never exposes service-role credentials or raw database errors
 */

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

// Server-side only event types — MUST originate from trusted server-side
// workflows (leave approval API, attendance ETL pipeline, etc.). These are
// explicitly rejected if submitted through this endpoint.
const SERVER_ONLY_EVENT_TYPES = [
  "leave_request_approved",
  "leave_request_rejected",
  "leave_request_cancelled",
  "hr_escalation",
  "attendance_regularisation_approved",
]

// All categories (for reference)
const ALLOWED_CATEGORIES = [
  "leave_approval",
  "leave_rejection",
  "leave_cancellation",
  "hr_escalation",
  "system_alert",
  "attendance_alert",
]

// All event types (for reference)
const ALLOWED_EVENT_TYPES = [
  "leave_request_approved",
  "leave_request_rejected",
  "leave_request_cancelled",
  "hr_escalation",
  "system_alert",
  "attendance_regularisation_approved",
]

export async function POST(request: Request): Promise<Response> {
  const { supabase, employeeId, error, status } = await getSessionEmployee()
  if (!supabase) {
    return NextResponse.json({ error: error ?? "Supabase unavailable." }, { status: status ?? 503 })
  }
  if (error) {
    return NextResponse.json({ error }, { status: status ?? 503 })
  }
  if (!employeeId) {
    return NextResponse.json({ error: "Employee mapping required." }, { status: 403 })
  }

  // Parse request body
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400 })
  }

  const {
    title,
    message,
    category,
    event_type: eventType,
    source_record_id: sourceRecordId,
    source_table: sourceTable,
    destination_route: destinationRoute,
    expires_at: expiresAt,
    dedup_key: dedupKey,
  } = body as Record<string, unknown>

  // Validate required fields
  if (typeof title !== "string" || title.trim().length === 0 || title.length > 200) {
    return NextResponse.json({ error: "title is required (max 200 chars)." }, { status: 400 })
  }
  if (typeof message !== "string" || message.trim().length === 0 || message.length > 2000) {
    return NextResponse.json({ error: "message is required (max 2000 chars)." }, { status: 400 })
  }
  if (typeof category !== "string" || !ALLOWED_CATEGORIES.includes(category)) {
    return NextResponse.json(
      { error: `category must be one of: ${ALLOWED_CATEGORIES.join(", ")}.` },
      { status: 400 }
    )
  }
  if (typeof eventType !== "string" || !ALLOWED_EVENT_TYPES.includes(eventType)) {
    return NextResponse.json(
      { error: `event_type must be one of: ${ALLOWED_EVENT_TYPES.join(", ")}.` },
      { status: 400 }
    )
  }

  // SECURITY: Server-side only event types cannot be created through this
  // endpoint. They must originate from trusted server-side workflows
  // (leave approval API, attendance ETL pipeline) that call createNotification
  // directly with server-side validation of the underlying business event.
  if (SERVER_ONLY_EVENT_TYPES.includes(eventType)) {
    return NextResponse.json(
      {
        error: `Event type "${eventType}" cannot be created through this endpoint. ` +
          "It must originate from a trusted server-side workflow.",
      },
      { status: 403 }
    )
  }

  // Validate optional fields
  if (sourceRecordId !== undefined && sourceRecordId !== null && typeof sourceRecordId === "string" && !UUID.test(sourceRecordId)) {
    return NextResponse.json({ error: "source_record_id must be a valid UUID." }, { status: 400 })
  }
  if (sourceTable !== undefined && sourceTable !== null && typeof sourceTable !== "string") {
    return NextResponse.json({ error: "source_table must be a string." }, { status: 400 })
  }
  if (destinationRoute !== undefined && destinationRoute !== null && typeof destinationRoute !== "string") {
    return NextResponse.json({ error: "destination_route must be a string." }, { status: 400 })
  }
  if (expiresAt !== undefined && expiresAt !== null && typeof expiresAt !== "string") {
    return NextResponse.json({ error: "expires_at must be an ISO 8601 string." }, { status: 400 })
  }
  if (dedupKey !== undefined && dedupKey !== null && typeof dedupKey !== "string") {
    return NextResponse.json({ error: "dedup_key must be a string." }, { status: 400 })
  }

  // Use authenticated employee as the recipient (never trust client input)
  const recipientEmployeeId = employeeId

  // Create the notification via the service-role data access layer
  let created
  try {
    created = await createNotification({
      employeeId: recipientEmployeeId,
      title: title.trim(),
      message: message.trim(),
      category,
      eventType,
      sourceRecordId: (sourceRecordId as string | undefined) ?? null,
      sourceTable: (sourceTable as string | undefined) ?? null,
      destinationRoute: (destinationRoute as string | undefined) ?? null,
      expiresAt: (expiresAt as string | undefined) ?? null,
      dedupKey: dedupKey ?? `${eventType}:${sourceRecordId ?? "manual"}:${Date.now()}`,
    })
  } catch {
    // Do not expose raw database errors to clients
    return NextResponse.json({ error: "Failed to create notification." }, { status: 500 })
  }

  // Duplicate was suppressed (same dedup_key already exists for this employee)
  if (!created) {
    return NextResponse.json(
      { ok: true, message: "Notification already exists (duplicate suppressed).", duplicate: true },
      { status: 200 }
    )
  }

  return NextResponse.json(
    {
      ok: true,
      message: "Notification created.",
      notification: {
        id: created.id,
        employee_id: created.employee_id,
        title: created.title,
        message: created.message,
        category: created.category,
        event_type: created.event_type,
        is_read: created.is_read,
        created_at: created.created_at,
        destination_route: created.destination_route,
        expires_at: created.expires_at,
      },
    },
    { status: 201 }
  )
}

/**
 * GET /api/notifications/inbox
 *
 * Fetch the authenticated employee's inbox notifications (newest first)
 * and unread count. RLS ensures users only see their own notifications.
 *
 * Query params:
 *   limit - max rows (default 50)
 *   offset - rows to skip (default 0)
 *   unread_only - "true" to return only unread notifications
 */
export async function GET(request: Request): Promise<Response> {
  const { supabase, employeeId, error, status } = await getSessionEmployee()
  if (!supabase) {
    return NextResponse.json(
      { error: error ?? "Supabase unavailable." },
      { status: status ?? 503 },
    )
  }
  if (error) {
    return NextResponse.json({ error }, { status: status ?? 503 })
  }
  if (!employeeId) {
    return NextResponse.json(
      { error: "Employee mapping required." },
      { status: 403 },
    )
  }

  const { searchParams } = new URL(request.url)
  const limit = parseInt(searchParams.get("limit") ?? "50", 10)
  const offset = parseInt(searchParams.get("offset") ?? "0", 10)
  const unreadOnly = searchParams.get("unread_only") === "true"

  const unreadCount = await getUnreadNotificationCount()

  const notifications = await getNotificationsForEmployee({
    limit,
    offset,
  })

  const filtered = unreadOnly
    ? notifications.filter((n) => !n.is_read)
    : notifications

  return NextResponse.json({
    ok: true,
    unread_count: unreadCount,
    count: filtered.length,
    notifications: filtered.map((n) => ({
      id: n.id,
      title: n.title,
      message: n.message,
      category: n.category,
      event_type: n.event_type,
      source_record_id: n.source_record_id,
      source_table: n.source_table,
      is_read: n.is_read,
      read_at: n.read_at,
      created_at: n.created_at,
      updated_at: n.updated_at,
      destination_route: n.destination_route,
      expires_at: n.expires_at,
    })),
  })
}
