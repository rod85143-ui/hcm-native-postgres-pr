import { NextResponse } from "next/server"
import { demoDocuments } from "@/lib/demo-data"
import { isLocalDemoMode } from "@/lib/app-config"
import { getSessionEmployee } from "@/lib/session-employee"

export const dynamic = "force-dynamic"
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * GET /api/documents/:id/signed-url
 *
 * Live mode: looks the document up in employee_documents and issues a 5-minute
 * signed URL from the "employee-documents" Storage bucket.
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
      url: `https://demo.supabase.co/storage/v1/object/sign/employee-documents/${doc.storage_path}?token=simulated`,
      expiresIn: 300,
      simulate: true,
    })
  }

  const { supabase, employeeId, error: sessionError, status } = await getSessionEmployee()
  if (!supabase) {
    return NextResponse.json(
      { error: sessionError },
      { status: status ?? 503 },
    )
  }
  if (sessionError) {
    return NextResponse.json(
      { error: sessionError },
      { status: status ?? 503 },
    )
  }
  if (!employeeId) {
    return NextResponse.json({ error: "Employee mapping required." }, { status: 403 })
  }

  const { data: doc, error } = await supabase
    .from("employee_documents")
    .select("id, storage_path")
    .eq("id", id)
    .maybeSingle()
  if (error) {
    return NextResponse.json(
      { error: `Unable to load document: ${error.message}` },
      { status: 500 },
    )
  }
  if (!doc) {
    return NextResponse.json({ error: "Document not found." }, { status: 404 })
  }

  const { data, error: signError } = await supabase.storage
    .from("employee-documents")
    .createSignedUrl(doc.storage_path, 300)
  if (signError || !data?.signedUrl) {
    return NextResponse.json(
      { error: `Unable to create signed URL${signError ? `: ${signError.message}` : "."}` },
      { status: 500 },
    )
  }

  return NextResponse.json({
    url: data.signedUrl,
    expiresIn: 300,
  })
}
