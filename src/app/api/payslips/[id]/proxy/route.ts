import { NextResponse } from "next/server"
import { isLocalDemoMode } from "@/lib/app-config"
import { getSessionEmployee } from "@/lib/session-employee"
import { getServiceClient, queryOne } from "@/lib/db"

export const dynamic = "force-dynamic"
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * GET /api/payslips/[id]/proxy
 *
 * Serves the payslip PDF file from storage. RLS ensures employees can only
 * access their own payslips. In demo mode returns a simulated response.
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
    return new NextResponse(
      Buffer.from("demo-payslip-pdf-content"),
      {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="payslip_${id}.pdf"`,
        },
      },
    )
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
    // RLS policy restricts to employee's own payslips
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

    // In production, this would fetch from cloud storage (S3/Azure Blob).
    // For local development, serve from PAYSLIP_STORAGE_ROOT.
    const fs = await import("fs")
    const path = await import("path")

    const storageRoot =
      process.env.PAYSLIP_STORAGE_ROOT ||
      "/var/data/hcm/payroll-payslips"
    const filePath = path.join(storageRoot, payslip.pdf_storage_key)

    if (!fs.existsSync(filePath)) {
      return NextResponse.json(
        { error: "Payslip file not found on server." },
        { status: 404 },
      )
    }

    const fileBuffer = fs.readFileSync(filePath)

    return new NextResponse(fileBuffer, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="payslip_${id}.pdf"`,
        "Cache-Control": "private, max-age=60",
      },
    })
  } finally {
    client.release()
  }
}
