"use client"

import { usePathname } from "next/navigation"
import Sidebar from "@/components/Sidebar"
import TopBar from "@/components/TopBar"
import Footer from "@/components/Footer"
import LoadingIndicator from "@/components/LoadingIndicator"

import type { SessionUserChip } from "@/components/TopBar"

/**
 * Application chrome: fixed sidebar + sticky top bar around every page.
 * The /login route renders chrome-free (centered card only).
 */
export default function AppShell({
  children,
  dataMode,
  user,
  isHrAdmin = false,
}: {
  children: React.ReactNode
  dataMode: "supabase" | "demo"
  user?: SessionUserChip | null
  isHrAdmin?: boolean
}) {
  const pathname = usePathname()

  if (pathname === "/login") {
    return (
      <div className="flex min-h-screen items-center justify-center px-4 py-10">
        {children}
      </div>
    )
  }

  return (
    <div className="min-h-screen">
      <Sidebar isHrAdmin={isHrAdmin} profilePath={user?.profilePath} />
      <div className="flex min-h-screen flex-col lg:pl-64">
        <TopBar
          dataMode={dataMode}
          user={user}
          profilePath={user?.profilePath}
          isHrAdmin={isHrAdmin}
        />
        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto w-full max-w-7xl">{children}</div>
        </main>
        <Footer />
      </div>
      <LoadingIndicator />
    </div>
  )
}
