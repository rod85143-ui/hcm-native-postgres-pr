import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"
import { canDecideForEmployee } from "@/lib/authorization"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * POST /api/leave-requests/decide
 * Body: { id: uuid, decision: "approved" | "rejected" }
 *
 * The SECURITY DEFINER RPC applies the same authorization as
 * `leave_requests_update_decider` and atomically records the decision and its
 * balance change. Audit triggers retain the caller's auth.uid().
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
    return NextResponse.json({ error: "Leave-approval permission required." }, { status: 403 })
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

  const { data: row, error: fetchError } = await supabase
    .from("leave_requests")
    .select("*")
    .eq("id", id)
    .maybeSingle()
  if (fetchError) {
    return NextResponse.json(
      { error: `Unable to load leave request: ${fetchError.message}` },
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
    return NextResponse.json({ error: "Leave-approval permission required." }, { status: 403 })
  }
  if (row.status !== "pending") {
    return NextResponse.json(
      { error: `Already ${row.status} — only pending requests can be decided.` },
      { status: 409 },
    )
  }

  const { error: decisionError } = await supabase.rpc("decide_leave_request", {
    p_request_id: id,
    p_decision: decision,
  })
  if (decisionError) {
    if (decisionError.code === "42501") {
      return NextResponse.json(
        { error: "Decision rejected by RLS." },
        { status: 403 },
      )
    }
    if (decisionError.code === "P0002") {
      return NextResponse.json(
        { error: "Request not found or not visible under RLS." },
        { status: 404 },
      )
    }
    if (decisionError.code === "55000" || decisionError.code === "23514") {
      return NextResponse.json(
        { error: decisionError.message },
        { status: 409 },
      )
    }
    return NextResponse.json(
      { error: `Unable to record the leave decision: ${decisionError.message}` },
      { status: 500 },
    )
  }

  return NextResponse.json({
    ok: true,
    message:
      decision === "approved"
        ? "Approved. The leave balance was updated."
        : "Rejected — the decision is recorded in the audit trail.",
  })
}
