import type { Metadata } from "next"
import Alert from "@/components/Alert"
import ActivityLogClient from "@/components/ActivityLogClient"
import { getHrAdminAccess } from "@/lib/hr-admin"
import { query } from "@/lib/db"

export const metadata: Metadata = {
  title: "Activity log · Premium BPO HCM",
}

export default async function ActivityLogPage() {
  const access = await getHrAdminAccess()
  if (access.error) {
    return (
      <div className="space-y-5">
        <PageHeading />
        <Alert tone="amber" title="HR admin access required">{access.error}</Alert>
      </div>
    )
  }

  const logs = await query<{
    id: string
    table_name: string
    record_id: string
    action: string
    old_data: any
    new_data: any
    changed_by: string | null
    changed_at: string
  }>(
    `SELECT * FROM public.audit_logs
     ORDER BY changed_at DESC
     LIMIT 200`,
  )

  return (
    <div className="space-y-5">
      <PageHeading />
      <ActivityLogClient logs={logs ?? []} />
    </div>
  )
}

function PageHeading() {
  return (
    <header>
      <h2 className="text-lg font-semibold text-foreground">Activity log</h2>
      <p className="mt-1 text-sm text-muted">
        Recent audited database changes. Employee and HR actions are recorded by Postgres triggers.
      </p>
    </header>
  )
}
