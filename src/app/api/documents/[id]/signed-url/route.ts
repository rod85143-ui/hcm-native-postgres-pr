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
 * Live mode: looks the document up in employee_documents and issues a proxy
 * URL for download. Local demo mode returns a simulated payload.
 */
export async function GET(
  _request: Request,
  { params }: { params: any },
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
    const doc = await queryOne<{ id: string; storage_path: string }>(
      `SELECT id, storage_path FROM public.employee_documents WHERE id = $1`,
      [id],
    )
    if (!doc) {
      return NextResponse.json({ error: "Document not found." }, { status: 404 })
    }

    return NextResponse.json({
      url: `/api/documents/${id}/proxy`,
      expiresIn: 300,
    })
  } finally {
    client.release()
  }
}
