"use client"

import { useState } from "react"
import { CircleAlert, ExternalLink, FileText, Loader2 } from "lucide-react"
import type { EmployeeDocument } from "@/types/database.types"
import { formatDate, formatFileSize } from "@/lib/format"

const docTypePill: Record<string, string> = {
  contract: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  id_card: "bg-sky-50 text-sky-700 ring-sky-200",
  certificate: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  payslip: "bg-amber-50 text-amber-700 ring-amber-200",
  other: "bg-slate-100 text-slate-600 ring-slate-200",
}

interface SignedUrlResponse {
  url: string
  expiresIn: number
  simulate?: boolean
}

export default function DocumentViewer({
  documents,
}: {
  documents: EmployeeDocument[]
}) {
  const [loadingId, setLoadingId] = useState<string | null>(null)
  const [errorId, setErrorId] = useState<string | null>(null)
  const [simulated, setSimulated] = useState(false)

  if (documents.length === 0) {
    return <p className="text-sm text-muted">No documents on record.</p>
  }

  const openDocument = async (doc: EmployeeDocument) => {
    setLoadingId(doc.id)
    setErrorId(null)
    try {
      const res = await fetch(`/api/documents/${doc.id}/signed-url`)
      if (!res.ok) throw new Error(`Request failed with status ${res.status}`)
      const data = (await res.json()) as SignedUrlResponse
      if (data.simulate) setSimulated(true)
      window.open(data.url, "_blank", "noopener,noreferrer")
    } catch {
      setErrorId(doc.id)
    } finally {
      setLoadingId(null)
    }
  }

  return (
    <div className="space-y-3">
      {simulated && (
        <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-xs leading-relaxed text-amber-800 ring-1 ring-inset ring-amber-200" role="note">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          Simulated signed URL (demo mode) — real Storage signed URL is issued when
          native Postgres env is configured.
        </p>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr className="border-b border-border text-xs uppercase tracking-wide text-muted">
              <th scope="col" className="py-3 pr-6 font-medium">Type</th>
              <th scope="col" className="py-3 pr-6 font-medium">File</th>
              <th scope="col" className="py-3 pr-6 font-medium">Size</th>
              <th scope="col" className="py-3 pr-6 font-medium">Uploaded</th>
              <th scope="col" className="py-3 pr-6 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {documents.map((doc) => {
              const isLoading = loadingId === doc.id
              const hasError = errorId === doc.id
              return (
                <tr key={doc.id} className="border-b border-border last:border-b-0">
                  <td className="py-3.5 pr-6">
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ring-1 ring-inset ${
                        docTypePill[doc.document_type] ?? docTypePill.other
                      }`}
                    >
                      {doc.document_type.replace(/_/g, " ")}
                    </span>
                  </td>
                  <td className="py-3.5 pr-6">
                    <span className="flex items-center gap-2 font-medium text-foreground">
                      <FileText className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
                      <span className="truncate">{doc.file_name}</span>
                    </span>
                    {hasError && (
                      <span className="mt-1 block text-xs text-rose-600" role="alert">
                        Could not open document. Please try again.
                      </span>
                    )}
                  </td>
                  <td className="py-3.5 pr-6 text-muted">{formatFileSize(doc.size_bytes)}</td>
                  <td className="py-3.5 pr-6 text-muted">{formatDate(doc.created_at)}</td>
                  <td className="py-3.5 pr-6">
                    <button
                      type="button"
                      onClick={() => openDocument(doc)}
                      disabled={isLoading}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-foreground transition hover:border-indigo-300 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {isLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <ExternalLink className="h-4 w-4" aria-hidden="true" />
                      )}
                      {isLoading ? "Opening..." : "Open"}
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
