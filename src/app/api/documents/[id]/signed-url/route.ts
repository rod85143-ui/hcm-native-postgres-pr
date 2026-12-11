import { NextResponse } from "next/server"
import { createServerSupabaseClient } from "@/lib/supabase/server"
import { demoDocuments } from "@/lib/demo-data"

export const dynamic = "force-dynamic"

/**
 * GET /api/documents/:id/signed-url
 *
 * Live mode: looks the document up in employee_documents and issues a 5-minute
 * signed URL from the "employee-documents" Storage bucket.
 * Demo mode (Supabase env not configured): returns a simulated payload so the
 * DocumentViewer flow is demonstrable end to end.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params
  const supabase = await createServerSupabaseClient()

  if (supabase) {
    const { data: doc, error } = await supabase
      .from("employee_documents")
      .select("id, storage_path")
      .eq("id", id)
      .maybeSingle()

    if (error || !doc) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 })
    }

    const { data, error: signError } = await supabase.storage
      .from("employee-documents")
      .createSignedUrl(doc.storage_path, 300)

    if (signError || !data?.signedUrl) {
      return NextResponse.json(
        { error: "Failed to create signed URL" },
        { status: 500 },
      )
    }

    return NextResponse.json({ url: data.signedUrl, expiresIn: 300 })
  }

  // Demo mode — simulated signed URL.
  const doc = demoDocuments.find((d) => d.id === id)
  if (!doc) {
    return NextResponse.json({ error: "Document not found" }, { status: 404 })
  }

  return NextResponse.json({
    url: `https://demo.supabase.co/storage/v1/object/sign/employee-documents/${doc.storage_path}?token=simulated`,
    expiresIn: 300,
    simulate: true,
  })
}
