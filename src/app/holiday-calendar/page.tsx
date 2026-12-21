/**
 * HCM-T15: Holiday Calendar page.
 *
 * Server component that renders company holidays for a configurable date
 * range. Queries are indexed via migration 00030 (idx_holidays_holiday_date).
 */

import type { Metadata } from "next"
import { getHolidayCalendar } from "@/lib/data"
import { getLiveSupabaseClient } from "@/lib/supabase/server"
import { isLocalDemoMode } from "@/lib/app-config"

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
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold text-foreground">Holiday Calendar</h1>
        <p className="text-sm text-muted">
          Live holiday data requires a signed-in Supabase session.
        </p>
      </div>
    )
  }

  const today = new Date()
  const startDate = formatDate(startOfMonth(today))
  const endDate = formatDate(endOfMonth(today))

  let holidays: Array<{ date: string; name: string; is_optional: boolean }> = []
  if (supabase) {
    holidays = await getHolidayCalendar(supabase, startDate, endDate)
  }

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
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Holiday Calendar</h1>
        <p className="text-sm text-muted">
          Company holidays for {formatMonthYear(new Date(startDate))}.
        </p>
      </div>

      <div className="rounded-xl border border-border bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border">
              <th className="h-12 text-left text-xs font-semibold text-muted">Date</th>
              <th className="h-12 text-left text-xs font-semibold text-muted">Holiday</th>
              <th className="h-12 text-left text-xs font-semibold text-muted">Type</th>
            </tr>
          </thead>
          <tbody>
            {days.map((date) => {
              const holiday = byDate.get(date)
              return (
                <tr key={date} className="border-b border-slate-50/50">
                  <td className="h-12 text-left text-sm text-muted">
                    {new Date(date).toLocaleDateString("en-GB", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                      timeZone: "UTC",
                    })}
                  </td>
                  <td className="h-12 text-left text-sm">
                    {holiday ? (
                      <span className={`
                        font-medium ${
                          holiday.is_optional
                            ? "text-amber-700"
                            : "text-foreground"
                        }
                      `}>
                        {holiday.name}
                        {holiday.is_optional && " (optional)"}
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                  <td className="h-12 text-left text-sm">
                    {holiday
                      ? holiday.is_optional
                        ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700">Optional</span>
                        : <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">Mandatory</span>
                      : <span className="text-slate-400">—</span>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {holidays.length === 0 && (
        <div className="rounded-xl border border-border bg-white p-8 text-center">
          <p className="text-sm text-muted">No holidays found for this month.</p>
        </div>
      )}

      <p className="text-xs text-muted">
        Holiday data is indexed by holiday_date (migration 00030) for fast
        range queries. All holidays are visible to authenticated staff.
      </p>
    </div>
  )
}
