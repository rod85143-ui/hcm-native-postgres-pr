import { NextResponse } from "next/server"
import { getServiceSupabaseClient } from "@/lib/supabase/server"
import {
  notifyLeaveSubmitted,
  notifyLeaveApproved,
  notifyLeaveRejected,
  notifyHrEscalation,
} from "@/lib/notifications"

/**
 * POST /api/webhooks/leave-requests
 *
 * Webhook endpoint for Supabase Database Webhooks on leave_requests
 * INSERT and UPDATE events. The webhook is triggered by pg_net.http_post
 * from PostgreSQL triggers (migration 00027).
 *
 * Security:
 * - Validates the webhook signature using NOTIFICATION_WEBHOOK_SECRET
 * - Never trusts client-supplied data; re-fetches authoritative data from Supabase
 * - Uses service-role Supabase client for server-side reads (bypasses RLS)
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
 * Supabase sends the secret in the Authorization header as Bearer token.
 */
function verifyWebhookSignature(authHeader: string | null): boolean {
  if (!WEBHOOK_SECRET) return false
  if (!authHeader) return false
  return authHeader === `Bearer ${WEBHOOK_SECRET}`
}

/**
 * Resolve the manager's email for a given employee.
 */
async function resolveManagerEmail(
  supabase: ReturnType<typeof getServiceSupabaseClient>,
  employeeId: string
): Promise<{ email: string | null; name: string | null }> {
  const { data: employee } = await (supabase as any)
    .from("employees")
    .select("manager_id, first_name, last_name, work_email")
    .eq("id", employeeId)
    .maybeSingle()

  if (!employee || !employee.manager_id) {
    return { email: null, name: null }
  }

  const { data: manager } = await (supabase as any)
    .from("employees")
    .select("first_name, last_name, work_email")
    .eq("id", employee.manager_id)
    .maybeSingle()

  if (!manager) {
    return { email: null, name: null }
  }

  return {
    email: manager.work_email,
    name: `${manager.first_name} ${manager.last_name}`,
  }
}

/**
 * Resolve HR admin emails for escalation notifications.
 */
async function resolveHrAdminEmails(
  supabase: ReturnType<typeof getServiceSupabaseClient>
): Promise<Array<{ email: string; name: string }>> {
  const { data: hrAdmins } = await (supabase as any)
    .from("user_roles")
    .select(
      "employee_id, role, employees(first_name, last_name, work_email)"
    )
    .in("role", ["hr_admin", "super_admin"])

  if (!hrAdmins) return []

  return hrAdmins
    .filter(
      (ur: any) =>
        ur.employees && ur.employees.work_email && ur.role !== "super_admin"
    )
    .map((ur: any) => ({
      email: ur.employees.work_email,
      name: `${ur.employees.first_name} ${ur.employees.last_name}`,
    }))
}

/**
 * Check if a leave request exceeds the escalation threshold for its leave type.
 */
async function checkEscalationThreshold(
  supabase: ReturnType<typeof getServiceSupabaseClient>,
  leaveTypeId: string,
  departmentId: string | null,
  daysRequested: number
): Promise<boolean> {
  const { data: policy } = await (supabase as any)
    .from("leave_policies")
    .select("escalation_threshold_days")
    .eq("leave_type_id", leaveTypeId)
    .eq("department_id", departmentId)
    .maybeSingle()

  let threshold = (policy as any)?.escalation_threshold_days

  if (threshold === null || threshold === undefined) {
    const { data: defaultPolicy } = await (supabase as any)
      .from("leave_policies")
      .select("escalation_threshold_days")
      .eq("leave_type_id", leaveTypeId)
      .is("department_id", null)
      .maybeSingle()
    threshold = (defaultPolicy as any)?.escalation_threshold_days
  }

  if (threshold === null || threshold === undefined) return false
  return daysRequested > threshold
}

/**
 * Get available days for an employee/leave type/year.
 */
