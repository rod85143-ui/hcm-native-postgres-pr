import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"
import {
  notifyLeaveSubmitted,
  notifyLeaveApproved,
  notifyLeaveRejected,
} from "@/lib/notifications"
import { getServiceClient, queryOne } from "@/lib/db"

/**
 * POST /api/notifications/send
 *
 * Internal API endpoint for sending leave notifications directly from
 * application code (fallback when Database Webhooks are not
 * available). This is called after leave_requests RPC operations succeed.
 *
 * Body (for submit):
 *   { event: "leave_request_submitted", request_id: uuid }
 *
 * Body (for approve/reject):
 *   { event: "leave_request_approved" | "leave_request_rejected", request_id: uuid }
 *
 * Security:
 * - Requires authenticated session
 * - Uses service client for authoritative data reads
 * - Idempotent via notification_log unique constraint
 */

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

interface LeaveRequestRow {
  id: string
  employee_id: string
  leave_type_id: string
  start_date: string
  end_date: string
  days_requested: number
  reason?: string
  decided_by?: string | null
  decided_at?: string | null
  employees?: {
    first_name?: string | null
    last_name?: string | null
    work_email?: string | null
    manager_id?: string | null
  } | null
  leave_types?: {
    name?: string | null
    code?: string | null
  } | null
}

interface SendNotificationResult {
  ok: boolean
  messageId?: string
  error?: string | null
}

export async function POST(request: Request): Promise<Response> {
  const { employeeId, error, status } = await getSessionEmployee()
  if (error) {
    return NextResponse.json({ error }, { status: status ?? 503 })
  }
  if (!employeeId) {
    return NextResponse.json({ error: "Employee mapping required." }, { status: 403 })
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

  const { event, request_id } = body as {
    event?: string
    request_id?: unknown
  }

  if (!event || !request_id || typeof request_id !== "string" || !UUID.test(request_id)) {
    return NextResponse.json(
      { error: "Provide `event` and `request_id` (uuid)." },
      { status: 400 }
    )
  }

  if (!["leave_request_submitted", "leave_request_approved", "leave_request_rejected"].includes(event)) {
    return NextResponse.json({ error: "Unsupported event type." }, { status: 400 })
  }

  const client = await getServiceClient()
  try {
    // Fetch the leave request authoritatively
    const leaveReq = await queryOne<LeaveRequestRow>(
      `SELECT lr.*, lt.name AS leave_types_name, lt.code AS leave_types_code,
              e.first_name AS employees_first_name,
              e.last_name AS employees_last_name,
              e.work_email AS employees_work_email,
              e.manager_id AS employees_manager_id
       FROM public.leave_requests lr
       LEFT JOIN public.leave_types lt ON lt.id = lr.leave_type_id
       LEFT JOIN public.employees e ON e.id = lr.employee_id
       WHERE lr.id = $1`,
      [request_id],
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

    // Resolve manager for new submissions
    let managerEmail: string | null = null
    if (event === "leave_request_submitted") {
      if (leaveReq.employees?.manager_id) {
        const manager = await queryOne<{ work_email: string }>(
          `SELECT work_email FROM public.employees WHERE id = $1`,
          [leaveReq.employees.manager_id],
        )
        if (manager) {
          managerEmail = manager.work_email
        }
      }
    }

    let result: SendNotificationResult = { ok: true, messageId: undefined, error: null }

    if (event === "leave_request_submitted") {
      if (!managerEmail) {
        return NextResponse.json({ error: "Manager email not found." }, { status: 404 })
      }
      result = await notifyLeaveSubmitted({
        requestId: request_id,
        employeeName,
        employeeEmail,
        leaveType: leaveTypeCode,
        leaveTypeName,
        startDate: leaveReq.start_date!,
        endDate: leaveReq.end_date,
        daysRequested,
        reason,
        managerEmail,
      })
    } else if (event === "leave_request_approved") {
      const year = new Date(leaveReq.start_date).getFullYear()
      const balance = await queryOne<{
        entitled_days: number
        carried_over_days: number
        used_days: number
        pending_days: number
      }>(
        `SELECT entitled_days, carried_over_days, used_days, pending_days
         FROM public.leave_balances
         WHERE employee_id = $1 AND leave_type_id = $2 AND year = $3`,
        [leaveReq.employee_id, leaveReq.leave_type_id, year],
      )

      let availableDays: number | undefined
      if (balance) {
        const entitled = Number(balance.entitled_days) + Number(balance.carried_over_days)
        const used = Number(balance.used_days)
        const pending = Number(balance.pending_days)
        availableDays = Math.max(0, entitled - used - pending)
      }

      result = await notifyLeaveApproved({
        requestId: request_id,
        employeeName,
        employeeEmail,
        leaveType: leaveTypeCode,
        leaveTypeName,
        startDate: leaveReq.start_date!,
        endDate: leaveReq.end_date,
        daysRequested,
        decidedBy: leaveReq.decided_by || undefined,
        decidedAt: leaveReq.decided_at || undefined,
        availableDays,
      })
    } else if (event === "leave_request_rejected") {
      const year = new Date(leaveReq.start_date).getFullYear()
      const balance = await queryOne<{
        entitled_days: number
        carried_over_days: number
        used_days: number
        pending_days: number
      }>(
        `SELECT entitled_days, carried_over_days, used_days, pending_days
         FROM public.leave_balances
         WHERE employee_id = $1 AND leave_type_id = $2 AND year = $3`,
        [leaveReq.employee_id, leaveReq.leave_type_id, year],
      )

      let availableDays: number | undefined
      if (balance) {
        const entitled = Number(balance.entitled_days) + Number(balance.carried_over_days)
        const used = Number(balance.used_days)
        const pending = Number(balance.pending_days)
        availableDays = Math.max(0, entitled - used - pending)
      }

      result = await notifyLeaveRejected({
        requestId: request_id,
        employeeName,
        employeeEmail,
        leaveType: leaveTypeCode,
        leaveTypeName,
        startDate: leaveReq.start_date!,
        endDate: leaveReq.end_date,
        daysRequested,
        reason,
        decidedBy: leaveReq.decided_by || undefined,
        decidedAt: leaveReq.decided_at || undefined,
        availableDays,
      })
    }

    if (result?.ok === false) {
      return NextResponse.json(
        { ok: true, message: "Notification queued for retry.", error: result.error },
        { status: 200 }
      )
    }

    return NextResponse.json({ ok: true, message: "Notification sent." }, { status: 200 })
  } finally {
    client.release()
  }
}
