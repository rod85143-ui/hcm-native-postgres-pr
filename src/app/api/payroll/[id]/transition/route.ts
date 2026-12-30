import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"
import { getServiceClient, queryOne } from "@/lib/db"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * POST /api/payroll/[id]/transition
 * Body: { new_status: "in_review" | "locked" | "disbursed" }
 *
 * Transitions a payroll run status through valid states:
 *   draft → in_review → locked
 * Only HR admin / finance_admin can transition.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { employeeId, role, error, status } = await getSessionEmployee()
  if (error) {
    return NextResponse.json({ error }, { status: status ?? 503 })
  }
  if (!employeeId) {
    return NextResponse.json({ error: "Employee mapping required." }, { status: 403 })
  }
  if (role !== "hr_admin" && role !== "super_admin" && role !== "finance_admin") {
    return NextResponse.json(
      { error: "Payroll admin access required." },
      { status: 403 },
    )
  }

  const { id } = await params
  if (typeof id !== "string" || !UUID.test(id)) {
    return NextResponse.json({ error: "Provide `id` (uuid)." }, { status: 400 })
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

  const { new_status } = body as { new_status?: unknown }
  if (
    typeof new_status !== "string" ||
    !["in_review", "locked", "disbursed"].includes(new_status)
  ) {
    return NextResponse.json(
      { error: "Provide `new_status` (in_review | locked | disbursed)." },
      { status: 400 },
    )
  }

  const client = await getServiceClient()
  try {
    const result = await queryOne<{ transition_payroll_status: string }>(
      `SELECT public.transition_payroll_status($1::uuid, $2::text) AS transition_payroll_status`,
      [id, new_status],
    )

    if (!result || !result.transition_payroll_status) {
      return NextResponse.json(
        { error: "Failed to transition payroll status." },
        { status: 500 },
      )
    }

    return NextResponse.json({
      ok: true,
      run_id: id,
      new_status: result.transition_payroll_status,
      message: `Payroll run status transitioned to ${result.transition_payroll_status}.`,
    }, { status: 200 })
  } catch (err: any) {
    client.release()
    if (err?.code === "42501") {
      return NextResponse.json({ error: err.message }, { status: 403 })
    }
    return NextResponse.json(
      { error: `Failed to transition payroll status: ${err?.message}` },
      { status: 500 },
    )
  } finally {
    client.release()
  }
}
