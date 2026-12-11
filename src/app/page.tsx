import type { Metadata } from "next"
import Link from "next/link"
import {
  ArrowUpRight,
  CalendarCheck,
  CalendarX,
  Clock3,
  UserCheck,
  Users,
} from "lucide-react"
import StatCard from "@/components/StatCard"
import DashboardHeader from "@/components/DashboardHeader"
import ApprovalsInbox from "@/components/ApprovalsInbox"
import { DepartmentBarChart, TrendLineChart } from "@/components/charts"
import { getDashboardData } from "@/lib/data"
import { cn } from "@/lib/cn"

export const metadata: Metadata = {
  title: "Dashboard · Premium BPO HCM",
}

const eventTones: Record<string, string> = {
  pending: "bg-amber-400",
  approved: "bg-emerald-500",
  rejected: "bg-rose-500",
  info: "bg-slate-300",
}

function fmtEventDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  })
}

function fmtHoliday(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  })
}

export default async function DashboardPage() {
  const data = await getDashboardData()
  const live = data.stats.dataMode === "supabase"
  const pendingTotal = data.pendingLeave.length + data.pendingAttendance.length

  return (
    <div className="space-y-6">
      <DashboardHeader userName={data.userName ?? "there"} />

      {/* Stat cards */}
      <section aria-label="Workforce statistics" className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard
          label="Total employees"
          value={data.stats.totalEmployees}
          icon={Users}
          tone="indigo"
          delta={
            data.newHiresThisYear > 0
              ? { text: `+${data.newHiresThisYear} this year`, direction: "up" }
              : undefined
          }
        />
        <StatCard
          label="Attendance rate"
          value={`${data.attendanceRate}%`}
          icon={UserCheck}
          tone="emerald"
          delta={
            data.rateDelta === 0
              ? { text: "vs yesterday", direction: "flat" }
              : {
                  text: `${data.rateDelta > 0 ? "+" : ""}${data.rateDelta} pts`,
                  direction: data.rateDelta > 0 ? "up" : "down",
                }
          }
        />
        <StatCard
          label="On leave today"
          value={data.stats.onLeaveEmployees}
          icon={CalendarX}
          tone="amber"
        />
        <StatCard
          label="Pending approvals"
          value={pendingTotal}
          icon={Clock3}
          tone={pendingTotal > 0 ? "rose" : "slate"}
        />
      </section>

      {/* Interactive graphs */}
      <div className="grid gap-6 lg:grid-cols-3">
        <section
          aria-label="Attendance trend"
          className="rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-border sm:p-6 lg:col-span-2"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-foreground">
                Attendance trend
              </h3>
              <p className="text-xs text-muted">
                Daily attendance rate vs the 90% target (hover for details)
              </p>
            </div>
            <Link
              href="/attendance"
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-700 transition hover:underline"
            >
              Full module
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
          <TrendLineChart data={data.trend} target={90} />
        </section>

        <section
          aria-label="Headcount by department"
          className="rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-border sm:p-6"
        >
          <div className="mb-4">
            <h3 className="text-sm font-semibold text-foreground">
              Headcount by department
            </h3>
            <p className="text-xs text-muted">
              {data.stats.departments} departments · {data.stats.locations} locations
            </p>
          </div>
          <DepartmentBarChart data={data.deptMix} />
        </section>
      </div>

      {/* Approvals inbox + activity */}
      <div className="grid gap-6 lg:grid-cols-5">
        <section
          aria-label="Pending approvals"
          className="rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-border sm:p-6 lg:col-span-3"
        >
          <ApprovalsInbox
            pendingLeave={data.pendingLeave}
            pendingAttendance={data.pendingAttendance}
            live={live}
          />
        </section>

        <div className="space-y-6 lg:col-span-2">
          <section
            aria-label="Upcoming holidays"
            className="rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-border sm:p-6"
          >
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
              Upcoming holidays
            </h3>
            <ul className="mt-4 space-y-3">
              {data.upcomingHolidays.length === 0 ? (
                <li className="text-sm text-muted">
                  No upcoming holidays on the calendar.
                </li>
              ) : (
                data.upcomingHolidays.map((h) => (
                  <li
                    key={h.id}
                    className="flex items-center justify-between gap-3"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700">
                        <CalendarCheck className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-foreground">
                          {h.name}
                        </span>
                        <span className="block text-xs text-muted">
                          {fmtHoliday(h.holiday_date)}
                        </span>
                      </span>
                    </span>
                    <span className="shrink-0 rounded-full bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600 ring-1 ring-inset ring-slate-200">
                      {h.is_optional ? "Optional" : "Public"}
                    </span>
                  </li>
                ))
              )}
            </ul>
          </section>

          <section
            aria-label="Recent activity"
            className="rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-border sm:p-6"
          >
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
              Recent activity
            </h3>
            <ul className="mt-4 space-y-4">
              {data.recentEvents.length === 0 ? (
                <li className="text-sm text-muted">No recent activity.</li>
              ) : (
                data.recentEvents.map((e) => (
                  <li key={e.id} className="flex items-start gap-3">
                    <span
                      className={cn(
                        "mt-1.5 h-2 w-2 shrink-0 rounded-full",
                        eventTones[e.tone] ?? eventTones.info,
                      )}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm leading-snug text-slate-700">
                        {e.text}
                      </span>
                      <span className="block text-[11px] text-muted">
                        {e.kind === "leave" ? "Leave" : "Attendance"} ·{" "}
                        {fmtEventDay(e.time)}
                      </span>
                    </span>
                  </li>
                ))
              )}
            </ul>
          </section>
        </div>
      </div>
    </div>
  )
}
