import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"
import { getServiceClient, query } from "@/lib/db"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * GET /api/payroll/[current_id]/variance/[prev_id]
 *
 * Returns month-over-month variance between two payroll runs.
 * Only HR admin / finance_admin can view.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ current_id: string; prev_id: string }> },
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

  const { current_id, prev_id } = await params
  if (
    typeof current_id !== "string" ||
    !UUID.test(current_id)
  ) {
    return NextResponse.json({ error: "Provide `current_id` (uuid)." }, { status: 400 })
  }
  if (
    typeof prev_id !== "string" ||
    !UUID.test(prev_id)
  ) {
    return NextResponse.json({ error: "Provide `prev_id` (uuid)." }, { status: 400 })
  }

  const client = await getServiceClient()
  try {
    const variances = await query<{
      employee_id: string
      employee_code: string
      first_name: string
      last_name: string
      current_gross: number
      current_net: number
      prev_gross: number
      prev_net: number
      gross_delta: number
      net_delta: number
      gross_delta_percent: number | null
      net_delta_percent: number | null
    }>(
      `SELECT * FROM public.get_mom_variance($1::uuid, $2::uuid)`,
      [current_id, prev_id],
    )

    return NextResponse.json({
      ok: true,
      variances,
      count: variances.length,
    }, { status: 200 })
  } catch (err: any) {
    client.release()
    if (err?.code === "42501") {
      return NextResponse.json({ error: err.message }, { status: 403 })
    }
    return NextResponse.json(
      { error: `Failed to get MoM variance: ${err?.message}` },
      { status: 500 },
    )
  } finally {
    client.release()
  }
}
