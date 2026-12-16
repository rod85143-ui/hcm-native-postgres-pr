import Link from "next/link"
import { Building2 } from "lucide-react"
import { ESS_PROFILE_PATH } from "@/components/Sidebar"

const platformLinks = [
  { href: "/", label: "Dashboard", icon: Building2 },
  { href: "/directory", label: "Directory" },
  { href: "/org-chart", label: "Org Chart" },
  { href: "/attendance", label: "Attendance" },
  { href: "/leave", label: "Leave Management" },
  { href: ESS_PROFILE_PATH, label: "My Profile" },
]

export default function Footer() {
  return (
    <footer className="border-t border-border bg-white">
      <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-t border-border pt-6">
          <div className="flex items-center gap-2">
            <Building2 className="h-5 w-5 text-muted" aria-hidden="true" />
            <span className="text-sm font-semibold text-foreground">Premium BPO Solutions</span>
          </div>
          <nav aria-label="Footer platform links" className="flex gap-6 text-sm">
            {platformLinks.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className="text-slate-600 transition hover:text-indigo-700"
              >
                {l.label}
              </Link>
            ))}
          </nav>
          <span className="text-xs text-muted">
            © {new Date().getFullYear()} Premium BPO Solutions. All rights reserved.
          </span>
        </div>
      </div>
    </footer>
  )
}
