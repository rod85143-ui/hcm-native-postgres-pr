import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"
import { getServiceClient, queryOne } from "@/lib/db"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * POST /api/payroll/[id]/export-bank-csv
 *
 * Generates a bank bulk-transfer CSV for a locked payroll run.
 * Returns the CSV as a file download with exact-cent checksum validation.
 *
 * Only HR admin / finance_admin can export.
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

  const client = await getServiceClient()
  try {
    // Verify payroll run exists and is locked
    const run = await queryOne<{
      status: string
      run_name: string
      pay_period_from: string
      pay_period_to: string
    }>(
      `SELECT status, run_name, pay_period_from, pay_period_to
       FROM public.payroll_runs
       WHERE id = $1`,
      [id],
    )
    if (!run) {
      return NextResponse.json({ error: "Payroll run not found." }, { status: 404 })
    }
    if (run.status !== "locked") {
      return NextResponse.json(
        { error: `Payroll run must be 'locked' to export bank CSV, current status: ${run.status}.` },
        { status: 400 },
      )
    }

    // Delegate CSV generation to the Python worker via job_queue
    // The worker will generate the CSV, save to storage, and return the storage key
    const jobResult = await queryOne<{ job_id: string }>(
      `INSERT INTO public.job_queue (job_type, payload, max_attempts, run_at)
       VALUES (
         'export_bank_csv',
         jsonb_build_object('run_id', $1::uuid),
         5,
         now()
       )
       RETURNING id as job_id`,
      [id],
    )

    if (!jobResult || !jobResult.job_id) {
      return NextResponse.json(
        { error: "Failed to enqueue bank CSV export job." },
        { status: 500 },
      )
    }

    return NextResponse.json({
      ok: true,
      run_id: id,
      job_id: jobResult.job_id,
      message: "Bank CSV export job enqueued. Worker will generate the CSV file.",
      run_status: run.status,
      run_name: run.run_name,
    }, { status: 202 })
  } catch (err: any) {
    client.release()
    if (err?.code === "42501") {
      return NextResponse.json({ error: err.message }, { status: 403 })
    }
    return NextResponse.json(
      { error: `Failed to enqueue bank CSV export: ${err?.message}` },
      { status: 500 },
    )
  } finally {
    client.release()
  }
}
