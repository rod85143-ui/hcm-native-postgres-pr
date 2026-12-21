import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"
import {
  notifyLeaveSubmitted,
  notifyLeaveApproved,
  notifyLeaveRejected,
} from "@/lib/notifications"
import { getServiceSupabaseClient } from "@/lib/supabase/server"

/**
 * POST /api/notifications/send
 *
 * Internal API endpoint for sending leave notifications directly from
 * application code (fallback when Supabase Database Webhooks are not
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
 * - Uses service-role Supabase client for authoritative data reads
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
  const { supabase, employeeId, error, status } = await getSessionEmployee()
  if (!supabase) {
    return NextResponse.json({ error }, { status: status ?? 503 })
  }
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

  const serviceSupabase = getServiceSupabaseClient()
  if (!serviceSupabase) {
    return NextResponse.json({ error: "Service client unavailable." }, { status: 503 })
  }

  // Fetch the leave request authoritatively
  const { data: leaveReq, error: reqError } = await serviceSupabase
    .from("leave_requests")
    .select(
      "*, leave_types(name, code), employees!employee_id(first_name, last_name, work_email)"
    )
    .eq("id", request_id)
    .maybeSingle()

  if (reqError || !leaveReq) {
    return NextResponse.json({ error: "Leave request not found." }, { status: 404 })
  }

  const req = leaveReq as LeaveRequestRow
  const employeeName = `${req.employees?.first_name ?? ""} ${req.employees?.last_name ?? ""}`.trim() || "Employee"
  const employeeEmail = req.employees?.work_email || ""
  const leaveTypeName = req.leave_types?.name || "Leave"
  const leaveTypeCode = req.leave_types?.code || "UNKNOWN"
  const daysRequested = Number(req.days_requested)
  const reason = req.reason || undefined

  // Resolve manager for new submissions
  let managerEmail: string | null = null
  if (event === "leave_request_submitted") {
    if (req.employees?.manager_id) {
      const { data: manager } = await serviceSupabase
        .from("employees")
        .select("first_name, last_name, work_email")
        .eq("id", req.employees.manager_id)
        .maybeSingle()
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
      startDate: req.start_date!,
      endDate: req.end_date,
      daysRequested,
      reason,
      managerEmail,
    })
  } else if (event === "leave_request_approved") {
    const year = new Date(req.start_date).getFullYear()
    const { data: balance } = await serviceSupabase
      .from("leave_balances")
      .select("entitled_days, carried_over_days, used_days, pending_days")
      .eq("employee_id", req.employee_id)
      .eq("leave_type_id", req.leave_type_id)
      .eq("year", year)
      .maybeSingle()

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
      startDate: req.start_date!,
      endDate: req.end_date,
      daysRequested,
      decidedBy: req.decided_by || undefined,
      decidedAt: req.decided_at || undefined,
      availableDays,
    })
  } else if (event === "leave_request_rejected") {
    const year = new Date(req.start_date).getFullYear()
    const { data: balance } = await serviceSupabase
      .from("leave_balances")
      .select("entitled_days, carried_over_days, used_days, pending_days")
      .eq("employee_id", req.employee_id)
      .eq("leave_type_id", req.leave_type_id)
      .eq("year", year)
      .maybeSingle()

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
      startDate: req.start_date!,
      endDate: req.end_date,
      daysRequested,
      reason,
      decidedBy: req.decided_by || undefined,
      decidedAt: req.decided_at || undefined,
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
}
