import type { Metadata } from "next"
import "@fontsource-variable/inter"
import "./globals.css"
import AppShell from "@/components/AppShell"
import { getDashboardStats, getDirectory } from "@/lib/data"
import { getServerUser } from "@/lib/supabase/server"
import { getHrAdminAccess } from "@/lib/hr-admin"
import type { SessionUserChip } from "@/components/TopBar"

export const metadata: Metadata = {
  title: "Premium BPO · HCM Platform",
  description:
    "Internal HCM platform for Premium BPO Solutions — directory, org chart, and employee self-service.",
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  // The top bar shows a live/demo data-mode pill and the signed-in user;
  // resolve both once per render.
  const stats = await getDashboardStats()
  const hrAdminAccess = await getHrAdminAccess()

  let user: SessionUserChip | null = null
  if (stats.dataMode === "supabase") {
    const sessionUser = await getServerUser()
    if (sessionUser?.email) {
      const directory = await getDirectory()
      const me = directory.find((p) => p.work_email === sessionUser.email)
      user = me
        ? {
            name: me.full_name || sessionUser.email,
            title: me.title || "Employee",
            profilePath: `/profile/${me.id}`,
          }
        : { name: sessionUser.email, title: "Signed in", profilePath: "/" }
    }
  }

  return (
    <html lang="en">
      <body className="antialiased">
        <AppShell
          dataMode={stats.dataMode}
          user={user}
          isHrAdmin={Boolean(hrAdminAccess.supabase)}
        >
          {children}
        </AppShell>
      </body>
    </html>
  )
}
