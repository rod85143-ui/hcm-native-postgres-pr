import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"
import { getServiceClient, queryOne, execute } from "@/lib/db"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * POST /api/payroll/enqueue
 * Body: { run_id: uuid }
 *
 * Enqueues a draft payroll run by calling enqueue_payroll_draft SQL function.
 * Only HR admin / finance_admin can enqueue.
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

  const { run_id } = body as { run_id?: unknown }
  if (typeof run_id !== "string" || !UUID.test(run_id)) {
    return NextResponse.json({ error: "Provide `run_id` (uuid)." }, { status: 400 })
  }

  const client = await getServiceClient()
  try {
    const result = await queryOne<{ enqueue_payroll_draft: string }>(
      `SELECT public.enqueue_payroll_draft($1::uuid) AS enqueue_payroll_draft`,
      [run_id],
    )

    if (!result || !result.enqueue_payroll_draft) {
      return NextResponse.json(
        { error: "Failed to enqueue payroll draft." },
        { status: 500 },
      )
    }

    return NextResponse.json({
      ok: true,
      run_id: result.enqueue_payroll_draft,
      message: "Payroll draft enqueued successfully.",
    }, { status: 201 })
  } catch (err: any) {
    client.release()
    if (err?.code === "42501") {
      return NextResponse.json({ error: err.message }, { status: 403 })
    }
    return NextResponse.json(
      { error: `Failed to enqueue payroll draft: ${err?.message}` },
      { status: 500 },
    )
  } finally {
    client.release()
  }
}
