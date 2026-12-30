import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"
import { getServiceClient, queryOne } from "@/lib/db"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * POST /api/payroll/adjustments
 * Body: {
 *   payroll_run_id: uuid,
 *   employee_id: uuid,
 *   adjustment_type: "bonus" | "deduction" | "allowance" | "recovery",
 *   amount: number,
 *   reason: string,
 *   effective_date: string (YYYY-MM-DD),
 *   created_by: uuid
 * }
 *
 * Adds a one-off adjustment to a payroll run.
 * Only HR admin / finance_admin can add adjustments.
 */
export async function POST(request: Request): Promise<Response> {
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

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 })
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400 })
  }

  const {
    payroll_run_id,
    employee_id,
    adjustment_type,
    amount,
    reason,
    effective_date,
    created_by,
  } = body as {
    payroll_run_id?: unknown
    employee_id?: unknown
    adjustment_type?: unknown
    amount?: unknown
    reason?: unknown
    effective_date?: unknown
    created_by?: unknown
  }

  if (typeof payroll_run_id !== "string" || !UUID.test(payroll_run_id)) {
    return NextResponse.json({ error: "Provide `payroll_run_id` (uuid)." }, { status: 400 })
  }
  if (typeof employee_id !== "string" || !UUID.test(employee_id)) {
    return NextResponse.json({ error: "Provide `employee_id` (uuid)." }, { status: 400 })
  }
  if (
    typeof adjustment_type !== "string" ||
    !["bonus", "deduction", "allowance", "recovery"].includes(adjustment_type)
  ) {
    return NextResponse.json(
      { error: "Provide `adjustment_type` (bonus | deduction | allowance | recovery)." },
      { status: 400 },
    )
  }
  if (
    typeof amount !== "number" ||
    !Number.isFinite(amount) ||
    amount === 0
  ) {
    return NextResponse.json(
      { error: "Provide `amount` (non-zero number)." },
      { status: 400 },
    )
  }
  if (typeof reason !== "string" || reason.length === 0 || reason.length > 2000) {
    return NextResponse.json(
      { error: "Provide `reason` (1-2000 characters)." },
      { status: 400 },
    )
  }
  if (
    typeof effective_date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(effective_date) ||
    Number.isNaN(Date.parse(`${effective_date}T00:00:00Z`))
  ) {
    return NextResponse.json(
      { error: "Provide `effective_date` (YYYY-MM-DD)." },
      { status: 400 },
    )
  }
  if (typeof created_by !== "string" || !UUID.test(created_by)) {
    return NextResponse.json({ error: "Provide `created_by` (uuid)." }, { status: 400 })
  }

  const client = await getServiceClient()
  try {
    const result = await queryOne<{ add_payroll_adjustment: string }>(
      `SELECT public.add_payroll_adjustment(
        $1::uuid, $2::uuid, $3::text, $4::numeric, $5::text, $6::date, $7::uuid
      ) AS add_payroll_adjustment`,
      [
        payroll_run_id,
        employee_id,
        adjustment_type,
        amount,
        reason,
        effective_date,
        created_by,
      ],
    )

    if (!result || !result.add_payroll_adjustment) {
      return NextResponse.json(
        { error: "Failed to create payroll adjustment." },
        { status: 500 },
      )
    }

    return NextResponse.json({
      ok: true,
      adjustment_id: result.add_payroll_adjustment,
      message: "Payroll adjustment added successfully.",
    }, { status: 201 })
  } catch (err: any) {
    client.release()
    if (err?.code === "42501") {
      return NextResponse.json({ error: err.message }, { status: 403 })
    }
    if (err?.code === "23505") {
      return NextResponse.json({ error: "Duplicate adjustment." }, { status: 409 })
    }
    return NextResponse.json(
      { error: `Failed to add payroll adjustment: ${err?.message}` },
      { status: 500 },
    )
  } finally {
    client.release()
  }
}
