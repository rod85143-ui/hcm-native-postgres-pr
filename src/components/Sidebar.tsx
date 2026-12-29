"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import React, { useMemo } from "react"
import {
  Building2,
  Calendar,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  ClipboardCheck,
  History,
  LayoutDashboard,
  Network,
  UserCircle,
  UserPlus,
  UserRoundX,
  Users,
} from "lucide-react"
import { cn } from "@/lib/cn"

type NavItem = {
  href: string
  label: string
  icon: React.ElementType
  exact?: boolean
  hrOnly?: boolean
}

type NavSection = {
  label: string
  items: NavItem[]
}

const navSections: NavSection[] = [
  {
    label: "Core",
    items: [
      { href: "/", label: "Dashboard", icon: LayoutDashboard, exact: true },
      { href: "/directory", label: "Directory", icon: Users, exact: false },
      { href: "/org-chart", label: "Org Chart", icon: Network, exact: false },
      { href: "/attendance", label: "Attendance", icon: CalendarCheck, exact: false },
      { href: "/leave", label: "Leave Management", icon: CalendarDays, exact: false },
      { href: "/team-calendar", label: "Team Calendar", icon: CalendarRange, exact: false },
      { href: "/holiday-calendar", label: "Holiday Calendar", icon: Calendar, exact: false },
    ],
  },
  {
    label: "HR Admin",
    items: [
      { href: "/hr-tasks", label: "HR Tasks", icon: ClipboardCheck, exact: false, hrOnly: true },
      { href: "/activity-log", label: "Activity Log", icon: History, exact: false, hrOnly: true },
      { href: "/employees/new", label: "Add Employee", icon: UserPlus, exact: false, hrOnly: true },
      { href: "/employees/terminate", label: "Terminate Employee", icon: UserRoundX, exact: false, hrOnly: true },
    ],
  }
]

function SidebarContent({
  pathname,
  isHrAdmin,
  profilePath,
}: {
  pathname: string
  isHrAdmin: boolean
  profilePath?: string
}) {
  const visibleSections = useMemo(
    () =>
      navSections
        .filter((section) => section.items.some((item) => !item.hrOnly || isHrAdmin))
        .map((section) => ({
          label: section.label,
          items: section.items.filter((item) => !item.hrOnly || isHrAdmin),
        })),
    [isHrAdmin],
  )

  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-border bg-white lg:flex">
      <div className="flex items-center gap-3 border-b border-border px-6 py-5">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
          <Building2 className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="leading-tight">
          <p className="text-sm font-semibold text-foreground">Premium BPO</p>
          <p className="text-xs text-muted">HCM Platform</p>
        </div>
      </div>

      <nav aria-label="Primary" className="flex-1 space-y-1 px-3 py-4">
        {visibleSections.map((section: NavSection) => (
          <div key={section.label}>
            <h3 className="mb-2 mt-3 ml-2 text-[10px] font-semibold uppercase tracking-wider text-muted px-2">
              {section.label}
            </h3>
            {section.items.map((item: NavItem) => {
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
                    "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                    isActive
                      ? "bg-indigo-50 text-indigo-700"
                      : "text-slate-600 hover:bg-slate-50 hover:text-foreground",
                  )}
                >
                  <Icon className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
                  {item.label}
                </Link>
              )
            })}
          </div>
        ))}
        {/* My Profile — always visible at the bottom of Core section */}
        {profilePath && (
          <>
            <div className="mt-4 mb-2 ml-2 text-[10px] font-semibold uppercase tracking-wider text-muted px-2">
              Self-service
            </div>
            <Link
              href={profilePath}
              className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors text-slate-600 hover:bg-slate-50 hover:text-foreground"
            >
              <UserCircle className="h-4.5 w-4.5 shrink-0" aria-hidden="true" />
              My Profile
            </Link>
          </>
        )}
      </nav>

      <div className="border-t border-border px-6 py-4">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600 ring-1 ring-inset ring-slate-200">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
          Staging
        </span>
      </div>
    </aside>
  )
}

const SidebarContentMemo = React.memo(SidebarContent)

export default function Sidebar({
  isHrAdmin = false,
  profilePath,
}: {
  isHrAdmin?: boolean
  profilePath?: string
}) {
  const pathname = usePathname()
  return <SidebarContentMemo pathname={pathname} isHrAdmin={isHrAdmin} profilePath={profilePath} />
}
