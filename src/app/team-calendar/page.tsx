/**
 * HCM-T15: Team Calendar page.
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
} from "@/lib/data"
import { getLiveSupabaseClient } from "@/lib/supabase/server"
import { isLocalDemoMode } from "@/lib/app-config"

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

export default async function TeamCalendarPage() {
  const supabase = await getLiveSupabaseClient()
  const scope = await getVisibilityScope()

  if (!supabase && !isLocalDemoMode()) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold text-foreground">Team Calendar</h1>
        <p className="text-sm text-muted">
          Live calendar requires a signed-in Supabase session.
        </p>
      </div>
    )
  }

  const today = new Date()
  const monthStart = formatDate(startOfMonth(today))
  const monthEnd = formatDate(endOfMonth(today))

  const days = eachDayOfInterval({
    start: new Date(monthStart),
    end: new Date(monthEnd),
  })

  // Flat list of calendar entries from the indexed query.
  const flatEntries: CalendarDay[] = supabase
    ? await getTeamCalendar(supabase, scope, monthStart, monthEnd)
    : []

  // Group entries by date for cell rendering.
  const byDate = new Map<string, CalendarDay[]>()
  for (const cd of flatEntries) {
    const existing = byDate.get(cd.date) ?? []
    existing.push(cd)
    byDate.set(cd.date, existing)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Team Calendar</h1>
          <p className="text-sm text-muted">
            Attendance and leave for your reporting scope ({formatMonthYear(
              new Date(monthStart),
            )}).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button className="rounded-lg border border-border bg-white px-3 py-2 text-sm text-foreground shadow-sm transition hover:bg-slate-50">
            <span className="mr-2">←</span> Previous
          </button>
          <span className="text-sm font-medium text-foreground">
            {formatMonthYear(new Date(monthStart))}
          </span>
          <button className="rounded-lg border border-border bg-white px-3 py-2 text-sm text-foreground shadow-sm transition hover:bg-slate-50">
            Next <span className="ml-2">→</span>
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-border bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border">
              <th className="h-12 text-left text-xs font-semibold text-muted">Date</th>
              {days.map((d) => (
                <th key={formatDate(d)} className="h-12 text-center text-xs font-semibold text-muted">
                  {formatDayShort(d)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((day) => {
              const dateStr = formatDate(day)
              const isToday = isSameDay(day, today)
              return (
                <tr
                  key={dateStr}
                  className={`border-b border-slate-50/50 ${
                    isToday ? "bg-indigo-50" : ""
                  }`}
                >
                  <td className="h-12 text-left text-xs font-medium">
                    <span className={`text-muted ${isToday ? "text-indigo-700 font-bold" : "text-slate-600"}`}>
                      {formatDayNumber(day)}
                    </span>
                  </td>
                  {days.map((colDay) => {
                    const colDateStr = formatDate(colDay)
                    const isSame = dateStr === colDateStr
                    const colEntries = byDate.get(colDateStr) ?? []
                    const isWeekendDay = isWeekend(colDay)
                    return (
                      <td
                        key={colDateStr}
                        className={`h-12 text-center border-l border-slate-50/50 ${
                          isWeekendDay ? "bg-slate-50" : ""
                        } ${isSame ? "bg-indigo-50" : ""} transition`}
                      >
                        <div className="flex items-center justify-center gap-1">
                          {colEntries.map((entry, idx) => (
                            <span
                              key={idx}
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                entry.is_holiday
                                  ? "bg-amber-100 text-amber-700"
                                  : entry.leave_status
                                  ? "bg-rose-100 text-rose-700"
                                  : entry.attendance_status === "late"
                                  ? "bg-amber-100 text-amber-700"
                                  : entry.attendance_status === "absent"
                                  ? "bg-rose-100 text-rose-700"
                                  : entry.attendance_status === "remote"
                                  ? "bg-blue-100 text-blue-700"
                                  : "bg-emerald-100 text-emerald-700"
                              }`}
                            >
                              {entry.is_holiday
                                ? "H"
                                : entry.leave_status
                                ? entry.leave_status.charAt(0).toUpperCase()
                                : entry.attendance_status
                                ? entry.attendance_status.charAt(0).toUpperCase()
                                : "–"}
                            </span>
                          ))}
                          {colEntries.length === 0 && !isWeekendDay && (
                            <span className="text-[10px] text-slate-300">–</span>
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

      <div className="rounded-xl border border-border bg-white p-4 shadow-sm">
        <h2 className="text-sm font-semibold text-foreground mb-3">Legend</h2>
        <div className="flex flex-wrap gap-4">
          <span className="inline-flex items-center gap-1">
            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">P</span>
            Present
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700">L</span>
            Late
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-700">R</span>
            Remote
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700">A</span>
            Absent / Leave
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700">H</span>
            Holiday
          </span>
        </div>
      </div>

      <p className="text-xs text-muted">
        Calendar entries are scoped to your reporting line. HR admins and
        Head/Chief titles see all employees. Query performance is backed by
        composite indexes on attendance_daily and leave_requests
        (migration 00030).
      </p>
    </div>
  )
}
