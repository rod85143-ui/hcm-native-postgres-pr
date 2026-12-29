import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"
import { canDecideForEmployee } from "@/lib/authorization"
import { createNotification } from "@/lib/notifications-inbox"
import { getServiceClient, queryOne, execute } from "@/lib/db"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

interface LeaveDecisionBody {
  id: string
  decision: "approved" | "rejected"
}

export async function POST(request: Request): Promise<Response> {
  const { employeeId, role, error, status } = await getSessionEmployee()
  if (error) {
    return NextResponse.json({ error }, { status: status ?? 503 })
  }
  if (!employeeId) {
    return NextResponse.json({ error: "Employee mapping required." }, { status: 403 })
  }
  if (role !== "manager" && role !== "hr_admin" && role !== "super_admin") {
    return NextResponse.json({ error: "Leave-approval permission required." }, { status: 403 })
  }

  const body = await request.json()
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400 })
  }

  const { id, decision } = body as LeaveDecisionBody
  if (typeof id !== "string" || !UUID.test(id) || (decision !== "approved" && decision !== "rejected")) {
    return NextResponse.json(
      { error: 'Provide `id` (uuid) and `decision` ("approved" | "rejected").' },
      { status: 400 },
    )
  }

  const client = await getServiceClient()
  try {
    const row = await queryOne<{
      id: string
      employee_id: string
      start_date: string
      end_date: string
      days_requested: number
      status: string
      leave_types?: { name: string; code: string } | null
    }>(
      `SELECT lr.id, lr.employee_id, lr.start_date, lr.end_date, lr.days_requested,
               lr.status,
               lt.name AS leave_types_name, lt.code AS leave_types_code
       FROM public.leave_requests lr
       LEFT JOIN public.leave_types lt ON lt.id = lr.leave_type_id
       WHERE lr.id = $1`,
      [id],
    )
    if (!row) {
      return NextResponse.json({ error: "Request not found." }, { status: 404 })
    }
    const authorization = await canDecideForEmployee(
      employeeId,
      role,
      row.employee_id,
    )
    if (authorization.error) {
      return NextResponse.json({ error: authorization.error }, { status: 503 })
    }
    if (!authorization.allowed) {
      return NextResponse.json({ error: "Leave-approval permission required." }, { status: 403 })
    }
    if (row.status !== "pending") {
      return NextResponse.json(
        { error: `Already ${row.status} — only pending requests can be decided.` },
        { status: 409 },
      )
    }

    const rpcName = decision === "approved" ? "approve_leave_request" : "reject_leave_request"
    const rpcResult = await queryOne<{ result: { success: boolean; error_code?: string; error_message?: string } | null }>(
      `SELECT public.${rpcName}($1::uuid) AS result`,
      [id],
    )
    if (!rpcResult || !rpcResult.result?.success) {
      const errorCode = rpcResult?.result?.error_code
      const errorMessage = rpcResult?.result?.error_message || "Unknown error"
      if (errorCode === "42501") {
        return NextResponse.json({ error: "Decision rejected by RLS." }, { status: 403 })
      }
      if (errorCode === "P0002") {
        return NextResponse.json({ error: "Request not found or not visible under RLS." }, { status: 404 })
      }
      if (errorCode === "55000" || errorCode === "23514") {
        return NextResponse.json({ error: errorMessage }, { status: 409 })
      }
      return NextResponse.json(
        { error: `Unable to record the leave decision: ${errorMessage}` },
        { status: 500 },
      )
    }

    // --- In-app notification: inform the requester of the decision -------------
    // Fire-and-forget: do not block the response if notification creation fails.
    void (async () => {
      try {
        const isApproved = decision === "approved"
        const category = isApproved ? "leave_approval" : "leave_rejection"
        const eventType = isApproved ? "leave_request_approved" : "leave_request_rejected"
        const title = isApproved ? "Leave Request Approved" : "Leave Request Not Approved"
        const message = isApproved
          ? `Your ${row.leave_types?.name ?? "leave"} request from ${row.start_date} to ${row.end_date} (${row.days_requested} day${row.days_requested !== 1 ? "s" : ""}) has been approved.`
          : `Your ${row.leave_types?.name ?? "leave"} request from ${row.start_date} to ${row.end_date} (${row.days_requested} day${row.days_requested !== 1 ? "s" : ""}) could not be approved at this time.`

        await createNotification({
          employeeId: row.employee_id,
          title,
          message,
          category,
          eventType,
          sourceRecordId: id,
          sourceTable: "leave_requests",
          destinationRoute: "/leave",
          dedupKey: `${eventType}:${id}:${row.employee_id}`,
        })
      } catch {
        // Notification creation failure must not fail the leave decision.
      }
    })()

    return NextResponse.json({
      ok: true,
      message: decision === "approved"
        ? "Approved. The leave balance was updated."
        : "Rejected — the decision is recorded in the audit trail.",
    })
  } finally {
    client.release()
  }
}
