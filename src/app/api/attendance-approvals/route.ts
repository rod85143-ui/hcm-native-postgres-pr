import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"

/**
 * POST /api/attendance-approvals
 * Body: { work_date, requested_status, reason, first_in?, last_out?, minutes? }
 *
 * Self-service regularisation request. The insert runs under the user's own
 * session, so the RLS policy `attendance_adjustments_insert_self` enforces
 * that the row belongs to the signed-in employee.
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

  let body: {
    work_date?: string
    requested_status?: string
    reason?: string
    first_in?: string
    last_out?: string
    minutes?: number
  }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  const { work_date, requested_status, reason, first_in, last_out, minutes } = body
  const ALLOWED = new Set(["present", "remote", "late", "on_leave", "absent"])
  if (!work_date || !/^\d{4}-\d{2}-\d{2}$/.test(work_date)) {
    return NextResponse.json({ error: "Provide `work_date` (YYYY-MM-DD)." }, { status: 400 })
  }
  if (!requested_status || !ALLOWED.has(requested_status)) {
    return NextResponse.json(
      { error: "`requested_status` must be one of present, remote, late, on_leave, absent." },
      { status: 400 },
    )
  }
  if (!reason || !reason.trim()) {
    return NextResponse.json({ error: "A reason is required." }, { status: 400 })
  }

  // Current status for that day (visible under RLS; null when no record).
  const { data: day } = await supabase
    .from("attendance_daily")
    .select("status")
    .eq("employee_id", employeeId)
    .eq("work_date", work_date)
    .maybeSingle()

  const { error } = await supabase.from("attendance_adjustments").insert({
    employee_id: employeeId,
    work_date,
    current_status: day?.status ?? null,
    requested_status,
    requested_first_in: first_in || null,
    requested_last_out: last_out || null,
    requested_minutes_worked:
      typeof minutes === "number" && minutes >= 0 ? Math.round(minutes) : null,
    reason: reason.trim(),
  })

  if (error) {
    return NextResponse.json(
      {
        error:
          error.code === "23505"
            ? "You already have a pending regularisation request for that day."
            : `Request rejected: ${error.message}`,
      },
      { status: error.code === "23505" ? 409 : 403 },
    )
  }

  return NextResponse.json({
    ok: true,
    message: "Regularisation request submitted for approval.",
  })
}
