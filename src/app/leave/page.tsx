import type { Metadata } from "next"
import Alert from "@/components/Alert"
import LeaveClient from "@/components/LeaveClient"
import { getLeaveManagement } from "@/lib/data"
import { getSessionEmployee } from "@/lib/session-employee"
import { isLocalDemoMode } from "@/lib/app-config"

export const metadata: Metadata = {
  title: "Leave Management · Premium BPO HCM",
}

export default async function LeavePage() {
  const [data, session] = await Promise.all([
    getLeaveManagement(),
    getSessionEmployee(),
  ])
  if (session.error && !isLocalDemoMode()) {
    return (
      <div className="space-y-6">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Leave management</h2>
          <p className="mt-1 text-sm text-muted">
            Requests, balances, and the holiday calendar — scoped by RLS to
            yourself and your reporting line. Assigned managers and HR admins can
            decide requests within their authorized scope.
          </p>
        </div>
        <Alert tone="amber" title="Employee access required">
          <p>
            {session.error} Sign in with an account mapped to your employee
            record to view live leave data.
          </p>
        </Alert>
      </div>
    )
  }
  const canDecide =
    session.role === "manager" ||
    session.role === "hr_admin" ||
    session.role === "super_admin"
  const canDecideOwn =
    session.role === "hr_admin" || session.role === "super_admin"

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-foreground">Leave management</h2>
        <p className="mt-1 text-sm text-muted">
          Requests, balances, and the holiday calendar — scoped by RLS to
          yourself and your reporting line. Assigned managers and HR admins can
          decide requests within their authorized scope.
        </p>
        <p className="mt-1 text-sm text-muted">
          <strong>Leave requests</strong> are for requesting future time off
          (prospective). They deduct from your leave balance and are approved or
          rejected by your manager or HR.
        </p>
      </div>

      {data.dataMode === "demo" && (
        <Alert tone="amber" title="Demo data">
          <p>
            Showing the bundled local fixture. Live leave data requires a
            signed-in Supabase session and is scoped by RLS.
          </p>
        </Alert>
      )}

      <LeaveClient
        requests={data.requests}
        balances={data.balances}
        holidays={data.holidays}
        live={data.dataMode === "supabase"}
        canDecide={canDecide}
        canDecideOwn={canDecideOwn}
        employeeId={session.employeeId}
      />
    </div>
  )
}
