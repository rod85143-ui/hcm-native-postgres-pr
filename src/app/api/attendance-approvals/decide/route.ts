import { NextResponse } from "next/server"
import { getServiceClient, queryOne, execute } from "@/lib/db"
import { getSessionEmployee } from "@/lib/session-employee"
import { canDecideForEmployee } from "@/lib/authorization"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * POST /api/attendance-approvals/decide
 * Body: { id: uuid, decision: "approved" | "rejected" }
 *
 * 1. The decision UPDATE runs under the caller's own session, so RLS
 *    (`attendance_adjustments_update_decider`) authorises it: HR admin or
 *    the employee's reporting line — never the requester themselves.
 * 2. When APPROVED, the requested values are applied to attendance_daily
 *    via the service client. Every change lands in the
 *    immutable audit trail via the log_row_changes() triggers.
 */
export async function POST(request: Request) {
  const { employeeId, role, error, status } = await getSessionEmployee()
  if (error) {
    return NextResponse.json({ error }, { status: status ?? 503 })
  }
  if (!employeeId) {
    return NextResponse.json({ error: "Employee mapping required." }, { status: 403 })
  }
  if (role !== "manager" && role !== "hr_admin" && role !== "super_admin") {
    return NextResponse.json({ error: "Attendance-approval permission required." }, { status: 403 })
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

  const { id, decision } = body as { id?: unknown; decision?: unknown }
  if (typeof id !== "string" || !UUID.test(id) || (decision !== "approved" && decision !== "rejected")) {
    return NextResponse.json(
      { error: 'Provide `id` (uuid) and `decision` ("approved" | "rejected").' },
      { status: 400 },
    )
  }

  const client = await getServiceClient()
  try {
    // 1. Load the attendance adjustment row under the caller's session
    const row = await queryOne<{
      id: string
      employee_id: string
      work_date: string
      requested_first_in: string | null
      requested_last_out: string | null
      requested_minutes_worked: number | null
      requested_status: string
      status: string
    }>(
      `SELECT * FROM public.attendance_adjustments WHERE id = $1`,
      [id],
    )
    if (!row) {
      return NextResponse.json(
        { error: "Request not found." },
        { status: 404 },
      )
    }

    // 2. Authorize via canDecideForEmployee (reads app.current_employee_id from session context)
    const authorization = await canDecideForEmployee(
      employeeId,
      role,
      row.employee_id,
    )
    if (authorization.error) {
      return NextResponse.json({ error: authorization.error }, { status: 503 })
    }
    if (!authorization.allowed) {
      return NextResponse.json({ error: "Attendance-approval permission required." }, { status: 403 })
    }
    if (row.status !== "pending") {
      return NextResponse.json(
        { error: `Already ${row.status} — only pending requests can be decided.` },
        { status: 409 },
      )
    }

    // 3. Record the decision
    const now = new Date().toISOString()
    const updated = await queryOne<{ id: string }>(
      `UPDATE public.attendance_adjustments
       SET status = $1, decided_by = $2, decided_at = $3, updated_at = $3
       WHERE id = $4
       RETURNING id`,
      [decision, employeeId, now, id],
    )
    if (!updated) {
      return NextResponse.json(
        { error: "The request changed or is no longer authorized." },
        { status: 409 },
      )
    }

    // 4. Apply the approved regularisation to attendance_daily (service client)
    if (decision === "approved") {
      await execute(
        `INSERT INTO public.attendance_daily
          (employee_id, work_date, first_in, last_out, minutes_worked, status, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (employee_id, work_date)
         DO UPDATE SET
           first_in = EXCLUDED.first_in,
           last_out = EXCLUDED.last_out,
           minutes_worked = EXCLUDED.minutes_worked,
           status = EXCLUDED.status,
           updated_at = EXCLUDED.updated_at`,
        [
          row.employee_id,
          row.work_date,
          row.requested_first_in,
          row.requested_last_out,
          row.requested_minutes_worked,
          row.requested_status,
          now,
        ],
      )
    }

    return NextResponse.json({
      ok: true,
      message:
        decision === "approved"
          ? "Approved — attendance_daily updated and the audit trigger recorded the diff."
          : "Rejected — the decision is recorded in the audit trail.",
    })
  } finally {
    client.release()
  }
}
