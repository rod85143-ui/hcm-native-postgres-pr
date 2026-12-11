import { NextResponse } from "next/server"
import { createServerSupabaseClient } from "@/lib/supabase/server"

/**
 * POST /api/leave-balances/adjust
 * Body: { id: uuid, delta: number, reason?: string }
 *
 * HR-admin leave balance correction. RLS (`leave_balances_write_hr_admin`)
 * rejects non-HR sessions; the AFTER-UPDATE trigger `log_row_changes()`
 * snapshots the before/after row into immutable `audit_logs` with
 * `changed_by = auth.uid()` (HCM-T9 acceptance).
 */
export async function POST(request: Request) {
  const supabase = await createServerSupabaseClient()
  if (!supabase) {
    return NextResponse.json({ error: "Supabase is not configured." }, { status: 500 })
  }

  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json(
      { error: "Sign in required — demo mode has no live balances." },
      { status: 401 },
    )
  }

  let body: { id?: string; delta?: number; reason?: string }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  const { id, delta, reason } = body
  if (!id || typeof delta !== "number" || !Number.isFinite(delta) || delta === 0) {
    return NextResponse.json(
      { error: "Provide `id` (uuid) and a non-zero numeric `delta` (days)." },
      { status: 400 },
    )
  }

  const { data: balance, error: fetchError } = await supabase
    .from("leave_balances")
    .select("*")
    .eq("id", id)
    .maybeSingle()
  if (fetchError || !balance) {
    return NextResponse.json(
      { error: "Balance not found or not visible under RLS (HR admin only)." },
      { status: 404 },
    )
  }

  const newUsed = Number(balance.used_days) + delta
  const maxUsed = Number(balance.entitled_days) + Number(balance.carried_over_days)
  if (newUsed < 0 || newUsed > maxUsed) {
    return NextResponse.json(
      { error: `delta out of range: used_days must stay within 0 … ${maxUsed}.` },
      { status: 422 },
    )
  }

  const { error: updateError } = await supabase
    .from("leave_balances")
    .update({ used_days: newUsed, updated_at: new Date().toISOString() })
    .eq("id", id)
  if (updateError) {
    return NextResponse.json(
      { error: `Update rejected: ${updateError.message}` },
      { status: 403 },
    )
  }

  return NextResponse.json({
    ok: true,
    message: `Adjusted used_days ${Number(balance.used_days)} → ${newUsed}${
      reason ? ` (${reason})` : ""
    }. The audit trigger recorded the before/after diff.`,
  })
}
