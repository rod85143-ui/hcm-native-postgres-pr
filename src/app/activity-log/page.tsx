import type { Metadata } from "next"
import Alert from "@/components/Alert"
import ActivityLogClient from "@/components/ActivityLogClient"
import { getHrAdminAccess } from "@/lib/hr-admin"

export const metadata: Metadata = {
  title: "Activity log · Premium BPO HCM",
}

export default async function ActivityLogPage() {
  const access = await getHrAdminAccess()
  if (!access.supabase) {
    return (
      <div className="space-y-5">
        <PageHeading />
        <Alert tone="amber" title="HR admin access required">{access.error}</Alert>
      </div>
    )
  }

  const { data: logs, error } = await access.supabase
    .from("audit_logs")
    .select("*")
    .order("changed_at", { ascending: false })
    .limit(200)
  if (error) throw new Error(`Activity log: ${error.message}`)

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
