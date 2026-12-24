import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"
import { createNotificationsBatch } from "@/lib/notifications-inbox"

/**
 * POST /api/notifications/broadcast
 *
 * HR broadcast / announcement endpoint. Allows an HR admin or super_admin
 * to send a message to all employees, all managers, or a custom list of
 * employee IDs. Creates one in-app notification per recipient using the
 * notifications-inbox service layer (service-role client).
 *
 * Security:
 * - Requires authenticated session with role hr_admin or super_admin
 * - Recipient list is server-resolved (never trusted from client input)
 * - Duplicate prevention via dedup_key unique constraint
 *
 * Request body:
 *   {
 *     title: string (required, max 200 chars)
 *     message: string (required, max 2000 chars)
 *     category: string (required, one of: system_alert, hr_escalation, attendance_alert)
 *     event_type: string (required, one of: system_alert, hr_escalation, attendance_regularisation_approved)
 *     scope: "all" | "managers" | "employees" | "custom" (default "all")
 *     employee_ids?: string[] (required if scope is "custom")
 *     destination_route?: string (optional)
 *     expires_at?: string (ISO 8601, optional)
 *   }
 *
 * Response:
 *   { ok: true, created: number, duplicatesSuppressed: number }
 */

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const ALLOWED_CATEGORIES = [
  "system_alert",
  "hr_escalation",
  "attendance_alert",
]

const ALLOWED_EVENT_TYPES = [
  "system_alert",
  "hr_escalation",
  "attendance_regularisation_approved",
]

const ALLOWED_SCOPES = ["all", "managers", "employees", "custom"]

export async function POST(request: Request): Promise<Response> {
  const { supabase, employeeId, role, error, status } =
    await getSessionEmployee()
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

  // Only HR admins and super admins can broadcast
  if (role !== "hr_admin" && role !== "super_admin") {
    return NextResponse.json(
      { error: "HR admin or super admin permission required." },
      { status: 403 },
    )
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body." },
      { status: 400 },
    )
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { error: "Request body must be a JSON object." },
      { status: 400 },
    )
  }

  const {
    title,
    message,
    category,
    event_type: eventType,
    scope = "all",
    employee_ids: employeeIds,
    destination_route: destinationRoute,
    expires_at: expiresAt,
  } = body as Record<string, unknown>

  // Validate required fields
  if (
    typeof title !== "string" ||
    title.trim().length === 0 ||
    title.length > 200
  ) {
    return NextResponse.json(
      { error: "title is required (max 200 chars)." },
      { status: 400 },
    )
  }
  if (
    typeof message !== "string" ||
    message.trim().length === 0 ||
    message.length > 2000
  ) {
    return NextResponse.json(
      { error: "message is required (max 2000 chars)." },
      { status: 400 },
    )
  }
  if (
    typeof category !== "string" ||
    !ALLOWED_CATEGORIES.includes(category)
  ) {
    return NextResponse.json(
      {
        error: `category must be one of: ${ALLOWED_CATEGORIES.join(", ")}.`,
      },
      { status: 400 },
    )
  }
  if (
    typeof eventType !== "string" ||
    !ALLOWED_EVENT_TYPES.includes(eventType)
  ) {
    return NextResponse.json(
      {
        error: `event_type must be one of: ${ALLOWED_EVENT_TYPES.join(", ")}.`,
      },
      { status: 400 },
    )
  }
  if (typeof scope !== "string" || !ALLOWED_SCOPES.includes(scope)) {
    return NextResponse.json(
      { error: `scope must be one of: ${ALLOWED_SCOPES.join(", ")}.` },
      { status: 400 },
    )
  }

  // Resolve recipient employee IDs server-side
  let recipientEmployeeIds: string[] = []

  if (scope === "custom") {
    if (
      !Array.isArray(employeeIds) ||
      employeeIds.length === 0 ||
      employeeIds.some(
        (id) => typeof id !== "string" || !UUID.test(id as string),
      )
    ) {
      return NextResponse.json(
        {
          error: "employee_ids is required for scope 'custom' and must be an array of UUIDs.",
        },
        { status: 400 },
      )
    }
    recipientEmployeeIds = employeeIds as string[]
  } else {
    // Query employees by role scope
    let roleFilter: string[]
    if (scope === "managers") {
      roleFilter = ["manager", "hr_admin", "super_admin"]
    } else if (scope === "employees") {
      roleFilter = ["employee"]
    } else {
      // "all" — every employee with a user_roles entry
      roleFilter = ["employee", "manager", "hr_admin", "super_admin"]
    }

    const { data: userRoles, error: queryError } = await (supabase as any)
      .from("user_roles")
      .select("employee_id")
      .in("role", roleFilter)

    if (queryError) {
      return NextResponse.json(
        { error: "Unable to resolve recipient list." },
        { status: 500 },
      )
    }

    recipientEmployeeIds = (userRoles ?? []).map(
      (ur: any) => ur.employee_id,
    )
  }

  if (recipientEmployeeIds.length === 0) {
    return NextResponse.json(
      { ok: true, created: 0, duplicatesSuppressed: 0, message: "No recipients found." },
      { status: 200 },
    )
  }

  const now = new Date()
  const dedupPrefix = `${eventType}:broadcast:${now.getTime()}`

  // Build batch params
  const batchParams = recipientEmployeeIds.map((empId) => ({
    employeeId: empId,
    title: title.trim(),
    message: message.trim(),
    category,
    eventType,
    sourceRecordId: null,
    sourceTable: null,
    destinationRoute:
      typeof destinationRoute === "string" ? destinationRoute : null,
    expiresAt: typeof expiresAt === "string" ? expiresAt : null,
    dedupKey: `${dedupPrefix}:${empId}`,
  }))

  const created = await createNotificationsBatch(batchParams)

  return NextResponse.json(
    {
      ok: true,
      created: created.length,
      duplicatesSuppressed:
        recipientEmployeeIds.length - created.length,
      message: `Broadcast sent to ${created.length} recipient${created.length !== 1 ? "s" : ""}.`,
    },
    { status: 200 },
  )
}
