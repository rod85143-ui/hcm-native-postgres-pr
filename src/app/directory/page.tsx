import type { Metadata } from "next"
import Alert from "@/components/Alert"
import DirectoryClient from "@/components/DirectoryClient"
import { isLocalDemoMode } from "@/lib/app-config"
import { getDirectory } from "@/lib/data"
import { getHrAdminAccess } from "@/lib/hr-admin"

export const metadata: Metadata = {
  title: "Directory · Premium BPO HCM",
  description: "Search and filter the Premium BPO Solutions employee directory.",
}

export default async function DirectoryPage() {
  // Task 7: the full employee directory is an HR-only surface.
  if (!isLocalDemoMode()) {
    const access = await getHrAdminAccess()
    if (!access.supabase) {
      return (
        <div className="space-y-5">
          <PageHeading />
          <Alert tone="amber" title="HR admin access required">
            {access.error} The employee directory is restricted to the HR
            department. Your org chart and team profiles remain available from
            the sidebar.
          </Alert>
        </div>
      )
    }
  }

  const profiles = await getDirectory()
  return <DirectoryClient profiles={profiles} />
}

function PageHeading() {
  return (
    <header>
      <h2 className="text-lg font-semibold text-foreground">Employee Directory</h2>
      <p className="mt-1 text-sm text-muted">
        Search and filter the Premium BPO Solutions employee directory.
      </p>
    </header>
  )
}
