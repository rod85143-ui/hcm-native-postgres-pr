/**
 * HCM-T15: Holiday Calendar page (modern UI).
 *
 * Server component that renders company holidays for a configurable date
 * range. Queries are indexed via migration 00030 (idx_holidays_holiday_date).
 */

import type { Metadata } from "next"
import { getHolidayCalendar } from "@/lib/data"
import { getLiveSupabaseClient } from "@/lib/supabase/server"
import { isLocalDemoMode } from "@/lib/app-config"
import {
  Calendar as CalendarIcon,
  ChevronLeft as ChevronLeftIcon,
  ChevronRight as ChevronRightIcon,
} from "lucide-react"

export const metadata: Metadata = {
  title: "Holiday Calendar · Premium BPO HCM",
  description: "Company holiday calendar.",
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

export default async function HolidayCalendarPage() {
  const supabase = await getLiveSupabaseClient()

  if (!supabase && !isLocalDemoMode()) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px]">
        <div className="flex flex-col items-center justify-center text-center p-8">
          <div className="w-12 h-12 rounded-xl bg-slate-100 flex items-center justify-center mb-4">
            <CalendarIcon className="w-6 h-6 text-slate-500" />
          </div>
          <h2 className="text-xl font-semibold text-foreground">Holiday Calendar</h2>
          <p className="text-sm text-muted mt-2">
            Live holiday data requires a signed-in Supabase session.
          </p>
        </div>
      </div>
    )
  }

  const today = new Date()
  const startDate = formatDate(startOfMonth(today))
  const endDate = formatDate(endOfMonth(today))
  const firstOfMonth = new Date(startOfMonth(today))

  let holidays: Array<{ date: string; name: string; is_optional: boolean }> = []
  if (supabase) {
    holidays = await getHolidayCalendar(supabase, startDate, endDate)
  }

  const mandatoryCount = holidays.filter(h => !h.is_optional).length
  const optionalCount = holidays.filter(h => h.is_optional).length

  const byDate = new Map<string, { name: string; is_optional: boolean }>()
  for (const h of holidays) {
    byDate.set(h.date, h)
  }

  const days: string[] = []
  let cur = new Date(startDate)
  const end = new Date(endDate)
  while (cur <= end) {
    days.push(formatDate(cur))
    cur = addDays(cur, 1)
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6">
        <div>
          <div className="flex items-center gap-3 mb-1">
            <div className="w-10 h-10 rounded-xl bg-amber-100 flex items-center justify-center text-amber-600">
              <CalendarIcon className="w-5 h-5" />
            </div>
            <h1 className="text-2xl font-bold text-foreground tracking-tight">Holiday Calendar</h1>
          </div>
          <p className="text-sm text-muted">
            Company holidays for {formatMonthYear(firstOfMonth)}.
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
              <p className="text-xs font-medium text-muted">Total Holidays</p>
              <p className="text-2xl font-bold text-foreground">{holidays.length}</p>
            </div>
            <div className="w-8 h-8 rounded-full bg-amber-50 flex items-center justify-center text-amber-600">
              <span className="text-[10px] font-bold">{holidays.length}</span>
            </div>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-muted">Mandatory</p>
              <p className="text-2xl font-bold text-foreground">{mandatoryCount}</p>
            </div>
            <div className="w-8 h-8 rounded-full bg-emerald-50 flex items-center justify-center text-emerald-600">
              <span className="text-[10px] font-bold">{mandatoryCount}</span>
            </div>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-muted">Optional</p>
              <p className="text-2xl font-bold text-foreground">{optionalCount}</p>
            </div>
            <div className="w-8 h-8 rounded-full bg-amber-50 flex items-center justify-center text-amber-600">
              <span className="text-[10px] font-bold">{optionalCount}</span>
            </div>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-medium text-muted">This Month</p>
              <p className="text-2xl font-bold text-foreground">{formatMonthYear(firstOfMonth)}</p>
            </div>
            <div className="w-8 h-8 rounded-full bg-indigo-50 flex items-center justify-center text-indigo-600">
              <span className="text-[10px] font-bold">{firstOfMonth.getMonth() + 1}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Holiday list */}
      <div className="rounded-xl border border-border bg-white shadow-sm overflow-hidden">
        {holidays.length === 0 ? (
          <div className="p-8 text-center">
            <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center mx-auto mb-4">
              <CalendarIcon className="w-6 h-6 text-slate-400" />
            </div>
            <h3 className="text-sm font-semibold text-foreground">No holidays found</h3>
            <p className="text-sm text-muted mt-1">
              There are no holidays scheduled for {formatMonthYear(firstOfMonth)}.
            </p>
          </div>
        ) : (
          <table className="w-full text-[11px] border-collapse">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-25/50">
                <th className="h-12 px-3 text-left text-xs font-semibold text-uppercase text-muted">
                  Date
                </th>
                <th className="h-12 px-3 text-left text-xs font-semibold text-uppercase text-muted">
                  Holiday Name
                </th>
                <th className="h-12 px-3 text-center text-xs font-semibold text-uppercase text-muted">
                  Type
                </th>
              </tr>
            </thead>
            <tbody>
              {days.map((date) => {
                const holiday = byDate.get(date)
                const dateObj = new Date(date)
                return (
                  <tr key={date} className="border-b border-slate-50/50 hover:bg-slate-25 transition">
                    <td className="h-12 px-3 text-left text-xs text-slate-600">
                      <span className="block text-sm font-medium text-foreground">
                        {dateObj.toLocaleDateString("en-GB", {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                          timeZone: "UTC",
                        })}
                      </span>
                    </td>
                    <td className="h-12 px-3 text-left text-sm">
                      {holiday ? (
                        <span className={`font-medium ${holiday.is_optional ? "text-amber-700" : "text-foreground"}`}>
                          {holiday.name}
                          {holiday.is_optional && <span className="ml-1 text-[10px] text-amber-500 font-medium">(optional)</span>}
                        </span>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="h-12 px-3 text-center text-sm">
                      {holiday
                        ? holiday.is_optional
                          ? <span className="inline-flex items-center justify-center rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700 border border-amber-200">Optional</span>
                          : <span className="inline-flex items-center justify-center rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-200">Mandatory</span>
                        : <span className="text-slate-400">—</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Footer note */}
      <div className="rounded-xl border border-border bg-white p-5 shadow-sm">
        <div className="flex items-center gap-3">
          <span className="w-2 h-2 rounded-full bg-blue-500"></span>
          <p className="text-xs text-muted">
            Holiday data is indexed by holiday_date (migration 00030) for fast
            range queries. All holidays are visible to authenticated staff.
          </p>
        </div>
      </div>
    </div>
  )
}
