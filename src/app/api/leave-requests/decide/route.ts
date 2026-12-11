import { NextResponse } from "next/server"
import { getServiceSupabaseClient } from "@/lib/supabase/server"
import { getSessionEmployee } from "@/lib/session-employee"

/**
 * POST /api/leave-requests/decide
 * Body: { id: uuid, decision: "approved" | "rejected" }
 *
 * The UPDATE runs under the caller's own session, so RLS
 * (`leave_requests_update_decider`) authorises the decision: the employee's
 * reporting line, excluding the requester, or an HR admin. On approval the
 * employee's leave balance is moved from pending to used (service role — the
 * approval above is the authorising event); every write is audited by triggers.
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

  const now = new Date().toISOString()
  const { error: updateError } = await supabase
    .from("leave_requests")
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

  // Approved → move the days from pending to used on the matching balance
  // (best-effort; the constraint keeps used_days within entitlement).
  let balanceNote: string | undefined
  if (decision === "approved") {
    const service = getServiceSupabaseClient()
    if (service) {
      const year = Number(row.start_date.slice(0, 4))
      const { data: balance } = await service
        .from("leave_balances")
        .select("id, entitled_days, carried_over_days, used_days, pending_days")
        .eq("employee_id", row.employee_id)
        .eq("leave_type_id", row.leave_type_id)
        .eq("year", year)
        .maybeSingle()

      if (balance) {
        const days = Number(row.days_requested)
        const maxUsed = Number(balance.entitled_days) + Number(balance.carried_over_days)
        const newUsed = Math.min(maxUsed, Number(balance.used_days) + days)
        const newPending = Math.max(0, Number(balance.pending_days) - days)
        const { error: balError } = await service
          .from("leave_balances")
          .update({ used_days: newUsed, pending_days: newPending, updated_at: now })
          .eq("id", balance.id)
        balanceNote = balError
          ? `Balance update failed: ${balError.message}`
          : `Balance updated: used ${Number(balance.used_days)} → ${newUsed} day(s).`
      } else {
        balanceNote = "No matching leave balance row found for this type/year."
      }
    }
  }

  return NextResponse.json({
    ok: true,
    message:
      decision === "approved"
        ? `Approved.${balanceNote ? ` ${balanceNote}` : ""}`
        : "Rejected — the decision is recorded in the audit trail.",
  })
}
