"use client"

import { useEffect, useMemo, useState } from "react"
import { Clock, Fingerprint, Search, Timer, UserX } from "lucide-react"
import StatCard from "@/components/StatCard"
import AttendanceApprovals from "@/components/AttendanceApprovals"
import { StatusDonutChart, TrendLineChart } from "@/components/charts"
import { cn } from "@/lib/cn"
import type { AttendanceAdjustmentRow, AttendanceRow } from "@/lib/data"

const ALL = "all"

const statusPills: Record<string, string> = {
  present: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  remote: "bg-sky-50 text-sky-700 ring-sky-200",
  late: "bg-amber-50 text-amber-700 ring-amber-200",
  absent: "bg-rose-50 text-rose-700 ring-rose-200",
  on_leave: "bg-violet-50 text-violet-700 ring-violet-200",
}

const statusColors: Record<string, string> = {
  present: "#10b981",
  remote: "#0ea5e9",
  late: "#f59e0b",
  absent: "#f43f5e",
  on_leave: "#8b5cf6",
}

type Tab = "records" | "approvals"

function statusLabel(s: string): string {
  return s.replace(/_/g, " ")
}

function fmtHours(minutes: number | null): string {
  if (minutes == null) return "—"
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`
}

function fmtDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
}

export default function AttendanceClient({
  rows: initialRows,
  approvals,
  live,
  decidableIds,
}: {
  rows: AttendanceRow[]
  approvals: AttendanceAdjustmentRow[]
  live: boolean
  /** Employee ids whose requests the viewer may decide (never includes self). */
  decidableIds: string[]
}) {
  const [tab, setTab] = useState<Tab>("records")

  // Honor sidebar deep links (#records / #approvals), including hash changes
  // while already on this page.
  useEffect(() => {
    const sync = () => {
      const h = window.location.hash.replace("#", "")
      if (h === "approvals" || h === "records") {
        setTab(h)
      } else if (decidableIds.length > 0) {
        setTab("approvals")
      }
    }
    sync()
    window.addEventListener("hashchange", sync)
    return () => window.removeEventListener("hashchange", sync)
  }, [decidableIds.length])
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState(ALL)
  const [timeRange, setTimeRange] = useState<
    "day" | "week" | "month" | "date" | "range" | "all"
  >("all")
  const [selectedDate, setSelectedDate] = useState<string>("")
  const [rangeStart, setRangeStart] = useState<string>("")
  const [rangeEnd, setRangeEnd] = useState<string>("")
  // Local copy so demo-mode approvals instantly patch the visible records.
  const [rows, setRows] = useState(initialRows)

  const today = useMemo(
    () => {
      const d = new Date()
      d.setHours(0, 0, 0, 0)
      return d
    },
    [],
  )

  const timeFilteredRows = useMemo(() => {
    if (timeRange === "all") return rows
    const cutoff = new Date(today)
    if (timeRange === "day") {
      return rows.filter((r) => r.work_date === today.toISOString().slice(0, 10))
    }
    if (timeRange === "week") {
      cutoff.setDate(today.getDate() - 6)
      const cutoffStr = cutoff.toISOString().slice(0, 10)
      return rows.filter((r) => r.work_date >= cutoffStr)
    }
    if (timeRange === "month") {
      // calendar month: 1st of current month through today
      const monthStart = new Date(today.getFullYear(), today.getMonth(), 1)
      const cutoffStr = monthStart.toISOString().slice(0, 10)
      return rows.filter((r) => r.work_date >= cutoffStr)
    }
    if (timeRange === "date" && selectedDate) {
      return rows.filter((r) => r.work_date === selectedDate)
    }
    if (timeRange === "range" && rangeStart && rangeEnd) {
      return rows.filter(
        (r) => r.work_date >= rangeStart && r.work_date <= rangeEnd,
      )
    }
    return rows
  }, [rows, timeRange, selectedDate, rangeStart, rangeEnd, today])

  const stats = useMemo(() => {
    const worked = timeFilteredRows.filter((r) =>
      ["present", "remote", "late"].includes(r.status ?? ""),
    )
    const totalMinutes = worked.reduce(
      (sum, r) => sum + (r.minutes_worked ?? 0),
      0,
    )
    return {
      records: timeFilteredRows.length,
      avgHours: worked.length ? totalMinutes / worked.length / 60 : 0,
      late: timeFilteredRows.filter((r) => r.status === "late").length,
      absent: timeFilteredRows.filter((r) => r.status === "absent").length,
    }
  }, [timeFilteredRows])

  const statuses = useMemo(
    () =>
      [
        ...new Set(
          timeFilteredRows.map((r) => r.status).filter(Boolean) as string[],
        ),
      ].sort(),
    [timeFilteredRows],
  )

  const trend = useMemo(() => {
    const byDate = new Map<string, { attended: number; base: number }>()
    for (const r of timeFilteredRows) {
      const s = r.status ?? "unknown"
      const b = byDate.get(r.work_date) ?? { attended: 0, base: 0 }
      if (s !== "on_leave") {
        b.base += 1
        if (["present", "remote", "late"].includes(s)) b.attended += 1
      }
      byDate.set(r.work_date, b)
    }
    return [...byDate.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .slice(-10)
      .map(([date, { attended, base }]) => ({
        date,
        rate: base > 0 ? Math.round((attended / base) * 1000) / 10 : 0,
      }))
  }, [timeFilteredRows])

  const statusMix = useMemo(() => {
    const counts = new Map<string, number>()
    for (const r of timeFilteredRows) {
      const s = r.status ?? "unknown"
      counts.set(s, (counts.get(s) ?? 0) + 1)
    }
    return [...counts.entries()]
      .filter(([s]) => statusColors[s])
      .sort((a, b) => b[1] - a[1])
      .map(([label, value]) => ({ label, value, color: statusColors[label] }))
  }, [timeFilteredRows])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return timeFilteredRows.filter((r) => {
      if (q) {
        const haystack = `${r.employee_name} ${r.department ?? ""}`.toLowerCase()
        if (!haystack.includes(q)) return false
      }
      if (status !== ALL && r.status !== status) return false
      return true
    })
  }, [timeFilteredRows, query, status])

  /** Patch a record when a demo-mode regularisation is approved. */
  const handleApplied = (
    employeeId: string,
    workDate: string,
    patch: { status: string; first_in: string | null; last_out: string | null; minutes_worked: number | null },
  ) => {
    setRows((prev) =>
      prev.map((r) =>
        r.employee_id === employeeId && r.work_date === workDate
          ? { ...r, ...patch }
          : r,
      ),
    )
  }

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: "records", label: "Daily records", count: timeFilteredRows.length },
    {
      id: "approvals",
      label: decidableIds.length > 0 ? "Approvals inbox" : "My requests",
      count: approvals.filter((a) => a.status === "pending").length,
    },
  ]

  return (
    <div className="space-y-6">
      {/* Tabs */}
      <div className="flex gap-1" role="tablist" aria-label="Attendance views">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              "inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors",
              tab === t.id
                ? "bg-indigo-50 text-indigo-700"
                : "text-slate-600 hover:bg-slate-50",
            )}
          >
            {t.label}
            <span
              className={cn(
                "rounded-full px-1.5 py-0.5 text-[11px] font-semibold",
                tab === t.id
                  ? "bg-indigo-100 text-indigo-700"
                  : "bg-slate-100 text-slate-500",
              )}
            >
              {t.count}
            </span>
          </button>
        ))}
      </div>

      {tab === "approvals" ? (
        <AttendanceApprovals
          approvals={approvals}
          live={live}
          decidableIds={decidableIds}
          onApplied={handleApplied}
        />
      ) : (
        <>
          {/* Summary stats */}
          <section aria-label="Attendance statistics" className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <StatCard label="Records in view" value={stats.records} icon={Fingerprint} tone="indigo" />
            <StatCard label="Avg hours / day" value={`${stats.avgHours.toFixed(1)}h`} icon={Timer} tone="emerald" />
            <StatCard label="Late arrivals" value={stats.late} icon={Clock} tone="amber" />
            <StatCard label="Absences" value={stats.absent} icon={UserX} tone="rose" />
          </section>

          {/* Interactive graphs */}
          <div className="grid gap-6 lg:grid-cols-5">
            <section
              aria-label="Attendance trend chart"
              className="rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-border sm:p-6 lg:col-span-3"
            >
              <h3 className="text-sm font-semibold text-foreground">Attendance trend</h3>
              <p className="mb-4 text-xs text-muted">
                Daily rate vs the 90% target — hover the line for details
              </p>
              <TrendLineChart data={trend} target={90} height={220} />
            </section>
            <section
              aria-label="Status mix chart"
              className="rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-border sm:p-6 lg:col-span-2"
            >
              <h3 className="text-sm font-semibold text-foreground">Status mix</h3>
              <p className="mb-4 text-xs text-muted">All records in view</p>
              <StatusDonutChart
                data={statusMix}
                centerLabel="records"
                centerValue={rows.length}
              />
            </section>
          </div>

          {/* Filters */}
          <section
            aria-label="Attendance filters"
            className="rounded-2xl bg-surface p-4 shadow-sm ring-1 ring-border sm:p-6"
          >
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div className="relative lg:col-span-2">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
                  aria-hidden="true"
                />
                <label htmlFor="attendance-search" className="sr-only">
                  Search by name or department
                </label>
                <input
                  id="attendance-search"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search name or department..."
                  className="h-10 w-full rounded-lg border border-border bg-white pl-9 pr-3 text-sm text-foreground shadow-sm outline-none transition placeholder:text-muted focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                />
              </div>
              <div>
                <label htmlFor="attendance-status" className="sr-only">
                  Filter by status
                </label>
                <select
                  id="attendance-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  className="h-10 w-full rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                >
                  <option value={ALL}>All statuses</option>
                  {statuses.map((s) => (
                    <option key={s} value={s}>
                      {statusLabel(s)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="attendance-time-range" className="sr-only">
                  Filter by time range
                </label>
                <select
                  id="attendance-time-range"
                  value={timeRange}
                  onChange={(e) => setTimeRange(e.target.value as "day" | "week" | "month" | "date" | "range" | "all")}
                  className="h-10 w-full rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                >
                  <option value="all">All time</option>
                  <option value="month">This month</option>
                  <option value="week">This week</option>
                  <option value="day">Today</option>
                  <option value="date">Selected date</option>
                  <option value="range">Selected date range</option>
                </select>
              </div>
              {timeRange === "date" && (
                <div>
                  <label htmlFor="attendance-selected-date" className="sr-only">
                    Filter by date
                  </label>
                  <input
                    id="attendance-selected-date"
                    type="date"
                    value={selectedDate}
                    onChange={(e) => setSelectedDate(e.target.value)}
                    className="h-10 w-full rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
              )}
              {timeRange === "range" && (
                <div className="flex gap-2">
                  <input
                    id="attendance-range-start"
                    type="date"
                    value={rangeStart}
                    onChange={(e) => setRangeStart(e.target.value)}
                    className="h-10 rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                  />
                  <span className="self-center text-xs text-muted text-nowrap">to</span>
                  <input
                    id="attendance-range-end"
                    type="date"
                    value={rangeEnd}
                    onChange={(e) => setRangeEnd(e.target.value)}
                    className="h-10 rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                  />
                </div>
              )}
            </div>
          </section>

          {/* Table */}
          <section
            aria-label="Attendance records"
            className="overflow-hidden rounded-2xl bg-surface shadow-sm ring-1 ring-border"
          >
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="border-b border-border bg-slate-50/70 text-left text-xs uppercase tracking-wide text-muted">
                    <th className="px-5 py-3 font-medium">Date</th>
                    <th className="px-5 py-3 font-medium">Employee</th>
                    <th className="px-5 py-3 font-medium">Department</th>
                    <th className="px-5 py-3 font-medium">First in</th>
                    <th className="px-5 py-3 font-medium">Last out</th>
                    <th className="px-5 py-3 font-medium">Worked</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-5 py-10 text-center text-muted">
                        No attendance records match the current filters.
                      </td>
                    </tr>
                  ) : (
                    filtered.slice(0, 100).map((r) => (
                      <tr
                        key={r.id}
                        className="border-b border-border/60 last:border-0 hover:bg-slate-50/50"
                      >
                        <td className="whitespace-nowrap px-5 py-3 text-slate-600">
                          {fmtDate(r.work_date)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 font-medium text-foreground">
                          {r.employee_name}
                          <span className="block text-[10px] text-muted">{r.employee_code}</span>
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-slate-600">
                          {r.department ?? "—"}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 font-mono text-xs text-slate-600">
                          {r.first_in ?? "—"}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 font-mono text-xs text-slate-600">
                          {r.last_out ?? "—"}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3 text-slate-600">
                          {fmtHours(r.minutes_worked)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-3">
                          <span
                            className={cn(
                              "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ring-1 ring-inset",
                              statusPills[r.status ?? ""] ?? "bg-slate-100 text-slate-600 ring-slate-200",
                            )}
                          >
                            {statusLabel(r.status ?? "unknown")}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {filtered.length > 100 && (
              <p className="border-t border-border px-5 py-3 text-xs text-muted">
                Showing the 100 most recent of {filtered.length} matching records.
              </p>
            )}
          </section>
        </>
      )}
    </div>
  )
}
