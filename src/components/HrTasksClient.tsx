"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import {
  CheckCircle2,
  ChevronDown,
  Loader2,
  ShieldCheck,
  TriangleAlert,
  UserPlus,
  Users,
} from "lucide-react"
import { cn } from "@/lib/cn"
import type { OrgIntegrityReport, LeaveBalanceWithName } from "@/lib/data"
import type { AuditLog } from "@/types/database.types"

const actionPills: Record<string, string> = {
  INSERT: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  UPDATE: "bg-amber-50 text-amber-700 ring-amber-200",
  DELETE: "bg-rose-50 text-rose-700 ring-rose-200",
}

function fmtTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  })
}

/** Short human-readable field diff between the two JSONB snapshots. */
function diffSummary(log: AuditLog): string {
  const oldRow = (log.old_data ?? {}) as Record<string, unknown>
  const newRow = (log.new_data ?? {}) as Record<string, unknown>
  const keys = [...new Set([...Object.keys(oldRow), ...Object.keys(newRow)])]
  const parts: string[] = []
  for (const key of keys) {
    const a = JSON.stringify(oldRow[key] ?? null)
    const b = JSON.stringify(newRow[key] ?? null)
    if (a !== b) parts.push(`${key}: ${oldRow[key] ?? "—"} → ${newRow[key] ?? "—"}`)
  }
  return parts.join(" · ") || "—"
}

