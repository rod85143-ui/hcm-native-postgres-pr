import type { Metadata } from "next"
import Alert from "@/components/Alert"
import LeaveClient from "@/components/LeaveClient"
import { getLeaveManagement } from "@/lib/data"

export const metadata: Metadata = {
  title: "Leave Management · Premium BPO HCM",
}

export default async function LeavePage() {
  const data = await getLeaveManagement()

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-foreground">Leave management</h2>
        <p className="mt-1 text-sm text-muted">
          Requests, balances, and the holiday calendar — scoped by RLS to
          yourself and your reporting line (HR admins see the whole company).
        </p>
      </div>

      {data.dataMode === "demo" && (
        <Alert tone="amber" title="Demo data">
          <p>
            Showing the bundled fixture. Sign in on staging to see live
            RLS-scoped leave data from Postgres.
          </p>
        </Alert>
      )}

      <LeaveClient
        requests={data.requests}
        balances={data.balances}
        holidays={data.holidays}
        live={data.dataMode === "supabase"}
      />
    </div>
  )
}
