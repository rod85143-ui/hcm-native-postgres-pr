import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"
import { getServiceClient, queryOne } from "@/lib/db"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * GET /api/payroll/[id]/status
 *
 * Returns the current status of a payroll run (job).
 * Only HR admin / finance_admin can view.
 */
export async function GET(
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

  const client = await getServiceClient()
  try {
    const result = await queryOne<{
      job_id: string
      status: string
      run_name: string
      pay_period_from: string
      pay_period_to: string
      pay_date: string
      total_gross: number
      total_deductions: number
      total_net: number
      created_at: string
      updated_at: string
      locked_at: string | null
      disbursed_at: string | null
    }>(
      `SELECT * FROM public.get_job_status($1::uuid)`,
      [id],
    )

    if (!result) {
      return NextResponse.json({ error: "Payroll run not found." }, { status: 404 })
    }

    return NextResponse.json({
      ok: true,
      job: result,
    }, { status: 200 })
  } catch (err: any) {
    client.release()
    if (err?.code === "42501") {
      return NextResponse.json({ error: err.message }, { status: 403 })
    }
    return NextResponse.json(
      { error: `Failed to get job status: ${err?.message}` },
      { status: 500 },
    )
  } finally {
    client.release()
  }
}
