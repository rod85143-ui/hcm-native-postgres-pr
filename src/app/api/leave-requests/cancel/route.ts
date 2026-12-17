import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * POST /api/leave-requests/cancel
 * Body: { id: uuid }
 *
 * Cancels a pending leave request owned by the authenticated employee.
 * The cancel_leave_request RPC enforces requester ownership and request
 * status restrictions inside the database — the API does not accept or
 * trust a client-supplied employee ID for ownership checks.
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

  const { id } = body as { id?: unknown }
  if (typeof id !== "string" || !UUID.test(id)) {
    return NextResponse.json(
      { error: "Provide `id` (uuid)." },
      { status: 400 },
    )
  }

  const { error: cancelError } = await supabase.rpc("cancel_leave_request", {
    p_request_id: id,
  })
  if (cancelError) {
    if (cancelError.code === "42501") {
      return NextResponse.json(
        { error: "Cancellation rejected by authorization." },
        { status: 403 },
      )
    }
    if (cancelError.code === "P0002") {
      return NextResponse.json(
        { error: "Request not found or not visible under RLS." },
        { status: 404 },
      )
    }
    if (cancelError.code === "55000") {
      return NextResponse.json(
        { error: cancelError.message },
        { status: 409 },
      )
    }
    return NextResponse.json(
      { error: `Unable to cancel leave request: ${cancelError.message}` },
      { status: 500 },
    )
  }

  return NextResponse.json({
    ok: true,
    message: "Leave request cancelled. Reserved balance has been released.",
  })
}