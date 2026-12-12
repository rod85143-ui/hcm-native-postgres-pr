import type { Metadata } from "next"
import Alert from "@/components/Alert"
import AttendanceClient from "@/components/AttendanceClient"
import { getAttendance, getAttendanceApprovals } from "@/lib/data"
import { getSessionEmployee } from "@/lib/session-employee"

export const metadata: Metadata = {
  title: "Attendance · Premium BPO HCM",
}

export default async function AttendancePage() {
  const [rows, approvals, session] = await Promise.all([
    getAttendance(),
    getAttendanceApprovals(),
    getSessionEmployee(),
  ])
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
            Showing bundled fixtures, not Supabase records. This happens when
            Supabase is not configured for this Vercel deployment or there is
            no signed-in Supabase session. Configure the Supabase URL and anon
            key in Vercel, redeploy, then sign in. Approved requests update{" "}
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
