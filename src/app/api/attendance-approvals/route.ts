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

  const { work_date, requested_status, reason, first_in, last_out, minutes } = body as {
    work_date?: unknown
    requested_status?: unknown
    reason?: unknown
    first_in?: unknown
    last_out?: unknown
    minutes?: unknown
  }
  const ALLOWED = new Set(["present", "remote", "late", "on_leave", "absent"])
  if (
    typeof work_date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(work_date) ||
    Number.isNaN(Date.parse(`${work_date}T00:00:00Z`)) ||
    new Date(`${work_date}T00:00:00Z`).toISOString().slice(0, 10) !== work_date
  ) {
    return NextResponse.json({ error: "Provide `work_date` (YYYY-MM-DD)." }, { status: 400 })
  }
  if (typeof requested_status !== "string" || !ALLOWED.has(requested_status)) {
    return NextResponse.json(
      { error: "`requested_status` must be one of present, remote, late, on_leave, absent." },
      { status: 400 },
    )
  }
  if (typeof reason !== "string" || !reason.trim() || reason.trim().length > 1000) {
    return NextResponse.json({ error: "A reason between 1 and 1000 characters is required." }, { status: 400 })
  }
  const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/
  if (
    (first_in !== undefined && first_in !== null && first_in !== "" &&
      (typeof first_in !== "string" || !timePattern.test(first_in))) ||
    (last_out !== undefined && last_out !== null && last_out !== "" &&
      (typeof last_out !== "string" || !timePattern.test(last_out))) ||
    (minutes !== undefined && minutes !== null &&
      (typeof minutes !== "number" || !Number.isSafeInteger(minutes) || minutes < 0 || minutes > 1440))
  ) {
    return NextResponse.json({ error: "Time or minutes value is invalid." }, { status: 400 })
  }

  // Current status for that day (visible under RLS; null when no record).
  const { data: day, error: dayError } = await supabase
    .from("attendance_daily")
    .select("status")
    .eq("employee_id", employeeId)
    .eq("work_date", work_date)
    .maybeSingle()
  if (dayError) {
    return NextResponse.json(
      { error: `Unable to load attendance record: ${dayError.message}` },
      { status: 500 },
    )
  }

  const { error: insertError } = await supabase.from("attendance_adjustments").insert({
    employee_id: employeeId,
    work_date,
    current_status: day?.status ?? null,
    requested_status,
    requested_first_in: typeof first_in === "string" && first_in ? first_in : null,
    requested_last_out: typeof last_out === "string" && last_out ? last_out : null,
    requested_minutes_worked:
      typeof minutes === "number" && minutes >= 0 ? Math.round(minutes) : null,
    reason: reason.trim(),
  })

  if (insertError) {
    const status =
      insertError.code === "23505" ? 409 :
      insertError.code === "42501" ? 403 : 500
    return NextResponse.json(
      {
        error:
          insertError.code === "23505"
            ? "You already have a pending regularisation request for that day."
            : insertError.code === "42501"
              ? "Request rejected by database authorization."
              : `Unable to create regularisation request: ${insertError.message}`,
      },
      { status },
    )
  }

  return NextResponse.json({
    ok: true,
    message: "Regularisation request submitted for approval.",
  })
}
