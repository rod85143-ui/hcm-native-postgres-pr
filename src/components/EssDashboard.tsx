"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import {
  ArrowUpRight,
  CalendarDays,
  ClipboardList,
  Clock3,
  FileWarning,
  UserRound,
} from "lucide-react"
import ApprovalsInbox from "@/components/ApprovalsInbox"
import { AttendanceFlagChart } from "@/components/charts"
import type { DashboardData } from "@/lib/data"

type Period = "current" | "previous"
type Metric = "hours" | "days"

function getMonthPeriod(referenceDate: string, period: Period) {
  const reference = new Date(`${referenceDate}T00:00:00Z`)
  const monthOffset = period === "current" ? 0 : -1
  const year = reference.getUTCFullYear()
  const month = reference.getUTCMonth() + monthOffset
  const start = new Date(Date.UTC(year, month, 1))
  const end = new Date(Date.UTC(year, month + 1, 0))
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  }
}

function shortDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    timeZone: "UTC",
  })
}

function statusLabel(status: string | null) {
  if (!status) return "Missing entry"
  return status.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function formatBalance(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, "").replace(/\.$/, "")
}

function CardHeading({
  icon: Icon,
  children,
}: {
  icon: typeof CalendarDays
  children: React.ReactNode
}) {
  return (
    <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
      <Icon className="h-4 w-4 text-indigo-600" aria-hidden="true" />
      {children}
    </h2>
  )
}

