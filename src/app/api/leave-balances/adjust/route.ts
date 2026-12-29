import { NextResponse } from "next/server"
import { getHrAdminAccess } from "@/lib/hr-admin"
import { getServiceClient, queryOne, execute } from "@/lib/db"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * POST /api/leave-balances/adjust
 * Body: { id: uuid, delta: number, reason?: string }
 *
 * HR-admin leave balance correction. RLS (`leave_balances_write_hr_admin`)
 * rejects non-HR sessions; the AFTER-UPDATE trigger `log_row_changes()`
 * snapshots the before/after row into immutable `audit_logs`.
 */
export async function POST(request: Request) {
  const access = await getHrAdminAccess()
  if (access.error) {
    return NextResponse.json({ error: access.error }, { status: access.status ?? 503 })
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

  const { id, delta, reason } = body as {
    id?: unknown
    delta?: unknown
    reason?: unknown
  }
  if (
    typeof id !== "string" ||
    !UUID.test(id) ||
    typeof delta !== "number" ||
    !Number.isFinite(delta) ||
    delta === 0 ||
    (reason !== undefined && (typeof reason !== "string" || reason.length > 500))
  ) {
    return NextResponse.json(
      { error: "Provide a valid `id`, a non-zero numeric `delta`, and an optional reason up to 500 characters." },
      { status: 400 },
    )
  }

  const client = await getServiceClient()
  try {
    const balance = await queryOne<{
      id: string
      used_days: number
      entitled_days: number
      carried_over_days: number
    }>(
      `SELECT id, used_days, entitled_days, carried_over_days
       FROM public.leave_balances
       WHERE id = $1`,
      [id],
    )
    if (!balance) {
      return NextResponse.json(
        { error: "Balance not found." },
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

    await execute(
      `UPDATE public.leave_balances
       SET used_days = $1, updated_at = $2
       WHERE id = $3`,
      [newUsed, new Date().toISOString(), id],
    )

    return NextResponse.json({
      ok: true,
      message: `Adjusted used_days ${Number(balance.used_days)} → ${newUsed}${
        typeof reason === "string" && reason.trim() ? ` (${reason.trim()})` : ""
      }. The audit trigger recorded the before/after diff.`,
    })
  } finally {
    client.release()
  }
}
