"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import React, { useMemo } from "react"
import {
  CalendarCheck,
  CalendarDays,
  ClipboardCheck,
  Database,
  History,
  LayoutDashboard,
  Network,
  UserCircle,
  UserPlus,
  UserRoundX,
  Users,
} from "lucide-react"
import { Avatar } from "@/components/Avatar"
import { cn } from "@/lib/cn"
import LogoutButton from "@/components/LogoutButton"
import MessageBox from "@/components/MessageBox"

type MobileNavItem = {
  href: string
  label: string
  icon: React.ElementType
  exact?: boolean
  hrOnly?: boolean
}

const mobileNavItems: MobileNavItem[] = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard, exact: true },
  { href: "/directory", label: "Employee Directory", icon: Users, exact: false },
  { href: "/org-chart", label: "Org Chart", icon: Network, exact: false },
  { href: "/attendance", label: "Attendance", icon: CalendarCheck, exact: false },
  { href: "/leave", label: "Leave", icon: CalendarDays, exact: false },
  { href: "/hr-tasks", label: "HR Tasks", icon: ClipboardCheck, exact: false, hrOnly: true },
  { href: "/activity-log", label: "Activity Log", icon: History, exact: false, hrOnly: true },
  { href: "/employees/new", label: "Add Employee", icon: UserPlus, exact: false, hrOnly: true },
  { href: "/employees/terminate", label: "Terminate Employee", icon: UserRoundX, exact: false, hrOnly: true },
]

function pageTitle(pathname: string): string {
  if (pathname === "/") return "Dashboard"
  if (pathname === "/directory") return "Employee Directory"
  if (pathname === "/org-chart") return "Org Chart"
  if (pathname === "/attendance") return "Attendance"
  if (pathname === "/leave") return "Leave Management"
  if (pathname === "/hr-tasks") return "HR Tasks"
  if (pathname === "/activity-log") return "Activity Log"
  if (pathname === "/employees/new") return "Add Employee"
  if (pathname === "/employees/terminate") return "Terminate Employee"
  if (pathname.startsWith("/profile")) return "My Profile"
  return "HCM Platform"
}

export interface SessionUserChip {
  name: string
  title: string
  profilePath: string
}

function TopBarContent({
  pathname,
  dataMode,
  user,
  profilePath,
  isHrAdmin,
}: {
  pathname: string
  dataMode: "supabase" | "demo"
  user?: SessionUserChip | null
  profilePath?: string
  isHrAdmin: boolean
}) {
  const live = dataMode === "supabase"
  const chip = user ?? null

  const visibleMobileItems = useMemo(
    () => mobileNavItems.filter((item) => !item.hrOnly || isHrAdmin),
    [isHrAdmin],
  )

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-white/80 backdrop-blur">
      <div className="flex items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
            Premium BPO Solutions
          </p>
          <h1 className="truncate text-lg font-semibold text-foreground">
            {pageTitle(pathname)}
          </h1>
        </div>

        <div className="flex items-center gap-3">
          {/* Data mode pill */}
          <span
            className={cn(
              "hidden items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ring-1 ring-inset sm:inline-flex",
              live
                ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                : "bg-amber-50 text-amber-700 ring-amber-200",
            )}
            title={live ? "Connected to live Supabase data" : "Local demo data active"}
          >
            <Database className="h-3.5 w-3.5" aria-hidden="true" />
            {live ? "Live Supabase" : "Demo data"}
          </span>

          {/* Signed-in user chip (session user) */}
          {chip && (
            <Link
              href={chip.profilePath}
              className="flex items-center gap-2.5 rounded-full py-1 pl-1 pr-3 ring-1 ring-inset ring-border transition hover:ring-indigo-300"
            >
              <Avatar name={chip.name} size="sm" />
              <span className="hidden leading-tight sm:block">
                <span className="block text-xs font-semibold text-foreground">
                  {chip.name}
                </span>
                <span className="block text-[11px] text-muted">{chip.title}</span>
              </span>
            </Link>
          )}
          {user && (
            <>
              <MessageBox />
              <LogoutButton />
            </>
          )}
        </div>
      </div>

      {/* Mobile nav (sidebar is hidden below lg) */}
      <nav
        aria-label="Primary mobile"
        className="flex gap-1 overflow-x-auto border-t border-border px-2 py-2 lg:hidden"
      >
        {visibleMobileItems.map((item: MobileNavItem) => {
          const isActive = item.exact
            ? pathname === item.href
            : pathname === item.href || pathname.startsWith(`${item.href}/`)
          const Icon = item.icon
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-full px-3 text-xs font-medium transition-colors",
                isActive
                  ? "bg-indigo-50 text-indigo-700"
                  : "text-slate-600 hover:bg-slate-50",
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {item.label}
            </Link>
          )
        }        )}
        {profilePath && (
          <Link
            href={profilePath}
            className="inline-flex min-h-[40px] items-center gap-2 whitespace-nowrap rounded-full px-3 text-xs font-medium transition-colors text-slate-600 hover:bg-slate-50 hover:text-foreground"
          >
            <UserCircle className="h-3.5 w-3.5" aria-hidden="true" />
            My Profile
          </Link>
        )}
      </nav>
    </header>
  )
}

const TopBarContentMemo = React.memo(TopBarContent)

export default function TopBar({
  dataMode,
  user,
  profilePath,
  isHrAdmin = false,
}: {
  dataMode: "supabase" | "demo"
  user?: SessionUserChip | null
  profilePath?: string
  isHrAdmin?: boolean
}) {
  const pathname = usePathname()
  return (
    <TopBarContentMemo
      pathname={pathname}
      dataMode={dataMode}
      user={user}
      profilePath={profilePath}
      isHrAdmin={isHrAdmin}
    />
  )
}