export default function HrTasksClient({
  integrity,
  auditLogs,
  balances,
  pendingRequests,
  live,
}: {
  integrity: OrgIntegrityReport
  auditLogs: AuditLog[]
  balances: LeaveBalanceWithName[]
  pendingRequests: number
  live: boolean
}) {
  const router = useRouter()
  const [balanceId, setBalanceId] = useState("")
  const [delta, setDelta] = useState("1")
  const [reason, setReason] = useState("")
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)

  const checks = useMemo(
    () => [
      {
        label: "Circular reporting loops",
        value: integrity.circularLoops,
        ok: integrity.circularLoops === 0,
        detail: "recursive CTE over employees.manager_id",
      },
      {
        label: "Orphaned manager references",
        value: integrity.orphanManagerRefs,
        ok: integrity.orphanManagerRefs === 0,
        detail: "manager_id pointing at a missing employee",
      },
      {
        label: "Inactive managers of active staff",
        value: integrity.inactiveManagersOfActiveStaff,
        ok: integrity.inactiveManagersOfActiveStaff === 0,
        detail: "terminated/on-leave manager with active reports",
      },
      {
        label: "Reporting roots (expected: 1)",
        value: integrity.roots,
        ok: integrity.roots === 1,
        detail: "employees with no manager in the tree",
      },
    ],
    [integrity],
  )

  async function submitAdjustment(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true)
    setMessage(null)
    setError(null)
    try {
      const res = await fetch("/api/leave-balances/adjust", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: balanceId,
          delta: Number(delta),
          reason: reason.trim() || undefined,
        }),
      })
      const body = (await res.json()) as { error?: string; message?: string }
      if (!res.ok) {
        setError(body.error ?? "Adjustment failed.")
      } else {
        setMessage(body.message ?? "Balance adjusted — audit entry written.")
        setReason("")
        router.refresh()
      }
    } catch {
      setError("Network error — is the dev server running?")
    } finally {
      setSaving(false)
    }
  }

  const selectedBalance = balances.find((b) => b.id === balanceId)
  const invalidDelta =
    selectedBalance &&
    (Number(delta) + Number(selectedBalance.used_days) < 0 ||
      Number(delta) + Number(selectedBalance.used_days) >
        Number(selectedBalance.entitled_days) + Number(selectedBalance.carried_over_days))

  return (
    <div className="space-y-6">
      {/* Integrity checks (HCM-T8) */}
      <section aria-label="Hierarchy integrity checks">
        <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">
          Hierarchy integrity (HCM-T8)
        </h3>
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          {checks.map((c) => (
            <div
              key={c.label}
              className="rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-border"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium uppercase tracking-wide text-muted">
                  {c.label}
                </p>
                {c.ok ? (
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-500" aria-hidden="true" />
                ) : (
                  <TriangleAlert className="h-5 w-5 shrink-0 text-amber-500" aria-hidden="true" />
                )}
              </div>
              <p className="mt-3 text-3xl font-semibold tracking-tight text-foreground">
                {c.value}
              </p>
              <p className="mt-1 text-[11px] text-muted">{c.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Quick stats */}
      <section aria-label="HR workload" className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <div className="rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-border">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">
            Headcount in directory
          </p>
          <p className="mt-3 flex items-baseline gap-2 text-3xl font-semibold text-foreground">
            {integrity.totalEmployees}
            <Users className="h-5 w-5 text-slate-400" aria-hidden="true" />
          </p>
        </div>
        <div className="rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-border">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">
            Pending leave approvals
          </p>
          <p className="mt-3 flex items-baseline gap-2 text-3xl font-semibold text-foreground">
            {pendingRequests}
            <UserPlus className="h-5 w-5 text-slate-400" aria-hidden="true" />
          </p>
        </div>
        <div className="col-span-2 rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-border">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">
            Immutable audit trail (HCM-T9)
          </p>
          <p className="mt-3 flex items-center gap-2 text-sm text-foreground">
            <ShieldCheck className="h-4 w-4 text-emerald-500" aria-hidden="true" />
            UPDATE / DELETE on{" "}
            <code className="rounded bg-slate-100 px-1 font-mono text-xs">audit_logs</code>{" "}
            revoked for all app roles — the log is append-only via triggers.
          </p>
        </div>
      </section>

      {/* Balance adjustment (audited UI edit) */}
      <section
        aria-label="Leave balance adjustment"
        className="rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-border sm:p-6"
      >
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
          Leave balance adjustment (writes an audited diff)
        </h3>
        {live ? (
          <form onSubmit={submitAdjustment} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="lg:col-span-2">
              <label htmlFor="adjust-balance" className="sr-only">
                Leave balance to adjust
              </label>
              <select
                id="adjust-balance"
                required
                value={balanceId}
                onChange={(e) => setBalanceId(e.target.value)}
                className="h-10 w-full rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
              >
                <option value="">Select employee / leave type…</option>
                {balances.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.employee_name} — {b.leave_type_name} {b.year} (used{" "}
                    {Number(b.used_days)}/{Number(b.entitled_days) + Number(b.carried_over_days)})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="adjust-delta" className="sr-only">
                Days delta
              </label>
              <input
                id="adjust-delta"
                type="number"
                step="0.5"
                required
                value={delta}
                onChange={(e) => setDelta(e.target.value)}
                className={cn(
                  "h-10 w-full rounded-lg border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100",
                  invalidDelta ? "border-rose-300" : "border-border",
                )}
                placeholder="± days"
              />
            </div>
            <div>
              <label htmlFor="adjust-reason" className="sr-only">
                Reason
              </label>
              <input
                id="adjust-reason"
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reason (optional)"
                className="h-10 w-full rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-4">
              <button
                type="submit"
                disabled={saving || !balanceId || invalidDelta}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                Record adjustment
              </button>
              {invalidDelta && (
                <p className="mt-2 text-xs text-rose-600">
                  Resulting used-days would violate the balance constraint
                  (0 … entitled + carried over).
                </p>
              )}
              {message && <p className="mt-2 text-xs text-emerald-700">{message}</p>}
              {error && <p className="mt-2 text-xs text-rose-600">{error}</p>}
            </div>
          </form>
        ) : (
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Available in live mode only — sign in as an HR admin on staging.
            The write passes RLS, and the{" "}
            <code className="rounded bg-slate-100 px-1 font-mono text-xs">log_row_changes()</code>{" "}
            trigger snapshots the full before/after row into the audit trail
            below.
          </p>
        )}
      </section>

      {/* Audit trail (HCM-T9) */}
      <section
        aria-label="Audit trail"
        className="overflow-hidden rounded-2xl bg-surface shadow-sm ring-1 ring-border"
      >
        <div className="border-b border-border px-5 py-3.5">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
            Audit trail — latest {auditLogs.length} entries
          </h3>
        </div>
        {auditLogs.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-muted">
            No audit entries visible (RLS: HR admin only).
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {auditLogs.map((log) => {
              const isOpen = expanded === log.id
              return (
                <li key={log.id}>
                  <button
                    type="button"
                    onClick={() => setExpanded(isOpen ? null : log.id)}
                    aria-expanded={isOpen}
                    className="flex w-full items-center gap-3 px-5 py-3.5 text-left transition hover:bg-slate-50/50"
                  >
                    <span
                      className={cn(
                        "inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset",
                        actionPills[log.action] ?? "bg-slate-100 text-slate-600 ring-slate-200",
                      )}
                    >
                      {log.action}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium text-foreground">
                        {log.table_name}
                        <span className="ml-2 font-mono text-xs text-muted">
                          {log.record_id.slice(0, 8)}…
                        </span>
                      </span>
                      <span className="block truncate text-xs text-muted">
                        {diffSummary(log)}
                      </span>
                    </span>
                    <span className="hidden shrink-0 text-xs text-muted sm:block">
                      {fmtTime(log.changed_at)}
                    </span>
                    <ChevronDown
                      className={cn(
                        "h-4 w-4 shrink-0 text-muted transition-transform",
                        isOpen && "rotate-180",
                      )}
                      aria-hidden="true"
                    />
                  </button>
                  {isOpen && (
                    <div className="grid gap-3 border-t border-border/60 bg-slate-50/50 px-5 py-4 md:grid-cols-2">
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                          old_data
                        </p>
                        <pre className="mt-1 max-h-48 overflow-auto rounded-lg bg-white p-3 text-[11px] leading-relaxed text-slate-700 ring-1 ring-border">
                          {JSON.stringify(log.old_data, null, 2)}
                        </pre>
                      </div>
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                          new_data
                        </p>
                        <pre className="mt-1 max-h-48 overflow-auto rounded-lg bg-white p-3 text-[11px] leading-relaxed text-slate-700 ring-1 ring-border">
                          {JSON.stringify(log.new_data, null, 2)}
                        </pre>
                      </div>
                      <p className="text-xs text-muted md:col-span-2">
                        changed_by:{" "}
                        <span className="font-mono">{log.changed_by ?? "— (system / SQL console)"}</span>
                      </p>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
