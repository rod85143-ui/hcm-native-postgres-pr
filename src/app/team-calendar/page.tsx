/**
 * HCM-T15: Team Calendar page (modern UI).
 *
 * Server component that renders a month-view calendar of attendance and leave
 * for the viewer's reporting scope (direct reports + self, or org-wide for HR
 * admin / Head/Chief titles).
 *
 * Queries are indexed via migration 00030 (idx_attendance_daily_emp_date_status,
 * idx_leave_requests_emp_date_status).
 */

import type { Metadata } from "next"
import {
  getTeamCalendar,
  CalendarDay,
  getVisibilityScope,
  getHolidayCalendar,
} from "@/lib/data"
import { getLiveSupabaseClient } from "@/lib/supabase/server"
import { isLocalDemoMode } from "@/lib/app-config"
import {
  Calendar as CalendarIcon,
  Users as UsersIcon,
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
} from "lucide-react"

export const metadata: Metadata = {
  title: "Team Calendar · Premium BPO HCM",
  description: "Team attendance and leave calendar scoped to your reporting line.",
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function formatMonthYear(date: Date): string {
  return date.toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
}

function formatDayShort(date: Date): string {
  return date.toLocaleDateString("en-GB", {
    weekday: "short",
    timeZone: "UTC",
  })
}

function formatDayNumber(date: Date): string {
  return date.getDate().toString()
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

function isWeekend(date: Date): boolean {
  const day = date.getDay()
  return day === 0 || day === 6
}

function startOfMonth(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))
}

function endOfMonth(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  )
}

function addDays(date: Date, days: number): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + days))
}

function eachDayOfInterval({ start, end }: { start: Date; end: Date }): Date[] {
  const days: Date[] = []
  let current = new Date(start)
  while (current <= end) {
    days.push(new Date(current))
    current = addDays(current, 1)
  }
  return days
}

function getEntryBadge(entry: CalendarDay): {
  label: string
  className: string
} {
  if (entry.is_holiday) {
    return { label: "H", className: "bg-amber-100 text-amber-700 border-amber-200" }
  }
  if (entry.leave_status) {
    const s = entry.leave_status.toLowerCase()
    if (s.includes("approved")) return { label: "L", className: "bg-rose-100 text-rose-700 border-rose-200" }
    if (s.includes("pending")) return { label: "L", className: "bg-amber-100 text-amber-700 border-amber-200" }
    if (s.includes("rejected")) return { label: "L", className: "bg-slate-100 text-slate-700 border-slate-200" }
    return { label: "L", className: "bg-rose-100 text-rose-700 border-rose-200" }
  }
  if (entry.attendance_status === "late") return { label: "L", className: "bg-amber-100 text-amber-700 border-amber-200" }
  if (entry.attendance_status === "absent") return { label: "A", className: "bg-rose-100 text-rose-700 border-rose-200" }
  if (entry.attendance_status === "remote") return { label: "R", className: "bg-blue-100 text-blue-700 border-blue-200" }
  return { label: "P", className: "bg-emerald-100 text-emerald-700 border-emerald-200" }
}

