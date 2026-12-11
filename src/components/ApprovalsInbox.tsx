"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { CalendarDays, Check, Clock3, Loader2, X } from "lucide-react"
import { postDecision, type Decision } from "@/lib/decide"
import { cn } from "@/lib/cn"
import type { AttendanceAdjustmentRow, LeaveRequestWithName } from "@/lib/data"

function fmtDay(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  })
}

export interface InboxItem {
  key: string
  kind: "leave" | "attendance"
  title: string
  detail: string
  date: string
}

/**
 * Combined pending-approvals inbox (leave requests + attendance
 * regularisations) with inline Approve / Reject actions. Used on the
 * dashboard. In live mode decisions POST to the API routes (RLS-enforced);
 * in demo mode the state updates locally for the full interactive demo.
 */
export default function ApprovalsInbox({
  pendingLeave,
  pendingAttendance,
  live,
}: {
  pendingLeave: LeaveRequestWithName[]
  pendingAttendance: AttendanceAdjustmentRow[]
  live: boolean
}) {
  const router = useRouter()
  const [leave, setLeave] = useState(pendingLeave)
  const [attendance, setAttendance] = useState(pendingAttendance)
  const [busy, setBusy] = useState<string | null>(null)
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null)

  const items: InboxItem[] = [
    ...leave.map((r) => ({
      key: `leave-${r.id}`,
      kind: "leave" as const,
      title: `${r.employee_name} · ${r.leave_type_name} leave`,
      detail: `${fmtDay(r.start_date)} → ${fmtDay(r.end_date)} · ${Number(r.days_requested)} day(s)${r.reason ? ` · ${r.reason}` : ""}`,
      date: r.created_at,
    })),
    ...attendance.map((r) => ({
      key: `att-${r.id}`,
      kind: "attendance" as const,
      title: `${r.employee_name} · attendance regularisation`,
      detail: `${fmtDay(r.work_date)} · ${(r.current_status ?? "unknown").replace(/_/g, " ")} → ${r.requested_status.replace(/_/g, " ")}${r.reason ? ` · ${r.reason}` : ""}`,
      date: r.created_at,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date))

  async function decide(item: InboxItem, decision: Decision) {
    if (busy) return
    setBusy(item.key)
    setToast(null)
    const id = item.key.slice(item.kind === "leave" ? 6 : 4)
    try {
      if (live) {
        const message = await postDecision(item.kind, id, decision)
        setToast({ ok: true, text: message })
      } else {
        setToast({
          ok: decision === "approved",
          text:
            decision === "approved"
              ? "Approved (demo mode — not persisted)."
              : "Rejected (demo mode — not persisted).",
        })
      }
      if (item.kind === "leave") {
        setLeave((prev) => prev.filter((r) => `leave-${r.id}` !== item.key))
      } else {
        setAttendance((prev) => prev.filter((r) => `att-${r.id}` !== item.key))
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

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
          Pending approvals
        </h3>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-700 ring-1 ring-inset ring-amber-200">
          <Clock3 className="h-3 w-3" aria-hidden="true" />
          {items.length} waiting
        </span>
      </div>

      <ul className="mt-4 flex-1 divide-y divide-border">
        {items.length === 0 ? (
          <li className="flex flex-col items-center justify-center gap-2 py-10 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
              <Check className="h-5 w-5" aria-hidden="true" />
            </span>
            <p className="text-sm font-medium text-foreground">All caught up</p>
            <p className="text-xs text-muted">
              No pending leave or attendance approvals.
            </p>
          </li>
        ) : (
          items.map((item) => (
            <li key={item.key} className="flex flex-wrap items-start gap-3 py-3.5">
              <span
                className={cn(
                  "mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg",
                  item.kind === "leave"
                    ? "bg-violet-50 text-violet-600"
                    : "bg-sky-50 text-sky-600",
                )}
                aria-hidden="true"
              >
                <CalendarDays className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-foreground">
                  {item.title}
                </span>
                <span className="block text-xs text-muted">{item.detail}</span>
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => decide(item, "approved")}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-200 disabled:opacity-50"
                >
                  {busy === item.key ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Approve
                </button>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => decide(item, "rejected")}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-white px-3 text-xs font-semibold text-rose-600 shadow-sm ring-1 ring-inset ring-rose-200 transition hover:bg-rose-50 focus:outline-none focus:ring-2 focus:ring-rose-100 disabled:opacity-50"
                >
                  {busy === item.key ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Reject
                </button>
              </span>
            </li>
          ))
        )}
      </ul>

      {toast && (
        <p
          role="status"
          className={cn(
            "mt-3 rounded-lg px-3 py-2 text-xs",
            toast.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700",
          )}
        >
          {toast.text}
        </p>
      )}
    </div>
  )
}
