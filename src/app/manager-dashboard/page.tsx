/**
 * HCM-T15: Manager Approval Dashboard page.
 *
 * Server component that lists pending leave requests and attendance
 * regularisation requests for the viewer's reporting scope, with pagination.
 * Queries are indexed via migration 00030
   (idx_leave_requests_status_emp_created, idx_attendance_adjustments_status_emp_created).
 */

import type { Metadata } from "next"
import Link from "next/link"
import { getPendingApprovals, getVisibilityScope } from "@/lib/data"
import { getLiveSupabaseClient } from "@/lib/supabase/server"
import { isLocalDemoMode } from "@/lib/app-config"

export const metadata: Metadata = {
  title: "Approval Dashboard · Premium BPO HCM",
  description: "Pending leave and attendance approvals for your team.",
}

export default async function ApprovalDashboardPage() {
  const supabase = await getLiveSupabaseClient()
  const scope = await getVisibilityScope()

  if (!supabase && !isLocalDemoMode()) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold text-foreground">Approval Dashboard</h1>
        <p className="text-sm text-muted">
          Live approvals require a signed-in Supabase session.
        </p>
      </div>
    )
  }

  const { data: approvals, count, page, totalPages, hasMore } =
    supabase && scope
      ? await getPendingApprovals(supabase, scope, { page: 1, pageSize: 20 })
      : { data: [], count: 0, page: 1, totalPages: 0, hasMore: false }

  const pendingLeave = approvals.filter((a) => a.type === "leave")
  const pendingAttendance = approvals.filter((a) => a.type === "attendance")

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Approval Dashboard</h1>
          <p className="text-sm text-muted">
            Pending leave and attendance requests for your reporting scope.
          </p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="rounded-full bg-indigo-100 px-2 py-1 text-xs font-semibold text-indigo-700">
            {count} pending
          </span>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-border bg-white shadow-sm">
          <div className="border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold text-foreground">
              Leave Requests ({pendingLeave.length})
            </h2>
          </div>
          <div className="divide-y divide-slate-50/50">
            {pendingLeave.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <p className="text-sm text-muted">No pending leave requests.</p>
              </div>
            ) : (
              pendingLeave.map((a) => (
                <div key={a.id} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        {a.employee_name}
                      </p>
                      <p className="text-xs text-muted">
                        {a.employee_code} · {a.title}
                      </p>
                    </div>
                    <Link
                      href="/leave"
                      className="rounded-lg border border-indigo-100 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
                    >
                      Decide
                    </Link>
                  </div>
                  <p className="text-xs text-muted mt-1">
                    {a.title}
                  </p>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="rounded-xl border border-border bg-white shadow-sm">
          <div className="border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold text-foreground">
              Attendance Requests ({pendingAttendance.length})
            </h2>
          </div>
          <div className="divide-y divide-slate-50/50">
            {pendingAttendance.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <p className="text-sm text-muted">No pending attendance requests.</p>
              </div>
            ) : (
              pendingAttendance.map((a) => (
                <div key={a.id} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        {a.employee_name}
                      </p>
                      <p className="text-xs text-muted">
                        {a.employee_code} · {a.title}
                      </p>
                    </div>
                    <Link
                      href="/attendance"
                      className="rounded-lg border border-indigo-100 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100"
                    >
                      Decide
                    </Link>
                  </div>
                  <p className="text-xs text-muted mt-1">
                    {a.title}
                  </p>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {count > 0 && (
        <div className="flex items-center justify-between">
          <p className="text-xs text-muted">
            Showing page {page} of {totalPages} ({count} total)
          </p>
          <div className="flex items-center gap-2">
            {page > 1 && (
              <Link
                href="/manager-dashboard"
                className="rounded-lg border border-border bg-white px-3 py-2 text-sm text-foreground transition hover:bg-slate-50"
              >
                Previous
              </Link>
            )}
            {hasMore && (
              <Link
                href="/manager-dashboard"
                className="rounded-lg border border-border bg-white px-3 py-2 text-sm text-foreground transition hover:bg-slate-50"
              >
                Next
              </Link>
            )}
          </div>
        </div>
      )}

      <p className="text-xs text-muted">
        Approvals are scoped to your reporting line (direct reports and their
        descendants). HR admins see all pending requests. Queries are indexed
        on (status, employee_id, created_at) for fast pending-first retrieval
        (migration 00030).
      </p>
    </div>
  )
}
