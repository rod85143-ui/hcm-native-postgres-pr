import type { Metadata } from "next"
import Alert from "@/components/Alert"
import AttendanceClient from "@/components/AttendanceClient"
import { getAttendance, getAttendanceApprovals } from "@/lib/data"

export const metadata: Metadata = {
  title: "Attendance · Premium BPO HCM",
}

export default async function AttendancePage() {
  const [rows, approvals] = await Promise.all([
    getAttendance(),
    getAttendanceApprovals(),
  ])
  const live = approvals.dataMode === "supabase"

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-foreground">
          Attendance management
        </h2>
        <p className="mt-1 text-sm text-muted">
          Daily punch records and the regularisation approval workflow —
          scoped by Row-Level Security to yourself and your reporting line
          (HR admins see the whole company).
        </p>
      </div>

      {!live && (
        <Alert tone="amber" title="Demo data">
          <p>
            Showing the bundled fixture. Sign in on staging to decide live
            requests — approvals then update{" "}
            <code className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[11px]">
              attendance_daily
            </code>{" "}
            and write to the immutable audit trail.
          </p>
        </Alert>
      )}

      <AttendanceClient rows={rows} approvals={approvals.rows} live={live} />
    </div>
  )
}