async function getAvailableDays(
  supabase: ReturnType<typeof getServiceSupabaseClient>,
  employeeId: string,
  leaveTypeId: string,
  year: number
): Promise<number | undefined> {
  const { data: balance } = await (supabase as any)
    .from("leave_balances")
    .select("entitled_days, carried_over_days, used_days, pending_days")
    .eq("employee_id", employeeId)
    .eq("leave_type_id", leaveTypeId)
    .eq("year", year)
    .maybeSingle()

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

  const supabase = getServiceSupabaseClient()
  if (!supabase) {
    return NextResponse.json({ error: "Supabase service client unavailable." }, { status: 503 })
  }

  // Fetch the current state of the leave request authoritatively
  const { data: leaveReq, error: reqError } = await (supabase as any)
    .from("leave_requests")
    .select(
      "*, leave_types(name, code), employees(first_name, last_name, work_email, manager_id, department_id)"
    )
    .eq("id", record_id)
    .maybeSingle()

  if (reqError || !leaveReq) {
    return NextResponse.json({ error: "Leave request not found." }, { status: 404 })
  }

  const req = leaveReq as any
  const employeeName = `${req.employees?.first_name ?? ""} ${req.employees?.last_name ?? ""}`.trim() || "Employee"
  const employeeEmail = req.employees?.work_email || ""
  const leaveTypeName = req.leave_types?.name || "Leave"
  const leaveTypeCode = req.leave_types?.code || "UNKNOWN"
  const daysRequested = Number(req.days_requested)
  const reason = req.reason || undefined

  // Resolve manager
  const manager = await resolveManagerEmail(supabase, req.employee_id)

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
        startDate: req.start_date,
        endDate: req.end_date,
        daysRequested,
        reason,
        managerEmail: manager.email,
      })
    }

    // Check escalation threshold
    const exceedsThreshold = await checkEscalationThreshold(
      supabase,
      req.leave_type_id,
      req.employees?.department_id || null,
      daysRequested
    )

    if (exceedsThreshold) {
      const hrAdmins = await resolveHrAdminEmails(supabase)
      for (const hr of hrAdmins) {
        await notifyHrEscalation({
          requestId: record_id,
          employeeName,
          employeeEmail,
          leaveType: leaveTypeCode,
          leaveTypeName,
          startDate: req.start_date,
          endDate: req.end_date,
          daysRequested,
          reason,
          hrEmail: hr.email,
          daysExceedingThreshold: daysRequested,
        })
      }
    }
  } else if (event === "UPDATE") {
    const oldStatus = (old_data as any)?.status
    const newStatus = req.status

    // Only send notifications on status transitions
    if (oldStatus === newStatus) {
      return NextResponse.json({ ok: true, message: "No status change." })
    }

    if (newStatus === "approved") {
      const year = new Date(req.start_date).getFullYear()
      const availableDays = await getAvailableDays(
        supabase,
        req.employee_id,
        req.leave_type_id,
        year
      )

      result = await notifyLeaveApproved({
        requestId: record_id,
        employeeName,
        employeeEmail,
        leaveType: leaveTypeCode,
        leaveTypeName,
        startDate: req.start_date,
        endDate: req.end_date,
        daysRequested,
        decidedBy: req.decided_by || undefined,
        decidedAt: req.decided_at || undefined,
        availableDays,
      })
    } else if (newStatus === "rejected") {
      const year = new Date(req.start_date).getFullYear()
      const availableDays = await getAvailableDays(
        supabase,
        req.employee_id,
        req.leave_type_id,
        year
      )

      result = await notifyLeaveRejected({
        requestId: record_id,
        employeeName,
        employeeEmail,
        leaveType: leaveTypeCode,
        leaveTypeName,
        startDate: req.start_date,
        endDate: req.end_date,
        daysRequested,
        reason,
        decidedBy: req.decided_by || undefined,
        decidedAt: req.decided_at || undefined,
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
