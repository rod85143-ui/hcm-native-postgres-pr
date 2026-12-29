"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { CalendarDays, CalendarX, Check, CheckCircle2, Clock3, Loader2, X, Plus, AlertCircle, Trash2 } from "lucide-react"
import StatCard from "@/components/StatCard"
import { StatusPill } from "@/components/StatusPill"
import { postDecision, submitLeaveRequest, cancelLeaveRequest, type Decision } from "@/lib/decide"
import { cn } from "@/lib/cn"
import type { LeaveBalanceWithName, LeaveRequestWithName } from "@/lib/data"
import type { Holiday } from "@/types/database.types"

const ALL = "all"

type Tab = "requests" | "balances" | "holidays" | "submit"

function fmtDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
}

function daysBetween(start: string, end: string): number {
  const ms = Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)
  return Math.round(ms / 86_400_000) + 1
}

export default function LeaveClient({
  requests: initialRequests,
  balances,
  holidays,
  live,
  canDecide,
  canDecideOwn,
  employeeId,
}: {
  requests: LeaveRequestWithName[]
  balances: LeaveBalanceWithName[]
  holidays: Holiday[]
  live: boolean
  canDecide: boolean
  canDecideOwn: boolean
  employeeId: string | null
}) {
  const router = useRouter()
  const [requests, setRequests] = useState(initialRequests)
  const [busy, setBusy] = useState<string | null>(null)
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null)
  const [tab, setTab] = useState<Tab>("requests")
  const [statusFilter, setStatusFilter] = useState(ALL)
  const [query, setQuery] = useState("")
  const [submitBusy, setSubmitBusy] = useState(false)
  const [cancelBusy, setCancelBusy] = useState<string | null>(null)
  const [submitForm, setSubmitForm] = useState({
    leave_type_id: "",
    start_date: "",
    end_date: "",
    reason: "",
  })
  const [submitError, setSubmitError] = useState<string | null>(null)

  async function decide(row: LeaveRequestWithName, decision: Decision) {
    if (
      !canDecide ||
      (!canDecideOwn &&
        (employeeId === null || row.employee_id === employeeId))
    ) {
      return
    }
    if (busy) return
    setBusy(row.id)
    setToast(null)
    try {
      if (live) {
        const message = await postDecision("leave", row.id, decision)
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
      setRequests((prev) =>
        prev.map((r) =>
          r.id === row.id
            ? { ...r, status: decision, decided_at: new Date().toISOString() }
            : r,
        ),
      )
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

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submitBusy) return
    if (!submitForm.leave_type_id || !submitForm.start_date || !submitForm.end_date) {
      setSubmitError("Please fill in all required fields.")
      return
    }
    setSubmitBusy(true)
    setSubmitError(null)
    setToast(null)
    try {
      if (live) {
        const result = await submitLeaveRequest({
          leave_type_id: submitForm.leave_type_id,
          start_date: submitForm.start_date,
          end_date: submitForm.end_date,
          reason: submitForm.reason.trim() || undefined,
        })
        setToast({ ok: true, text: result.message })
        setSubmitForm({ leave_type_id: "", start_date: "", end_date: "", reason: "" })
        if (live) router.refresh()
      } else {
        setToast({
          ok: true,
          text: "Leave request submitted (demo mode — not persisted).",
        })
        setSubmitForm({ leave_type_id: "", start_date: "", end_date: "", reason: "" })
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Failed to submit leave request.")
    } finally {
      setSubmitBusy(false)
    }
  }

  async function handleCancelRequest(row: LeaveRequestWithName) {
    if (
      !live ||
      row.employee_id !== employeeId ||
      row.status !== "pending"
    ) {
      return
    }
    if (cancelBusy) return
    if (!confirm("Cancel this pending leave request? The reserved balance will be released.")) return
    setCancelBusy(row.id)
    setToast(null)
    try {
      if (live) {
        const result = await cancelLeaveRequest(row.id)
        setToast({ ok: true, text: result.message })
        setRequests((prev) =>
          prev.map((r) =>
            r.id === row.id
              ? { ...r, status: "cancelled", updated_at: new Date().toISOString() }
              : r,
          ),
        )
        if (live) router.refresh()
      } else {
        setToast({
          ok: true,
          text: "Leave request cancelled (demo mode — not persisted).",
        })
        setRequests((prev) =>
          prev.map((r) =>
            r.id === row.id
              ? { ...r, status: "cancelled", updated_at: new Date().toISOString() }
              : r,
          ),
        )
      }
    } catch (err) {
      setToast({
        ok: false,
        text: err instanceof Error ? err.message : "Cancellation failed.",
      })
    } finally {
      setCancelBusy(null)
    }
  }

  const stats = useMemo(
    () => ({
      pending: requests.filter((r) => r.status === "pending").length,
      approved: requests.filter((r) => r.status === "approved").length,
      upcoming: holidays.filter((h) => h.holiday_date >= "2026-12-12").length,
      balanceRows: balances.length,
    }),
    [requests, balances, holidays],
  )

  const filteredRequests = useMemo(() => {
    const q = query.trim().toLowerCase()
    return requests.filter((r) => {
      if (statusFilter !== ALL && r.status !== statusFilter) return false
      if (q) {
        const haystack = `${r.employee_name} ${r.leave_type_name} ${r.reason ?? ""}`.toLowerCase()
        if (!haystack.includes(q)) return false
      }
      return true
    })
  }, [requests, statusFilter, query])

  const filteredBalances = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return balances
    return balances.filter((b) =>
      `${b.employee_name} ${b.leave_type_name}`.toLowerCase().includes(q),
    )
  }, [balances, query])

  // Current user's balances for the submit form
  const myBalances = useMemo(() => {
    if (!employeeId) return []
    return balances.filter((b) => b.employee_id === employeeId)
  }, [balances, employeeId])

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: "requests", label: "Requests", count: requests.length },
    { id: "balances", label: "Balances", count: balances.length },
    { id: "holidays", label: "Holidays", count: holidays.length },
    { id: "submit", label: "Submit Request", count: 0 },
  ]

  return (
    <div className="space-y-6">
      {/* Summary */}
      <section aria-label="Leave statistics" className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard label="Pending requests" value={stats.pending} icon={Clock3} tone="amber" />
        <StatCard label="Approved requests" value={stats.approved} icon={CheckCircle2} tone="emerald" />
        <StatCard label="Balance records" value={stats.balanceRows} icon={CalendarDays} tone="indigo" />
        <StatCard label="Upcoming holidays" value={stats.upcoming} icon={CalendarX} tone="slate" />
      </section>

      {/* Tabs + filters */}
      <section
        aria-label="Leave data"
        className="overflow-hidden rounded-2xl bg-surface shadow-sm ring-1 ring-border"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-6">
          <div className="flex gap-1" role="tablist" aria-label="Leave data views">
            {tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                type="button"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={cn(
                  "inline-flex min-h-[40px] items-center gap-2 rounded-full px-3.5 text-sm font-medium transition-colors",
                  tab === t.id
                    ? "bg-indigo-50 text-indigo-700"
                    : "text-slate-600 hover:bg-slate-50",
                )}
              >
                {t.label}
                {t.count > 0 && (
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[11px] font-semibold",
                      tab === t.id ? "bg-indigo-100 text-indigo-700" : "bg-slate-100 text-slate-500",
                    )}
                  >
                    {t.count}
                  </span>
                )}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {tab === "requests" && (
              <select
                aria-label="Filter by request status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="h-9 rounded-lg border border-border bg-white px-2.5 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
              >
                <option value={ALL}>All statuses</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
                <option value="cancelled">Cancelled</option>
              </select>
            )}
            <input
              type="search"
              aria-label="Search leave records"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search..."
              className="h-9 w-40 rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition placeholder:text-muted focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 sm:w-56"
            />
          </div>
        </div>

        {/* Requests table */}
        {tab === "requests" && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-border bg-slate-50/70 text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-5 py-3 font-medium">Employee</th>
                  <th className="px-5 py-3 font-medium">Type</th>
                  <th className="px-5 py-3 font-medium">Dates</th>
                  <th className="px-5 py-3 font-medium">Days</th>
                  <th className="px-5 py-3 font-medium">Reason</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredRequests.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-10 text-center text-muted">
                      No leave requests match the current filters.
                    </td>
                  </tr>
                ) : (
                  filteredRequests.map((r) => (
                    <tr
                      key={r.id}
                      className="border-b border-border/60 last:border-0 hover:bg-slate-50/50"
                    >
                      <td className="whitespace-nowrap px-5 py-3 font-medium text-foreground">
                        {r.employee_name}
                        <span className="block text-[10px] text-muted">{r.employee_code}</span>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-slate-600">
                        {r.leave_type_name}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-slate-600">
                        {fmtDate(r.start_date)} → {fmtDate(r.end_date)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-slate-600">
                        {Number(r.days_requested)} ({daysBetween(r.start_date, r.end_date)} cal.)
                      </td>
                      <td className="max-w-[220px] truncate px-5 py-3 text-slate-600">
                        {r.reason ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3">
                        <StatusPill status={r.status} />
                      </td>
                      <td className="px-5 py-3 text-right">
                        {r.status === "pending" &&
                        canDecide &&
                        (canDecideOwn ||
                          (employeeId !== null && r.employee_id !== employeeId)) ? (
                          <span className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() => decide(r, "approved")}
                              title="Approve request"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white shadow-sm transition hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-200 disabled:opacity-50"
                            >
                              {busy === r.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              <span className="sr-only">Approve</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy !== null}
                              onClick={() => decide(r, "rejected")}
                              title="Reject request"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white text-rose-600 shadow-sm ring-1 ring-inset ring-rose-200 transition hover:bg-rose-50 focus:outline-none focus:ring-2 focus:ring-rose-100 disabled:opacity-50"
                            >
                              {busy === r.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <X className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              <span className="sr-only">Reject</span>
                            </button>
                          </span>
                        ) : r.employee_id === employeeId && r.status === "pending" && live ? (
                          <button
                            type="button"
                            disabled={cancelBusy !== null}
                            onClick={() => handleCancelRequest(r)}
                            title="Cancel request"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white text-amber-600 shadow-sm ring-1 ring-inset ring-amber-200 transition hover:bg-amber-50 focus:outline-none focus:ring-2 focus:ring-amber-100 disabled:opacity-50"
                          >
                            {cancelBusy === r.id ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            <span className="sr-only">Cancel</span>
                          </button>
                        ) : (
                          <span className="text-xs text-muted">
                            {r.status === "pending" ? "Awaiting approver" : "—"}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Submit Request Form */}
        {tab === "submit" && (
          <div className="p-4 sm:p-6 max-w-xl mx-auto">
            <h3 className="text-lg font-semibold text-foreground mb-4">Submit Leave Request</h3>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label htmlFor="leave_type_id" className="block text-sm font-medium text-foreground mb-1">
                  Leave Type <span className="text-rose-500">*</span>
                </label>
                <select
                  id="leave_type_id"
                  value={submitForm.leave_type_id}
                  onChange={(e) => setSubmitForm({ ...submitForm, leave_type_id: e.target.value })}
                  required
                  className="w-full h-9 rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                >
                  <option value="">Select leave type</option>
                  {myBalances.map((b) => (
                    <option key={b.leave_type_id} value={b.leave_type_id}>
                      {b.leave_type_name} (Available: {Number(b.entitled_days) + Number(b.carried_over_days) - Number(b.used_days) - Number(b.pending_days)} days)
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="start_date" className="block text-sm font-medium text-foreground mb-1">
                    Start Date <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="start_date"
                    type="date"
                    value={submitForm.start_date}
                    onChange={(e) => setSubmitForm({ ...submitForm, start_date: e.target.value })}
                    required
                    min={new Date().toISOString().split("T")[0]}
                    className="w-full h-9 rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
                <div>
                  <label htmlFor="end_date" className="block text-sm font-medium text-foreground mb-1">
                    End Date <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="end_date"
                    type="date"
                    value={submitForm.end_date}
                    onChange={(e) => setSubmitForm({ ...submitForm, end_date: e.target.value })}
                    required
                    min={submitForm.start_date || new Date().toISOString().split("T")[0]}
                    className="w-full h-9 rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="reason" className="block text-sm font-medium text-foreground mb-1">
                  Reason (optional)
                </label>
                <textarea
                  id="reason"
                  value={submitForm.reason}
                  onChange={(e) => setSubmitForm({ ...submitForm, reason: e.target.value })}
                  rows={3}
                  maxLength={2000}
                  className="w-full h-24 rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 resize-none"
                  placeholder="Brief reason for leave..."
                />
              </div>

              {submitError && (
                <p className="text-sm text-rose-600 flex items-center gap-1.5" role="alert">
                  <AlertCircle className="h-4 w-4" aria-hidden="true" />
                  {submitError}
                </p>
              )}

              <div className="flex items-center gap-3 pt-2">
                <button
                  type="submit"
                  disabled={submitBusy}
                  className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-200 disabled:opacity-50"
                >
                  {submitBusy ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      Submitting...
                    </>
                  ) : (
                    <>
                      <Plus className="h-4 w-4" aria-hidden="true" />
                      Submit Request
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setTab("requests")}
                  className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-white px-4 text-sm font-medium text-slate-600 shadow-sm ring-1 ring-inset ring-slate-200 transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-slate-100"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                  Cancel
                </button>
              </div>

              <p className="text-xs text-muted">
                Working days are calculated automatically excluding weekends (Sat/Sun) and public holidays.
                The requested days will be reserved from your available balance until approved or rejected.
              </p>
            </form>
          </div>
        )}

        {/* Balances table */}
        {tab === "balances" && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-border bg-slate-50/70 text-left text-xs uppercase tracking-wide text-muted">
                  <th className="px-5 py-3 font-medium">Employee</th>
                  <th className="px-5 py-3 font-medium">Type</th>
                  <th className="px-5 py-3 font-medium">Entitled + carried</th>
                  <th className="px-5 py-3 font-medium">Used</th>
                  <th className="px-5 py-3 font-medium">Pending</th>
                  <th className="px-5 py-3 font-medium">Remaining</th>
                  <th className="px-5 py-3 font-medium">Utilisation</th>
                </tr>
              </thead>
              <tbody>
                {filteredBalances.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-10 text-center text-muted">
                      No leave balances match the current search.
                    </td>
                  </tr>
                ) : (
                  filteredBalances.map((b) => {
                    const total = Number(b.entitled_days) + Number(b.carried_over_days)
                    const used = Number(b.used_days)
                    const pending = Number(b.pending_days)
                    const available = total - used - pending
                    const pct = total > 0 ? Math.min(100, Math.round(((used + pending) / total) * 100)) : 0
                    return (
                      <tr
                        key={b.id}
                        className="border-b border-border/60 last:border-0 hover:bg-slate-50/50"
                      >
                        <td className="whitespace-nowrap px-5 py-3 font-medium text-foreground">
                          {b.employee_name}
                          <span className="block text-[10px] text-muted">{b.employee_code}</span>
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-slate-600">
                          {b.leave_type_name} · {b.year}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-slate-600">
                          {Number(b.entitled_days)} + {Number(b.carried_over_days)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-slate-600">
                          {used}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-amber-600 font-medium">
                          {pending}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 font-semibold text-foreground">
                          {available}
                        </td>
                        <td className="px-5 py-3">
                          <div className="flex items-center gap-2">
                            <div
                              className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-100"
                              role="img"
                              aria-label={`${pct}% utilised`}
                            >
                              <div
                                className={cn(
                                  "h-full rounded-full",
                                  pct > 80 ? "bg-rose-500" : pct > 50 ? "bg-amber-500" : "bg-emerald-500",
                                )}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="w-9 text-right text-xs text-muted">{pct}%</span>
                          </div>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Holidays list */}
        {tab === "holidays" && (
          <ul className="divide-y divide-border">
            {holidays.map((h) => (
              <li
                key={h.id}
                className="flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-slate-50/50"
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700">
                    <CalendarDays className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div>
                    <p className="text-sm font-medium text-foreground">{h.name}</p>
                    <p className="text-xs text-muted">{fmtDate(h.holiday_date)}</p>
                  </div>
                </div>
                <span
                  className={cn(
                    "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset",
                    h.is_optional
                      ? "bg-sky-50 text-sky-700 ring-sky-200"
                      : "bg-emerald-50 text-emerald-700 ring-emerald-200",
                  )}
                >
                  {h.is_optional ? "Optional" : "Public holiday"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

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
