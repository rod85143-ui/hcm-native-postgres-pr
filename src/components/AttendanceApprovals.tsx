"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import {
  CalendarPlus,
  Check,
  ChevronDown,
  Clock3,
  History,
  Loader2,
  X,
} from "lucide-react"
import { StatusPill } from "@/components/StatusPill"
import { postDecision, type Decision } from "@/lib/decide"
import { cn } from "@/lib/cn"
import type { AttendanceAdjustmentRow } from "@/lib/data"

function fmtDay(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
}

const STATUS_OPTIONS = [
  { value: "present", label: "Present" },
  { value: "remote", label: "Remote" },
  { value: "late", label: "Late" },
  { value: "on_leave", label: "On leave" },
]

type View = "pending" | "history"

/**
 * Attendance regularisation module: employees raise requests, managers / HR
 * admins approve or reject them. In live mode decisions POST to
 * /api/attendance-approvals (RLS-enforced, audited); in demo mode the state
 * updates locally so the workflow can be demoed end-to-end.
 *
 * `onApplied` lets the parent (AttendanceClient) patch its attendance rows
 * when a regularisation is approved.
 */
export default function AttendanceApprovals({
  approvals,
  live,
  decidableIds,
  onApplied,
}: {
  approvals: AttendanceAdjustmentRow[]
  live: boolean
  /** Employee ids whose requests the viewer may decide (never includes self). */
  decidableIds: string[]
  onApplied?: (employeeId: string, workDate: string, patch: { status: string; first_in: string | null; last_out: string | null; minutes_worked: number | null }) => void
}) {
  const router = useRouter()
  const [rows, setRows] = useState(approvals)
  const [view, setView] = useState<View>("pending")
  const [busy, setBusy] = useState<string | null>(null)
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null)

  // New request form
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({
    work_date: "",
    requested_status: "present",
    first_in: "",
    last_out: "",
    minutes: "",
    reason: "",
  })
  const [submitting, setSubmitting] = useState(false)

  const pending = useMemo(() => rows.filter((r) => r.status === "pending"), [rows])
  const decided = useMemo(() => rows.filter((r) => r.status !== "pending"), [rows])
  const decidableSet = useMemo(() => new Set(decidableIds), [decidableIds])

  async function decide(row: AttendanceAdjustmentRow, decision: Decision) {
    if (!decidableSet.has(row.employee_id)) {
      return
    }
    if (busy) return
    setBusy(row.id)
    setToast(null)
    try {
      if (live) {
        const message = await postDecision("attendance", row.id, decision)
        setToast({ ok: decision === "approved", text: message })
      } else {
        setToast({
          ok: decision === "approved",
          text:
            decision === "approved"
              ? "Approved (demo mode — not persisted)."
              : "Rejected (demo mode — not persisted).",
        })
      }
      setRows((prev) =>
        prev.map((r) =>
          r.id === row.id
            ? { ...r, status: decision, decided_at: new Date().toISOString() }
            : r,
        ),
      )
      if (decision === "approved" && onApplied) {
        onApplied(row.employee_id, row.work_date, {
          status: row.requested_status,
          first_in: row.requested_first_in,
          last_out: row.requested_last_out,
          minutes_worked: row.requested_minutes_worked,
        })
      }
      if (live) router.refresh()
    } catch (e) {
      setToast({
        ok: false,
        text: e instanceof Error ? e.message : "Decision failed.",
      })
    } finally {
      setBusy(null)
    }
  }

  async function submitRequest(e: React.FormEvent) {
    e.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setToast(null)
    const payload = {
      work_date: form.work_date,
      requested_status: form.requested_status,
      reason: form.reason,
      first_in: form.first_in || undefined,
      last_out: form.last_out || undefined,
      minutes: form.minutes ? Number(form.minutes) : undefined,
    }
    try {
      if (live) {
        const res = await fetch("/api/attendance-approvals", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        })
        const body = (await res.json()) as { error?: string; message?: string }
        if (!res.ok) throw new Error(body.error ?? "Request failed.")
        setToast({ ok: true, text: body.message ?? "Request submitted." })
        router.refresh()
      } else {
        // Demo: append a local pending row for the demo ESS user (Noor).
        setRows((prev) => [
          {
            ...prev[0],
            id: `demo-${Date.now()}`,
            employee_id: prev[0]?.employee_id ?? "aaaa0003-0000-4000-8000-000000000003",
            employee_name: "Noor Hassan Shah",
            department: "AI & Revenue Operations",
            work_date: form.work_date,
            current_status: "absent",
            requested_status: form.requested_status,
            requested_first_in: form.first_in || null,
            requested_last_out: form.last_out || null,
            requested_minutes_worked: form.minutes ? Number(form.minutes) : null,
            reason: form.reason,
            status: "pending",
            decided_by: null,
            decided_at: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          ...prev,
        ])
        setToast({
          ok: true,
          text: "Request submitted (demo mode — not persisted).",
        })
      }
      setForm({
        work_date: "",
        requested_status: "present",
        first_in: "",
        last_out: "",
        minutes: "",
        reason: "",
      })
      setShowForm(false)
    } catch (e) {
      setToast({
        ok: false,
        text: e instanceof Error ? e.message : "Request failed.",
      })
    } finally {
      setSubmitting(false)
    }
  }

  const views: { id: View; label: string; count: number }[] = [
    { id: "pending", label: "Pending", count: pending.length },
    { id: "history", label: "History", count: decided.length },
  ]

  return (
    <div className="space-y-5">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="text-sm font-medium text-foreground">
            Attendance regularisation
          </div>
          <p className="text-xs text-muted">
            Correct a past attendance record (retrospective) — e.g. you were
            marked absent but were actually present. Approved changes update
            attendance_daily and are audited.
          </p>
        </div>
        <div className="flex gap-1" role="tablist" aria-label="Approval views">
          {views.map((v) => (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={view === v.id}
              onClick={() => setView(v.id)}
              className={cn(
                "inline-flex min-h-[40px] items-center gap-2 rounded-full px-3.5 text-sm font-medium transition-colors",
                view === v.id
                  ? "bg-indigo-50 text-indigo-700"
                  : "text-slate-600 hover:bg-slate-50",
              )}
            >
              {v.id === "pending" ? (
                <Clock3 className="h-4 w-4" aria-hidden="true" />
              ) : (
                <History className="h-4 w-4" aria-hidden="true" />
              )}
              {v.label}
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[11px] font-semibold",
                  view === v.id
                    ? "bg-indigo-100 text-indigo-700"
                    : "bg-slate-100 text-slate-500",
                )}
              >
                {v.count}
              </span>
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setShowForm((s) => !s)}
          aria-expanded={showForm}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
        >
          <CalendarPlus className="h-4 w-4" aria-hidden="true" />
          Request regularisation
          <ChevronDown
            className={cn("h-4 w-4 transition-transform", showForm && "rotate-180")}
            aria-hidden="true"
          />
        </button>
      </div>

      {/* New request form */}
      {showForm && (
        <form
          onSubmit={submitRequest}
          className="grid gap-3 rounded-2xl bg-slate-50/70 p-4 ring-1 ring-inset ring-border sm:grid-cols-2 lg:grid-cols-6"
        >
          <div>
            <label htmlFor="reg-date" className="block text-xs font-medium text-slate-600">
              Date
            </label>
            <input
              id="reg-date"
              type="date"
              required
              value={form.work_date}
              onChange={(e) => setForm({ ...form, work_date: e.target.value })}
              className="mt-1 h-10 w-full rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
            />
          </div>
          <div>
            <label htmlFor="reg-status" className="block text-xs font-medium text-slate-600">
              Corrected status
            </label>
            <select
              id="reg-status"
              value={form.requested_status}
              onChange={(e) => setForm({ ...form, requested_status: e.target.value })}
              className="mt-1 h-10 w-full rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
            >
              {STATUS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="reg-in" className="block text-xs font-medium text-slate-600">
              First in
            </label>
            <input
              id="reg-in"
              type="time"
              value={form.first_in}
              onChange={(e) => setForm({ ...form, first_in: e.target.value })}
              className="mt-1 h-10 w-full rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
            />
          </div>
          <div>
            <label htmlFor="reg-out" className="block text-xs font-medium text-slate-600">
              Last out
            </label>
            <input
              id="reg-out"
              type="time"
              value={form.last_out}
              onChange={(e) => setForm({ ...form, last_out: e.target.value })}
              className="mt-1 h-10 w-full rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
            />
          </div>
          <div>
            <label htmlFor="reg-minutes" className="block text-xs font-medium text-slate-600">
              Minutes worked
            </label>
            <input
              id="reg-minutes"
              type="number"
              min="0"
              max="720"
              value={form.minutes}
              onChange={(e) => setForm({ ...form, minutes: e.target.value })}
              className="mt-1 h-10 w-full rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-6">
            <label htmlFor="reg-reason" className="block text-xs font-medium text-slate-600">
              Reason
            </label>
            <div className="mt-1 flex flex-wrap gap-2">
              <input
                id="reg-reason"
                type="text"
                required
                value={form.reason}
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                placeholder="e.g. Client visit — badge left at the office desk"
                className="h-10 min-w-[240px] flex-1 rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none placeholder:text-muted focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
              />
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:opacity-60"
              >
                {submitting && (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                )}
                Submit request
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Pending queue */}
      {view === "pending" ? (
        <ul className="divide-y divide-border rounded-2xl bg-surface ring-1 ring-border">
          {pending.length === 0 ? (
            <li className="flex flex-col items-center gap-2 py-12 text-center">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
                <Check className="h-5 w-5" aria-hidden="true" />
              </span>
              <p className="text-sm font-medium text-foreground">
                No pending regularisations
              </p>
              <p className="text-xs text-muted">
                Requests you approve here update attendance_daily and are audited.
              </p>
            </li>
          ) : (
            pending.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start gap-4 p-5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-foreground">
                      {r.employee_name}
                      <span className="ml-1 text-[10px] text-muted">{r.employee_code}</span>
                    </p>
                    <span className="text-xs text-muted">{r.department ?? "â€”"}</span>
                    <StatusPill status="pending" />
                  </div>
                  <p className="mt-1.5 text-sm text-slate-600">
                    {fmtDay(r.work_date)} ·{" "}
                    <span className="capitalize">
                      {(r.current_status ?? "unknown").replace(/_/g, " ")}
                    </span>{" "}
                    <span className="font-semibold text-indigo-700">→</span>{" "}
                    <span className="font-semibold capitalize">
                      {r.requested_status.replace(/_/g, " ")}
                    </span>
                    {r.requested_first_in && (
                      <span className="ml-2 font-mono text-xs text-slate-500">
                        {r.requested_first_in}–{r.requested_last_out ?? "?"}
                      </span>
                    )}
                  </p>
                  <p className="mt-1 text-xs italic text-muted">“{r.reason}”</p>
                </div>
                {decidableSet.has(r.employee_id) ? (
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => decide(r, "approved")}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-200 disabled:opacity-50"
                    >
                      {busy === r.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => decide(r, "rejected")}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-white px-4 text-xs font-semibold text-rose-600 shadow-sm ring-1 ring-inset ring-rose-200 transition hover:bg-rose-50 focus:outline-none focus:ring-2 focus:ring-rose-100 disabled:opacity-50"
                    >
                      {busy === r.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      Reject
                    </button>
                  </div>
                ) : (
                  <p className="shrink-0 text-xs text-muted">Awaiting manager / HR</p>
                )}
              </li>
            ))
          )}
        </ul>
      ) : (
        /* Decision history */
        <ul className="divide-y divide-border rounded-2xl bg-surface ring-1 ring-border">
          {decided.length === 0 ? (
            <li className="py-12 text-center text-sm text-muted">
              No decisions recorded yet.
            </li>
          ) : (
            decided.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 p-5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-foreground">
                      {r.employee_name}
                      <span className="ml-1 text-[10px] text-muted">{r.employee_code}</span>
                    </p>
                    <StatusPill status={r.status} />
                  </div>
                  <p className="mt-1 text-sm text-slate-600">
                    {fmtDay(r.work_date)} ·{" "}
                    <span className="capitalize">
                      {(r.current_status ?? "unknown").replace(/_/g, " ")}
                    </span>{" "}
                    →{" "}
                    <span className="font-semibold capitalize">
                      {r.requested_status.replace(/_/g, " ")}
                    </span>
                  </p>
                  <p className="mt-1 text-xs italic text-muted">“{r.reason}”</p>
                </div>
                <p className="shrink-0 text-xs text-muted">
                  {r.decided_at
                    ? `Decided ${new Date(r.decided_at).toLocaleDateString("en-GB", {
                        day: "numeric",
                        month: "short",
                      })}`
                    : ""}
                </p>
              </li>
            ))
          )}
        </ul>
      )}

      {toast && (
        <p
          role="status"
          className={cn(
            "rounded-lg px-3 py-2 text-xs",
            toast.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700",
          )}
        >
          {toast.text}
        </p>
      )}
    </div>
  )
}
