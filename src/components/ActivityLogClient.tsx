"use client"

import { useMemo, useState } from "react"
import type { AuditLog } from "@/types/database.types"

const actionStyles: Record<string, string> = {
  INSERT: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  UPDATE: "bg-amber-50 text-amber-700 ring-amber-200",
  DELETE: "bg-rose-50 text-rose-700 ring-rose-200",
}

function formatTime(value: string) {
  return new Date(value).toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  })
}

export default function ActivityLogClient({ logs }: { logs: AuditLog[] }) {
  const [tableFilter, setTableFilter] = useState("all")
  const [actionFilter, setActionFilter] = useState("all")
  const [query, setQuery] = useState("")
  const tables = useMemo(
    () => [...new Set(logs.map((log) => log.table_name))].sort(),
    [logs],
  )
  const filtered = logs.filter((log) => {
    if (tableFilter !== "all" && log.table_name !== tableFilter) return false
    if (actionFilter !== "all" && log.action !== actionFilter) return false
    const search = query.trim().toLowerCase()
    return !search || `${log.record_id} ${log.changed_by ?? ""}`.toLowerCase().includes(search)
  })

  return (
    <section className="overflow-hidden rounded-2xl bg-surface shadow-sm ring-1 ring-border">
      <div className="grid gap-3 border-b border-border p-4 sm:grid-cols-3">
        <label className="sr-only" htmlFor="activity-search">Search record or actor ID</label>
        <input
          id="activity-search"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search record or actor ID"
          className="h-10 rounded-lg border border-border bg-white px-3 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
        />
        <label className="sr-only" htmlFor="activity-table">Filter by table</label>
        <select
          id="activity-table"
          value={tableFilter}
          onChange={(event) => setTableFilter(event.target.value)}
          className="h-10 rounded-lg border border-border bg-white px-3 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
        >
          <option value="all">All tables</option>
          {tables.map((table) => <option key={table} value={table}>{table}</option>)}
        </select>
        <label className="sr-only" htmlFor="activity-action">Filter by action</label>
        <select
          id="activity-action"
          value={actionFilter}
          onChange={(event) => setActionFilter(event.target.value)}
          className="h-10 rounded-lg border border-border bg-white px-3 text-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
        >
          <option value="all">All actions</option>
          <option value="INSERT">Insert</option>
          <option value="UPDATE">Update</option>
          <option value="DELETE">Delete</option>
        </select>
      </div>

      <p className="px-5 py-3 text-xs text-muted" role="status">
        Showing {filtered.length} of {logs.length} recent audit records
      </p>

      {filtered.length === 0 ? (
        <p className="px-5 py-12 text-center text-sm text-muted">No activity matches those filters.</p>
      ) : (
        <ul className="divide-y divide-border">
          {filtered.map((log) => (
            <li key={log.id} className="px-5 py-4">
              <details className="group">
                <summary className="flex cursor-pointer list-none flex-wrap items-center gap-3">
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${actionStyles[log.action] ?? "bg-slate-100 text-slate-600 ring-slate-200"}`}>
                    {log.action}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                    {log.table_name} <span className="font-mono text-xs text-muted">{log.record_id}</span>
                  </span>
                  <time className="text-xs text-muted">{formatTime(log.changed_at)}</time>
                </summary>
                <div className="mt-4 grid gap-3 border-t border-border pt-4 md:grid-cols-2">
                  {(["old_data", "new_data"] as const).map((key) => (
                    <div key={key} className="min-w-0">
                      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted">{key}</h3>
                      <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-700">
                        {JSON.stringify(log[key], null, 2) ?? "—"}
                      </pre>
                    </div>
                  ))}
                  <p className="text-xs text-muted md:col-span-2">
                    Actor: <span className="font-mono">{log.changed_by ?? "System / SQL console"}</span>
                  </p>
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
