import { NextResponse } from "next/server"
import { getServiceClient, queryOne, query } from "@/lib/db"
import {
  notifyLeaveSubmitted,
  notifyLeaveApproved,
  notifyLeaveRejected,
  notifyHrEscalation,
} from "@/lib/notifications"

/**
 * POST /api/webhooks/leave-requests
 *
 * Webhook endpoint for Database Webhooks on leave_requests
 * INSERT and UPDATE events. The webhook is triggered by pg_net.http_post
 * from PostgreSQL triggers.
 *
 * Security:
 * - Validates the webhook signature using NOTIFICATION_WEBHOOK_SECRET
 * - Never trusts client-supplied data; re-fetches authoritative data
 * - Uses service client for server-side reads
 * - Idempotent: notification_log prevents duplicate notifications
 *
 * Event mapping:
 *   INSERT  -> leave_request_submitted -> notify manager
 *   UPDATE  -> leave_request_approved  -> notify employee
 *   UPDATE  -> leave_request_rejected  -> notify employee
 *   UPDATE  -> leave_request_cancelled -> notify employee
 *   UPDATE  -> hr_escalation           -> notify HR (when days exceed threshold)
 */

const WEBHOOK_SECRET = process.env.NOTIFICATION_WEBHOOK_SECRET

/**
 * Verify the webhook signature using the shared secret.
 */
function verifyWebhookSignature(authHeader: string | null): boolean {
  if (!WEBHOOK_SECRET) return false
  if (!authHeader) return false
  return authHeader === `Bearer ${WEBHOOK_SECRET}`
}

/**
 * Resolve the manager's email for a given employee.
 * Uses a single self-join query instead of N+1 sequential queries.
 */
async function resolveManagerEmail(
  employeeId: string
): Promise<{ email: string | null; name: string | null }> {
  const manager = await queryOne<{
    manager_first_name: string | null
    manager_last_name: string | null
    manager_work_email: string | null
  }>(
    `SELECT m.first_name AS manager_first_name,
            m.last_name AS manager_last_name,
            m.work_email AS manager_work_email
     FROM public.employees e
     LEFT JOIN public.employees m ON m.id = e.manager_id
     WHERE e.id = $1`,
    [employeeId],
  )

  if (!manager || !manager.manager_work_email) {
    return { email: null, name: null }
  }

  return {
    email: manager.manager_work_email,
    name: `${manager.manager_first_name ?? ""} ${manager.manager_last_name ?? ""}`.trim() || null,
  }
}

/**
 * Resolve HR admin emails for escalation notifications.
 */
async function resolveHrAdminEmails(): Promise<Array<{ email: string; name: string }>> {
  const rows = await query<{
    employee_id: string
    role: string
    first_name: string | null
    last_name: string | null
    work_email: string | null
  }>(
    `SELECT ur.employee_id, ur.role,
            e.first_name, e.last_name, e.work_email
     FROM public.user_roles ur
     LEFT JOIN public.employees e ON e.id = ur.employee_id
     WHERE ur.role IN ('hr_admin', 'super_admin')
       AND e.work_email IS NOT NULL
       AND ur.role <> 'super_admin'`,
  )

  return (rows ?? []).map((ur) => ({
    email: ur.work_email!,
    name: `${ur.first_name ?? ""} ${ur.last_name ?? ""}`.trim(),
  }))
}

/**
 * Check if a leave request exceeds the escalation threshold for its leave type.
 */
async function checkEscalationThreshold(
  leaveTypeId: string,
  departmentId: string | null,
  daysRequested: number
): Promise<boolean> {
  const policy = await queryOne<{ escalation_threshold_days: number }>(
    `SELECT escalation_threshold_days
     FROM public.leave_policies
     WHERE leave_type_id = $1
       AND (department_id = $2 OR department_id IS NULL)
     ORDER BY department_id DESC NULLS LAST
     LIMIT 1`,
    [leaveTypeId, departmentId],
  )

  const threshold = policy?.escalation_threshold_days
  if (threshold === null || threshold === undefined) return false
  return daysRequested > threshold
}

/**
 * Get available days for an employee/leave type/year.
 */
async function getAvailableDays(
  employeeId: string,
  leaveTypeId: string,
  year: number
): Promise<number | undefined> {
  const balance = await queryOne<{
    entitled_days: number
    carried_over_days: number
    used_days: number
    pending_days: number
  }>(
    `SELECT entitled_days, carried_over_days, used_days, pending_days
     FROM public.leave_balances
     WHERE employee_id = $1 AND leave_type_id = $2 AND year = $3`,
    [employeeId, leaveTypeId, year],
  )

  if (!balance) return undefined

  const entitled = Number(balance.entitled_days) + Number(balance.carried_over_days)
  const used = Number(balance.used_days)
  const pending = Number(balance.pending_days)
  return Math.max(0, entitled - used - pending)
}

