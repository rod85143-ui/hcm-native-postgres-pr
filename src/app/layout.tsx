import type { Metadata } from "next"
import { headers } from "next/headers"
import "@fontsource-variable/inter"
import "./globals.css"
import AppShell from "@/components/AppShell"
import { getDirectory } from "@/lib/data"
import { getServerUser } from "@/lib/supabase/server"
import { getHrAdminAccess } from "@/lib/hr-admin"
import { isLocalDemoMode } from "@/lib/app-config"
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
  const demoMode = isLocalDemoMode()
  const requestHeaders = await headers()
  const isLoginPage = requestHeaders.get("x-hcm-pathname") === "/login"
  const [sessionUser, hrAdminAccess] = await Promise.all([
    isLoginPage ? Promise.resolve(null) : getServerUser(),
    getHrAdminAccess(),
  ])

  let user: SessionUserChip | null = null
  if (!demoMode && sessionUser?.email) {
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

  return (
    <html lang="en">
      <body className="antialiased">
        <AppShell
          dataMode={demoMode ? "demo" : "native"}
          user={user}
          isHrAdmin={hrAdminAccess.error === null && Boolean(hrAdminAccess.employeeId)}
        >
          {children}
        </AppShell>
      </body>
    </html>
  )
}