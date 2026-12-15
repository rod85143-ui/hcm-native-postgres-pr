import type { Metadata } from "next"
import Alert from "@/components/Alert"
import AttendanceClient from "@/components/AttendanceClient"
import { getAttendance, getAttendanceApprovals } from "@/lib/data"
import { getSessionEmployee } from "@/lib/session-employee"
import { isLocalDemoMode } from "@/lib/app-config"

export const metadata: Metadata = {
  title: "Attendance · Premium BPO HCM",
}

export default async function AttendancePage() {
  const [rows, approvals, session] = await Promise.all([
    getAttendance(),
    getAttendanceApprovals(),
    getSessionEmployee(),
  ])
  if (session.error && !isLocalDemoMode()) {
    return (
      <div className="space-y-6">
        <div>
          <h2 className="text-lg font-semibold text-foreground">
            Attendance management
          </h2>
          <p className="mt-1 text-sm text-muted">
            Daily punch records and regularisation requests. Assigned managers
            and HR admins can review requests within their authorized scope.
          </p>
        </div>
        <Alert tone="amber" title="Employee access required">
          <p>
            {session.error} Sign in with an account mapped to your employee
            record to view live attendance.
          </p>
        </Alert>
      </div>
    )
  }
  const live = approvals.dataMode === "supabase"
  const canDecide =
    session.role === "manager" ||
    session.role === "hr_admin" ||
    session.role === "super_admin"
  const canDecideOwn =
    session.role === "hr_admin" || session.role === "super_admin"

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-foreground">
          Attendance management
        </h2>
        <p className="mt-1 text-sm text-muted">
          Daily punch records and regularisation requests. Assigned managers
          and HR admins can review requests within their authorized scope.
        </p>
      </div>

      {!live && (
        <Alert tone="amber" title="Demo data">
          <p>
            Showing bundled local fixtures, not Supabase records. Demo mode is
            enabled only for local development and changes are not persisted.
            Live attendance requires a signed-in Supabase session. Approved
            requests update{" "}
            <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[11px]">
              attendance_daily
            </code>{" "}
            and write to the immutable audit trail; that write also requires
            the server-only service-role key.
          </p>
        </Alert>
      )}

      <AttendanceClient
        rows={rows}
        approvals={approvals.rows}
        live={live}
        canDecide={canDecide}
        canDecideOwn={canDecideOwn}
        employeeId={session.employeeId}
      />
    </div>
  )
}
