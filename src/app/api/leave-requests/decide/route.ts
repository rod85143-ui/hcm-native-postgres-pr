import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"

/**
 * POST /api/leave-requests/decide
 * Body: { id: uuid, decision: "approved" | "rejected" }
 *
 * The SECURITY DEFINER RPC applies the same authorization as
 * `leave_requests_update_decider` and atomically records the decision and its
 * balance change. Audit triggers retain the caller's auth.uid().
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

  const { data: row, error: fetchError } = await supabase
    .from("leave_requests")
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
      { error: "Unable to record the leave decision." },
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
