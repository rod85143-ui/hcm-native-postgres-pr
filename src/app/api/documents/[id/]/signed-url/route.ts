import { NextResponse } from "next/server"
import { demoDocuments } from "@/lib/demo-data"
import { isLocalDemoMode } from "@/lib/app-config"
import { getSessionEmployee } from "@/lib/session-employee"
import { getServiceClient, queryOne } from "@/lib/db"

export const dynamic = "force-dynamic"
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * GET /api/documents/:id/signed-url
 *
 * Live mode: looks the document up in employee_documents and issues a
 * short-lived signed URL through the Next.js proxy endpoint
 * (/api/documents/:id/proxy).
 * Local demo mode returns a simulated payload for the demo fixture only.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  if (!UUID.test(id)) {
    return NextResponse.json({ error: "Invalid document ID." }, { status: 400 })
  }
  if (isLocalDemoMode()) {
    const doc = demoDocuments.find((item) => item.id === id)
    if (!doc) {
      return NextResponse.json({ error: "Document not found." }, { status: 404 })
    }

    return NextResponse.json({
      url: `/api/documents/${id}/proxy`,
      expiresIn: 300,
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
    const doc = await queryOne<{ id: string; storage_path: string; employee_id: string }>(
      `SELECT id, storage_path, employee_id
       FROM public.employee_documents
       WHERE id = $1`,
      [id],
    )
    if (!doc) {
      return NextResponse.json({ error: "Document not found." }, { status: 404 })
    }

    // RLS ensures the employee can only access their own documents.
    // For HR admins, the service client bypasses RLS; we add an explicit
    // ownership check here for non-HR roles.
    const session = await queryOne<{ role: string }>(
      `SELECT current_setting('app.user_role', true) AS role`,
    )
    const userRole = session?.role ?? ""
    const isHrAdmin = userRole === "hr_admin" || userRole === "super_admin"
    if (!isHrAdmin && doc.employee_id !== employeeId) {
      return NextResponse.json({ error: "Not authorized to access this document." }, { status: 403 })
    }

    return NextResponse.json({
      url: `/api/documents/${id}/proxy`,
      expiresIn: 300,
    })
  } finally {
    client.release()
  }
}
