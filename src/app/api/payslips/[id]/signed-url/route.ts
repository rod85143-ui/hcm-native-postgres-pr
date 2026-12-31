import { NextResponse } from "next/server"
import { isLocalDemoMode } from "@/lib/app-config"
import { getSessionEmployee } from "@/lib/session-employee"
import { getServiceClient, queryOne } from "@/lib/db"

export const dynamic = "force-dynamic"
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * GET /api/payslips/[id]/signed-url
 *
 * Issues a 60-second signed (proxy) URL for the employee to download their
 * own payslip PDF. RLS on payslips ensures employees can only access their
 * own rows (employee_id = app.current_employee_id()).
 */
export async function GET(
  _request: Request,
  { params }: { params: any },
) {
  const { id } = await params
  if (!UUID.test(id)) {
    return NextResponse.json({ error: "Invalid payslip ID." }, { status: 400 })
  }

  if (isLocalDemoMode()) {
    return NextResponse.json({
      url: `/api/payslips/${id}/proxy`,
      expiresIn: 60,
      simulate: true,
    })
  }

  const { employeeId, error: sessionError, status } = await getSessionEmployee()
  if (sessionError) {
    return NextResponse.json(
      { error: sessionError },
      { status: status ?? 503 },
    )
  }
  if (!employeeId) {
    return NextResponse.json({ error: "Employee mapping required." }, { status: 403 })
  }

  const client = await getServiceClient()
  try {
    // RLS policy restricts to employee's own payslips via app.current_employee_id()
    const payslip = await queryOne<{ id: string; pdf_storage_key: string | null }>(
      `SELECT id, pdf_storage_key FROM public.payslips WHERE id = $1`,
      [id],
    )
    if (!payslip) {
      return NextResponse.json({ error: "Payslip not found." }, { status: 404 })
    }
    if (!payslip.pdf_storage_key) {
      return NextResponse.json(
        { error: "Payslip PDF not yet generated." },
        { status: 404 },
      )
    }

    return NextResponse.json({
      url: `/api/payslips/${id}/proxy`,
      expiresIn: 60,
    })
  } finally {
    client.release()
  }
}
