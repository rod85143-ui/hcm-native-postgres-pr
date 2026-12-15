import { NextResponse } from "next/server"
import { getServiceSupabaseClient } from "@/lib/supabase/server"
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
 *    via the service-role client (its write policy is HR-admin only; the
 *    approval above is the authorising event). Every change lands in the
 *    immutable audit trail via the log_row_changes() triggers.
 */
export async function POST(request: Request) {
  const { supabase, employeeId, role, error, status } = await getSessionEmployee()
  if (!supabase) {
    return NextResponse.json({ error }, { status: status ?? 503 })
  }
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

  const service = decision === "approved" ? getServiceSupabaseClient() : null
  if (decision === "approved" && !service) {
    return NextResponse.json(
      {
        error:
          "SUPABASE_SERVICE_ROLE_KEY is not configured. The approval was not changed.",
      },
      { status: 500 },
    )
  }

  const { data: row, error: fetchError } = await supabase
    .from("attendance_adjustments")
    .select("*")
    .eq("id", id)
    .maybeSingle()
  if (fetchError) {
    return NextResponse.json(
      { error: `Unable to load attendance request: ${fetchError.message}` },
      { status: 500 },
    )
  }
  if (!row) {
    return NextResponse.json(
      { error: "Request not found." },
      { status: 404 },
    )
  }
  const authorization = await canDecideForEmployee(
    supabase,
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

  const now = new Date().toISOString()
  const { data: updated, error: updateError } = await supabase
    .from("attendance_adjustments")
    .update({
      status: decision,
      decided_by: employeeId,
      decided_at: now,
      updated_at: now,
    })
    .eq("id", id)
    .select("id")
    .maybeSingle()
  if (updateError) {
    return NextResponse.json(
      {
        error:
          updateError.code === "42501"
            ? "Decision rejected by database authorization."
            : `Unable to record the decision: ${updateError.message}`,
      },
      { status: updateError.code === "42501" ? 403 : 500 },
    )
  }
  if (!updated) {
    return NextResponse.json(
      { error: "The request changed or is no longer authorized." },
      { status: 409 },
    )
  }

  // Apply the approved regularisation to attendance_daily (service role —
  // the approval above is the authorising event; the audit trigger on both
  // tables records the full before/after diff).
  if (decision === "approved" && service) {
    const { error: applyError } = await service
      .from("attendance_daily")
      .upsert(
        {
          employee_id: row.employee_id,
          work_date: row.work_date,
          first_in: row.requested_first_in,
          last_out: row.requested_last_out,
          minutes_worked: row.requested_minutes_worked,
          status: row.requested_status,
        },
        { onConflict: "employee_id,work_date" },
      )
    if (applyError) {
      return NextResponse.json(
        {
          error: `Decision recorded, but applying it to attendance_daily failed: ${applyError.message}`,
          decisionRecorded: true,
        },
        { status: 500 },
      )
    }
  }

  return NextResponse.json({
    ok: true,
    message:
      decision === "approved"
        ? "Approved — attendance_daily updated and the audit trigger recorded the diff."
        : "Rejected — the decision is recorded in the audit trail.",
  })
}
