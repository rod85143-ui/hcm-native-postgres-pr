import type { Metadata } from "next"
import Alert from "@/components/Alert"
import HrTasksClient from "@/components/HrTasksClient"
import { getHrTasks, getLeaveManagement } from "@/lib/data"
import { getHrAdminAccess } from "@/lib/hr-admin"
import { isLocalDemoMode } from "@/lib/app-config"

export const metadata: Metadata = {
  title: "HR Tasks · Premium BPO HCM",
}

export default async function HrTasksPage() {
  if (!isLocalDemoMode()) {
    const access = await getHrAdminAccess()
    if (!access.supabase) {
      return (
        <div className="space-y-5">
          <h2 className="text-lg font-semibold text-foreground">HR tasks</h2>
          <Alert tone="amber" title="HR admin access required">
            {access.error}
          </Alert>
        </div>
      )
    }
  }

  const [tasks, leave] = await Promise.all([getHrTasks(), getLeaveManagement()])

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-foreground">HR tasks</h2>
        <p className="mt-1 text-sm text-muted">
          HR admin console — hierarchy integrity (HCM-T8), immutable audit
          trail (HCM-T9), and balance adjustments that write audited diffs.
        </p>
      </div>

      {tasks.dataMode === "demo" ? (
        <Alert tone="amber" title="Demo data">
          <p>
            Showing the bundled local fixture. Local demo changes are not
            persisted. Live records require an HR administrator session. Every
            authorized edit writes a JSONB before/after diff into{" "}
            <code className="rounded bg-amber-100 px-1 font-mono text-[11px]">audit_logs</code>{" "}
            with your <code className="rounded bg-amber-100 px-1 font-mono text-[11px]">auth.uid()</code>.
          </p>
        </Alert>
      ) : tasks.auditLogs.length === 0 ? (
        <Alert tone="sky" title="Audit trail not visible">
          <p>
            The audit log is restricted to HR admins (RLS). Sign in with an HR
            admin account to read <code className="rounded bg-sky-100 px-1 font-mono text-[11px]">audit_logs</code>.
          </p>
        </Alert>
      ) : null}

      <HrTasksClient
        integrity={tasks.integrity}
        auditLogs={tasks.auditLogs}
        balances={leave.balances}
        pendingRequests={tasks.pendingRequests}
        live={tasks.dataMode === "supabase"}
      />
    </div>
  )
}