export default async function TeamCalendarPage() {
  const supabase = await getLiveSupabaseClient()
  const scope = await getVisibilityScope()

  if (!supabase && !isLocalDemoMode()) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px]">
        <div className="flex flex-col items-center justify-center text-center p-8">
          <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center mb-4">
            <CalendarIcon className="w-6 h-6 text-slate-500" />
          </div>
          <h2 className="text-xl font-semibold text-foreground">Team Calendar</h2>
          <p className="text-sm text-muted mt-2">
            Live calendar requires a signed-in Supabase session.
          </p>
        </div>
      </div>
    )
  }

  const today = new Date()
  const monthStart = formatDate(startOfMonth(today))
  const monthEnd = formatDate(endOfMonth(today))
  const firstOfMonth = new Date(monthStart)
  const days = eachDayOfInterval({ start: new Date(monthStart), end: new Date(monthEnd) })

  const flatEntries: CalendarDay[] = supabase
    ? await getTeamCalendar(supabase, scope, monthStart, monthEnd)
    : []

  const holidayEntries: CalendarDay[] = supabase
    ? await getHolidayCalendar(supabase, monthStart, monthEnd).then((hs) =>
        hs.map((h) => ({
          date: h.date,
          employee_id: "",
          employee_name: "",
          attendance_status: null,
          leave_status: null,
          is_holiday: true,
          holiday_name: h.name,
        }))
      )
    : []

  const byDate = new Map<string, CalendarDay[]>()
  for (const cd of [...flatEntries, ...holidayEntries]) {
    const existing = byDate.get(cd.date) ?? []
    existing.push(cd)
    byDate.set(cd.date, existing)
  }

  // Count stats for header cards
  const totalEntries = flatEntries.length
  const presentCount = flatEntries.filter(e => e.attendance_status === "present").length
  const leaveCount = flatEntries.filter(e => e.leave_status || e.attendance_status === "absent").length
  const holidayCount = [...flatEntries, ...holidayEntries].filter(e => e.is_holiday).length

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6">
        <div>
          <div className="flex items-center gap-3 mb-1">
            <div className="w-10 h-10 rounded-xl bg-indigo-100 flex items-center justify-center text-indigo-600">
              <UsersIcon className="w-5 h-5" />
            </div>
            <h1 className="text-2xl font-bold text-foreground tracking-tight">Team Calendar</h1>
          </div>
          <p className="text-sm text-muted">
            Attendance and leave for your reporting scope — {formatMonthYear(firstOfMonth)}
          </p>
        </div>

        <div className="flex items-center gap-4">
          <button
            className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-3 py-2 text-sm font-medium text-foreground shadow-sm transition hover:bg-slate-50 disabled:opacity-50 disabled:pointer-events-none"
            aria-label="Previous month"
          >
            <ChevronLeftIcon className="w-4 h-4" />
            <span className="font-medium">Previous</span>
          </button>
          <span className="px-3 py-1 rounded-md bg-slate-100 text-xs font-medium text-slate-700 border border-slate-200">
            {formatMonthYear(firstOfMonth)}
          </span>
          <button
            className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-3 py-2 text-sm font-medium text-foreground shadow-sm transition hover:bg-slate-50 disabled:opacity-50 disabled:pointer-events-none"
            aria-label="Next month"
          >
            <span className="font-medium">Next</span>
            <ChevronRightIcon className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Stats cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="rounded-xl border border-border bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-muted">Total Entries</p>
              <p className="text-2xl font-bold text-foreground">{totalEntries}</p>
            </div>
            <div className="w-8 h-8 rounded-full bg-indigo-50 flex items-center justify-center text-indigo-600">
              <span className="text-[10px] font-bold">{totalEntries}</span>
            </div>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-muted">Present</p>
              <p className="text-2xl font-bold text-foreground">{presentCount}</p>
            </div>
            <div className="w-8 h-8 rounded-full bg-emerald-50 flex items-center justify-center text-emerald-600">
              <span className="text-[10px] font-bold">{presentCount}</span>
            </div>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-muted">Leave</p>
              <p className="text-2xl font-bold text-foreground">{leaveCount}</p>
            </div>
            <div className="w-8 h-8 rounded-full bg-rose-50 flex items-center justify-center text-rose-600">
              <span className="text-[10px] font-bold">{leaveCount}</span>
            </div>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-muted">Holidays</p>
              <p className="text-2xl font-bold text-foreground">{holidayCount}</p>
            </div>
            <div className="w-8 h-8 rounded-full bg-amber-50 flex items-center justify-center text-amber-600">
              <span className="text-[10px] font-bold">{holidayCount}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Calendar grid */}
      <div className="rounded-xl border border-border bg-white shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] border-collapse">
            <thead>
              <tr>
                <th className="h-10 px-3 text-left text-xs font-semibold text-uppercase text-muted">
                  Employee
                </th>
                {days.map((d) => (
                  <th
                    key={formatDate(d)}
                    className="h-10 w-10 px-2 text-center text-xs font-semibold text-uppercase text-muted border-t border-slate-100"
                  >
                    <div className="flex flex-col items-center gap-1">
                      <span className={isWeekend(d) ? "text-amber-600" : "text-slate-500"}>
                        {formatDayShort(d)}
                      </span>
                      <span className="text-[10px] font-bold text-slate-400">
                        {formatDayNumber(d)}
                      </span>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {days.map((day) => {
                const dateStr = formatDate(day)
                const isToday = isSameDay(day, today)
                const colEntries = byDate.get(dateStr) ?? []
                const isWeekendDay = isWeekend(day)
                return (
                  <tr
                    key={dateStr}
                    className={`border-b border-slate-100 ${isToday ? "bg-indigo-25" : ""} ${isWeekendDay ? "bg-slate-25" : ""} hover:bg-slate-25 transition`}
                  >
                    <td className="h-12 px-3 text-left text-xs font-medium">
                      <span className={`block ${isToday ? "text-indigo-700 font-bold" : "text-slate-600"}`}>
                        {formatDayNumber(day)}
                      </span>
                      <span className={`block text-[10px] ${isWeekendDay ? "text-amber-500" : "text-slate-400"}`}>
                        {isWeekendDay ? "Weekend" : ""}
                      </span>
                    </td>
                    {days.map((colDay) => {
                      const colDateStr = formatDate(colDay)
                      const isSame = dateStr === colDateStr
                      const entries = byDate.get(colDateStr) ?? []
                      return (
                        <td
                          key={colDateStr}
                          className={`h-12 w-10 text-center border-l border-slate-100/50 ${
                            isWeekendDay ? "bg-slate-25" : ""
                          } ${isSame ? "bg-indigo-50" : ""}`}
                        >
                          <div className="flex flex-col items-center gap-0.5">
                            {entries.length > 0 ? (
                              entries.map((entry, idx) => (
                                <span
                                  key={idx}
                                  className={`inline-flex items-center justify-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-semibold border ${getEntryBadge(entry).className}`}
                                >
                                  {getEntryBadge(entry).label}
                                </span>
                              ))
                            ) : (
                              isWeekendDay ? (
                                <span className="text-[9px] text-slate-300 italic">W</span>
                              ) : (
                                <span className="text-[9px] text-slate-200">–</span>
                              )
                            )}
                          </div>
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Legend */}
      <div className="rounded-xl border border-border bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center gap-6">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-200">P</span>
            <span className="text-sm text-muted">Present</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700 border border-rose-200">A</span>
            <span className="text-sm text-muted">Absent</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700 border border-amber-200">L</span>
            <span className="text-sm text-muted">Late / Leave</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-700 border border-blue-200">R</span>
            <span className="text-sm text-muted">Remote</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700 border border-amber-200">H</span>
            <span className="text-sm text-muted">Holiday</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 border border-slate-200">–</span>
            <span className="text-sm text-muted">No Data</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center justify-center rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600 border border-slate-200 italic">W</span>
            <span className="text-sm text-muted">Weekend</span>
          </div>
        </div>
      </div>
    </div>
  )
}