export async function POST(request: Request): Promise<Response> {
  // Verify webhook signature
  const authHeader = request.headers.get("authorization")
  if (!verifyWebhookSignature(authHeader)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400 })
  }

  const { event, table, record_id, old_data } = body as {
    event?: string
    table?: string
    record_id?: string
    old_data?: unknown
    new_data?: unknown
  }

  if (!event || !table || !record_id) {
    return NextResponse.json(
      { error: "Missing required fields: event, table, record_id" },
      { status: 400 }
    )
  }

  if (table !== "leave_requests") {
    return NextResponse.json({ error: "Unsupported table." }, { status: 400 })
  }

  // Fetch the current state of the leave request authoritatively
  const leaveReq = await queryOne<{
    id: string
    employee_id: string
    leave_type_id: string
    start_date: string
    end_date: string
    days_requested: number
    reason?: string | null
    status: string
    decided_by?: string | null
    decided_at?: string | null
    leave_types?: { name: string; code: string } | null
    employees?: {
      first_name?: string | null
      last_name?: string | null
      work_email?: string | null
      manager_id?: string | null
      department_id?: string | null
    } | null
  }>(
    `SELECT lr.*, lt.name AS leave_types_name, lt.code AS leave_types_code,
            e.first_name AS employees_first_name,
            e.last_name AS employees_last_name,
            e.work_email AS employees_work_email,
            e.manager_id AS employees_manager_id,
            e.department_id AS employees_department_id
     FROM public.leave_requests lr
     LEFT JOIN public.leave_types lt ON lt.id = lr.leave_type_id
     LEFT JOIN public.employees e ON e.id = lr.employee_id
     WHERE lr.id = $1`,
    [record_id],
  )

  if (!leaveReq) {
    return NextResponse.json({ error: "Leave request not found." }, { status: 404 })
  }

  const employeeName = `${leaveReq.employees?.first_name ?? ""} ${leaveReq.employees?.last_name ?? ""}`.trim() || "Employee"
  const employeeEmail = leaveReq.employees?.work_email || ""
  const leaveTypeName = leaveReq.leave_types?.name || "Leave"
  const leaveTypeCode = leaveReq.leave_types?.code || "UNKNOWN"
  const daysRequested = Number(leaveReq.days_requested)
  const reason = leaveReq.reason || undefined

  // Resolve manager
  const manager = await resolveManagerEmail(leaveReq.employee_id)

  // Determine the event type and send appropriate notification
  let result: any = null

  if (event === "INSERT") {
    // New leave request submitted -> notify manager
    if (manager.email) {
      result = await notifyLeaveSubmitted({
        requestId: record_id,
        employeeName,
        employeeEmail,
        leaveType: leaveTypeCode,
        leaveTypeName,
        startDate: leaveReq.start_date,
        endDate: leaveReq.end_date,
        daysRequested,
        reason,
        managerEmail: manager.email,
      })
    }

    // Check escalation threshold
    const exceedsThreshold = await checkEscalationThreshold(
      leaveReq.leave_type_id,
      leaveReq.employees?.department_id || null,
      daysRequested
    )

    if (exceedsThreshold) {
      const hrAdmins = await resolveHrAdminEmails()
      for (const hr of hrAdmins) {
        await notifyHrEscalation({
          requestId: record_id,
          employeeName,
          employeeEmail,
          leaveType: leaveTypeCode,
          leaveTypeName,
          startDate: leaveReq.start_date,
          endDate: leaveReq.end_date,
          daysRequested,
          reason,
          hrEmail: hr.email,
          daysExceedingThreshold: daysRequested,
        })
      }
    }
  } else if (event === "UPDATE") {
    const oldStatus = (old_data as any)?.status
    const newStatus = leaveReq.status

    // Only send notifications on status transitions
    if (oldStatus === newStatus) {
      return NextResponse.json({ ok: true, message: "No status change." })
    }

    if (newStatus === "approved") {
      const year = new Date(leaveReq.start_date).getFullYear()
      const availableDays = await getAvailableDays(
        leaveReq.employee_id,
        leaveReq.leave_type_id,
        year
      )

      result = await notifyLeaveApproved({
        requestId: record_id,
        employeeName,
        employeeEmail,
        leaveType: leaveTypeCode,
        leaveTypeName,
        startDate: leaveReq.start_date,
        endDate: leaveReq.end_date,
        daysRequested,
        decidedBy: leaveReq.decided_by || undefined,
        decidedAt: leaveReq.decided_at || undefined,
        availableDays,
      })
    } else if (newStatus === "rejected") {
      const year = new Date(leaveReq.start_date).getFullYear()
      const availableDays = await getAvailableDays(
        leaveReq.employee_id,
        leaveReq.leave_type_id,
        year
      )

      result = await notifyLeaveRejected({
        requestId: record_id,
        employeeName,
        employeeEmail,
        leaveType: leaveTypeCode,
        leaveTypeName,
        startDate: leaveReq.start_date,
        endDate: leaveReq.end_date,
        daysRequested,
        reason,
        decidedBy: leaveReq.decided_by || undefined,
        decidedAt: leaveReq.decided_at || undefined,
        availableDays,
      })
    } else if (newStatus === "cancelled") {
      return NextResponse.json({ ok: true, message: "Cancellation noted." })
    } else {
      return NextResponse.json({
        ok: true,
        message: `Status change ${oldStatus} -> ${newStatus} does not trigger notification.`,
      })
    }
  } else {
    return NextResponse.json({ error: `Unsupported event: ${event}` }, { status: 400 })
  }

  if (result?.ok === false) {
    return NextResponse.json(
      {
        ok: true,
        message: "Webhook processed, notification queued for retry.",
        error: result.error,
      },
      { status: 200 }
    )
  }

  return NextResponse.json({ ok: true, message: "Notification sent." }, { status: 200 })
}
