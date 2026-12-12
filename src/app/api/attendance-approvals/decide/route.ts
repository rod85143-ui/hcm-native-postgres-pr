import { NextResponse } from "next/server"
import { getServiceSupabaseClient } from "@/lib/supabase/server"
import { getSessionEmployee } from "@/lib/session-employee"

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
  const { supabase, employeeId } = await getSessionEmployee()
  if (!supabase) {
    return NextResponse.json({ error: "Supabase is not configured." }, { status: 500 })
  }
  if (!employeeId) {
    return NextResponse.json(
      { error: "Sign in required — demo mode has no live workflow." },
      { status: 401 },
    )
  }

  let body: { id?: string; decision?: string }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  const { id, decision } = body
  if (!id || (decision !== "approved" && decision !== "rejected")) {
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
  if (fetchError || !row) {
    return NextResponse.json(
      { error: "Request not found or not visible under RLS." },
      { status: 404 },
    )
  }
  if (row.status !== "pending") {
    return NextResponse.json(
      { error: `Already ${row.status} — only pending requests can be decided.` },
      { status: 409 },
    )
  }

  const now = new Date().toISOString()
  const { error: updateError } = await supabase
    .from("attendance_adjustments")
    .update({
      status: decision,
      decided_by: employeeId,
      decided_at: now,
      updated_at: now,
    })
    .eq("id", id)
  if (updateError) {
    return NextResponse.json(
      { error: `Decision rejected by RLS: ${updateError.message}` },
      { status: 403 },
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
          ok: true,
          warning: `Decision recorded, but applying to attendance_daily failed: ${applyError.message}`,
        },
        { status: 200 },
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
