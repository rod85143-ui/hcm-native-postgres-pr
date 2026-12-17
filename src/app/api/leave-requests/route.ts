import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * POST /api/leave-requests
 * Body: { leave_type_id: uuid, start_date: "YYYY-MM-DD", end_date: "YYYY-MM-DD", reason?: string }
 *
 * Submits a leave request for the current employee.
 * The SECURITY DEFINER RPC validates balance, prevents overlaps,
 * calculates working days (excl. weekends/holidays), and reserves pending_days.
 * Audit triggers record the insertion.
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

  const { leave_type_id, start_date, end_date, reason } = body as {
    leave_type_id?: unknown
    start_date?: unknown
    end_date?: unknown
    reason?: unknown
  }

  if (typeof leave_type_id !== "string" || !UUID.test(leave_type_id)) {
    return NextResponse.json(
      { error: "Provide `leave_type_id` (uuid)." },
      { status: 400 },
    )
  }

  if (
    typeof start_date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(start_date) ||
    Number.isNaN(Date.parse(`${start_date}T00:00:00Z`)) ||
    new Date(`${start_date}T00:00:00Z`).toISOString().slice(0, 10) !== start_date
  ) {
    return NextResponse.json({ error: "Provide `start_date` (YYYY-MM-DD)." }, { status: 400 })
  }

  if (
    typeof end_date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(end_date) ||
    Number.isNaN(Date.parse(`${end_date}T00:00:00Z`)) ||
    new Date(`${end_date}T00:00:00Z`).toISOString().slice(0, 10) !== end_date
  ) {
    return NextResponse.json({ error: "Provide `end_date` (YYYY-MM-DD)." }, { status: 400 })
  }

  if (reason !== undefined && reason !== null && reason !== "" && typeof reason !== "string") {
    return NextResponse.json({ error: "`reason` must be a string if provided." }, { status: 400 })
  }
  if (typeof reason === "string" && reason.length > 2000) {
    return NextResponse.json({ error: "Reason must not exceed 2000 characters." }, { status: 400 })
  }

  const { data: requestId, error: rpcError } = await supabase.rpc("submit_leave_request", {
    p_leave_type_id: leave_type_id,
    p_start_date: start_date,
    p_end_date: end_date,
    p_reason: reason?.trim() ?? null,
  })

  if (rpcError) {
    if (rpcError.code === "42501") {
      return NextResponse.json({ error: "Authentication required." }, { status: 403 })
    }
    if (rpcError.code === "22023") {
      return NextResponse.json({ error: rpcError.message }, { status: 400 })
    }
    if (rpcError.code === "23514") {
      return NextResponse.json({ error: rpcError.message }, { status: 409 })
    }
    if (rpcError.code === "55000") {
      return NextResponse.json({ error: rpcError.message }, { status: 409 })
    }
    return NextResponse.json(
      { error: `Unable to submit leave request: ${rpcError.message}` },
      { status: 500 },
    )
  }

  return NextResponse.json({
    ok: true,
    request_id: requestId,
    message: "Leave request submitted for approval.",
  }, { status: 201 })
}