export default function EssDashboard({
  data,
  referenceDate,
}: {
  data: DashboardData
  referenceDate: string
}) {
  const employees = useMemo(() => {
    const byId = new Map<string, string>()
    for (const row of data.attendanceRows) {
      byId.set(row.employee_id, row.employee_name)
    }
    return [...byId.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [data.attendanceRows])

  const [selectedEmployeeId, setSelectedEmployeeId] = useState(
    data.employeeId ?? employees[0]?.id ?? "",
  )
  const [period, setPeriod] = useState<Period>("current")
  const [metric, setMetric] = useState<Metric>("hours")
  const activeEmployeeId = employees.some((employee) => employee.id === selectedEmployeeId)
    ? selectedEmployeeId
    : data.employeeId ?? employees[0]?.id ?? ""
  const selectedEmployee = employees.find((employee) => employee.id === activeEmployeeId)
  const { startDate, endDate } = getMonthPeriod(referenceDate, period)

  const attendance = data.attendanceRows.filter(
    (row) =>
      row.employee_id === activeEmployeeId &&
      row.work_date >= startDate &&
      row.work_date <= endDate,
  )
  const leaveRequests = data.leaveRequests.filter(
    (request) => request.employee_id === activeEmployeeId,
  )
  const leaveBalances = data.leaveBalances.filter(
    (balance) => balance.employee_id === activeEmployeeId,
  )
  const attendanceRequests = data.attendanceRequests.filter(
    (request) => request.employee_id === activeEmployeeId,
  )
  const missingEntries = attendance.filter(
    (row) =>
      row.status === "absent" ||
      (row.status !== "on_leave" && Boolean(row.first_in) !== Boolean(row.last_out)),
  )
  const requestCounts = {
    pending: leaveRequests.filter((request) => request.status === "pending").length,
    approved: leaveRequests.filter((request) => request.status === "approved").length,
    rejected: leaveRequests.filter((request) => request.status === "rejected").length,
  }
  const pendingLeaveApprovals = data.pendingLeave.filter(
    (request) => request.employee_id !== data.employeeId,
  )
  const pendingAttendanceApprovals = data.pendingAttendance.filter(
    (request) => request.employee_id !== data.employeeId,
  )

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="inline-flex rounded-full border border-indigo-100 bg-indigo-50 px-3 py-1 text-[11px] font-semibold tracking-[0.12em] text-indigo-700">
            ESS DASHBOARD
          </span>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-foreground">
            Welcome back, {data.userName ?? "there"}
          </h1>
          <p className="mt-1 text-sm text-muted">
            Your attendance, leave, and requests in one place.
          </p>
        </div>
        {data.employeeId && (
          <Link
            href={`/profile/${data.employeeId}`}
            className="inline-flex items-center gap-1 text-sm font-medium text-indigo-700 transition hover:text-indigo-900"
          >
            My profile
            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        )}
      </header>

      <section
        aria-labelledby="attendance-flag-heading"
        className="rounded-2xl border border-border bg-white p-4 shadow-sm sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2
              id="attendance-flag-heading"
              className="text-sm font-semibold tracking-wide text-foreground"
            >
              ATTENDANCE FLAG SUMMARY
            </h2>
            <p className="mt-1 text-xs text-muted">
              Daily hours and attendance status for the selected employee.
            </p>
          </div>
          <Link
            href="/attendance"
            className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 transition hover:underline"
          >
            View Attendance Detail
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <label className="block text-xs font-medium text-slate-600">
            Employee
            <select
              value={activeEmployeeId}
              onChange={(event) => setSelectedEmployeeId(event.target.value)}
              disabled={employees.length === 0}
              className="mt-1.5 block w-full rounded-lg border border-indigo-100 bg-indigo-50 px-3 py-2.5 text-sm text-indigo-900 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {employees.length === 0 ? (
                <option value="">No employees with attendance</option>
              ) : (
                employees.map((employee) => (
                  <option key={employee.id} value={employee.id}>
                    {employee.name}
                  </option>
                ))
              )}
            </select>
          </label>
          <label className="block text-xs font-medium text-slate-600">
            Metric
            <select
              value={metric}
              onChange={(event) => setMetric(event.target.value === "days" ? "days" : "hours")}
              className="mt-1.5 block w-full rounded-lg border border-border bg-white px-3 py-2.5 text-sm text-foreground outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
            >
              <option value="hours">Total Worked Hours</option>
              <option value="days">Attendance Days</option>
            </select>
          </label>
          <label className="block text-xs font-medium text-slate-600">
            Period
            <select
              value={period}
              onChange={(event) => setPeriod(event.target.value === "previous" ? "previous" : "current")}
              className="mt-1.5 block w-full rounded-lg border border-indigo-100 bg-indigo-50 px-3 py-2.5 text-sm font-medium text-indigo-900 outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
            >
              <option value="current">Current Month</option>
              <option value="previous">Previous Month</option>
            </select>
          </label>
        </div>

        <div className="relative mt-6">
          {selectedEmployee ? (
            <AttendanceFlagChart
              records={attendance}
              startDate={startDate}
              endDate={endDate}
              metric={metric}
            />
          ) : (
            <p className="rounded-xl bg-slate-50 px-4 py-10 text-center text-sm text-muted">
              Attendance data will appear here when available.
            </p>
          )}
        </div>
      </section>

      <section aria-label="Employee self-service summary" className="grid gap-4 lg:grid-cols-3">
        <article className="rounded-2xl border border-border bg-white p-4 shadow-sm sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <CardHeading icon={FileWarning}>Missing Entry / Absent Entry</CardHeading>
            <span className="rounded-full bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700">
              {missingEntries.length}
            </span>
          </div>
          {missingEntries.length === 0 ? (
            <p className="mt-5 rounded-lg bg-slate-50 px-3 py-4 text-sm text-muted">
              No absent or incomplete attendance entries for this period.
            </p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[380px] text-left text-xs">
                <thead className="border-b border-border text-[10px] uppercase tracking-wide text-muted">
                  <tr>
                    <th className="pb-2 pr-3 font-medium">SNo</th>
                    <th className="pb-2 pr-3 font-medium">Date</th>
                    <th className="pb-2 pr-3 font-medium">Status</th>
                    <th className="pb-2 font-medium">Request</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {missingEntries.slice(0, 6).map((row, index) => (
                    <tr key={row.id}>
                      <td className="py-2.5 pr-3 text-muted">{index + 1}</td>
                      <td className="py-2.5 pr-3 font-medium text-foreground">{shortDate(row.work_date)}</td>
                      <td className="py-2.5 pr-3">
                        <span className="rounded-full bg-rose-50 px-2 py-1 font-medium text-rose-700">
                          {statusLabel(row.status)}
                        </span>
                      </td>
                      <td className="py-2.5">
                        <span className="inline-flex gap-2 whitespace-nowrap">
                          <Link href="/leave" className="font-medium text-indigo-700 hover:underline">Leave</Link>
                          <Link href="/attendance" className="font-medium text-indigo-700 hover:underline">Attendance</Link>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </article>

        <article className="rounded-2xl border border-border bg-white p-4 shadow-sm sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <CardHeading icon={CalendarDays}>Leave Summary</CardHeading>
            <Link href="/leave" className="text-xs font-medium text-indigo-700 hover:underline">
              View leave
            </Link>
          </div>
          {leaveBalances.length === 0 ? (
            <p className="mt-5 rounded-lg bg-slate-50 px-3 py-4 text-sm text-muted">
              No leave balances are available.
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-slate-100">
              {leaveBalances.map((balance) => {
                const entitled = Number(balance.entitled_days) + Number(balance.carried_over_days)
                const remaining = Math.max(
                  0,
                  entitled - Number(balance.used_days) - Number(balance.pending_days),
                )
                return (
                  <li key={balance.id} className="flex items-center justify-between gap-3 py-3">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium text-foreground">
                        {balance.leave_type_name}
                      </span>
                      <span className="text-xs text-muted">
                        {balance.used_days} used · {balance.pending_days} pending
                      </span>
                    </span>
                    <span className="shrink-0 text-lg font-semibold tabular-nums text-foreground">
                      {formatBalance(remaining)}
                      <span className="ml-1 text-xs font-normal text-muted">days</span>
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
        </article>

        <article className="rounded-2xl border border-border bg-white p-4 shadow-sm sm:p-5">
          <div className="flex items-center justify-between gap-3">
            <CardHeading icon={ClipboardList}>My Requests / My Approvals</CardHeading>
            <Clock3 className="h-4 w-4 text-muted" aria-hidden="true" />
          </div>
          <div className="mt-4 space-y-4">
            <div>
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-muted">My requests</p>
              <div className="space-y-2">
                {[
                  ["Pending", requestCounts.pending, "bg-amber-50 text-amber-700"],
                  ["Approved", requestCounts.approved, "bg-emerald-50 text-emerald-700"],
                  ["Rejected", requestCounts.rejected, "bg-rose-50 text-rose-700"],
                ].map(([label, count, tone]) => (
                  <Link
                    key={label}
                    href="/leave"
                    className="flex items-center justify-between rounded-lg px-2.5 py-2 text-sm transition hover:bg-slate-50"
                  >
                    <span className="text-slate-600">{label}</span>
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone}`}>
                      {count}
                    </span>
                  </Link>
                ))}
                <Link
                  href="/attendance"
                  className="flex items-center justify-between rounded-lg px-2.5 py-2 text-sm transition hover:bg-slate-50"
                >
                  <span className="text-slate-600">Attendance corrections</span>
                  <span className="font-semibold tabular-nums text-foreground">
                    {attendanceRequests.length}
                  </span>
                </Link>
              </div>
            </div>
            <div className="border-t border-border pt-3">
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-muted">My approvals</p>
              <Link
                href="/leave"
                className="flex items-center justify-between rounded-lg px-2.5 py-2 text-sm transition hover:bg-slate-50"
              >
                <span className="text-slate-600">Leave requests</span>
                <span className="font-semibold tabular-nums text-foreground">{pendingLeaveApprovals.length}</span>
              </Link>
              <Link
                href="/attendance"
                className="flex items-center justify-between rounded-lg px-2.5 py-2 text-sm transition hover:bg-slate-50"
              >
                <span className="text-slate-600">Attendance requests</span>
                <span className="font-semibold tabular-nums text-foreground">{pendingAttendanceApprovals.length}</span>
              </Link>
            </div>
          </div>
        </article>
      </section>

      <section
        aria-label="Approval inbox"
        className="rounded-2xl border border-border bg-white p-4 shadow-sm sm:p-6"
      >
        <ApprovalsInbox
          pendingLeave={pendingLeaveApprovals}
          pendingAttendance={pendingAttendanceApprovals}
          live={data.stats.dataMode === "supabase"}
        />
      </section>

      {!data.employeeId && (
        <p className="flex items-center gap-2 text-xs text-muted">
          <UserRound className="h-3.5 w-3.5" aria-hidden="true" />
          Demo dashboard — sign in to see your personal records.
        </p>
      )}
    </div>
  )
}
