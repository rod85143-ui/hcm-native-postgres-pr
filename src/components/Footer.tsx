import Link from "next/link"
import { Building2, CalendarCheck, CalendarDays, LayoutDashboard, Mail, MapPin, Network, UserCircle, Users } from "lucide-react"
import { ESS_PROFILE_PATH } from "@/components/Sidebar"

const platformLinks = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/directory", label: "Employee Directory", icon: Users },
  { href: "/org-chart", label: "Org Chart", icon: Network },
  { href: "/attendance", label: "Attendance", icon: CalendarCheck },
  { href: "/leave", label: "Leave Management", icon: CalendarDays },
  { href: ESS_PROFILE_PATH, label: "My Profile", icon: UserCircle },
]

const offices = [
  { name: "Karachi Head Office", code: "KHI-HQ", city: "Karachi, Pakistan" },
  { name: "Lahore Branch", code: "LHE-01", city: "Lahore, Pakistan" },
]

/** Professional site footer for Premium BPO Solutions. */
export default function Footer() {
  return (
    <footer className="border-t border-border bg-white">
      <div className="mx-auto grid w-full max-w-7xl gap-10 px-4 py-10 sm:grid-cols-2 sm:px-6 lg:grid-cols-4 lg:px-8">
        {/* Company */}
        <div className="sm:col-span-2 lg:col-span-1">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Building2 className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <div className="leading-tight">
              <p className="text-sm font-semibold text-foreground">
                Premium BPO Solutions
              </p>
              <p className="text-xs text-muted">Human Capital Management</p>
            </div>
          </div>
          <p className="mt-4 text-sm leading-relaxed text-muted">
            The internal HCM platform for Premium BPO Solutions — employee
            directory, org chart, attendance, leave, and self-service in one
            secure workspace.
          </p>
        </div>

        {/* Platform */}
        <nav aria-label="Footer platform links">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
            Platform
          </h3>
          <ul className="mt-4 space-y-2.5">
            {platformLinks.map((l) => (
              <li key={l.href}>
                <Link
                  href={l.href}
                  className="text-sm text-slate-600 transition hover:text-indigo-700"
                >
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        {/* Offices */}
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
            Offices
          </h3>
          <ul className="mt-4 space-y-3">
            {offices.map((o) => (
              <li key={o.code} className="flex items-start gap-2.5">
                <MapPin
                  className="mt-0.5 h-4 w-4 shrink-0 text-indigo-500"
                  aria-hidden="true"
                />
                <span className="text-sm leading-snug text-slate-600">
                  <span className="block font-medium text-foreground">{o.name}</span>
                  {o.city} · {o.code}
                </span>
              </li>
            ))}
          </ul>
        </div>

        {/* Contact */}
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">
            Contact
          </h3>
          <ul className="mt-4 space-y-3">
            <li className="flex items-center gap-2.5">
              <Mail className="h-4 w-4 shrink-0 text-indigo-500" aria-hidden="true" />
              <a
                href="mailto:hr@premiumbposolutions.com"
                className="text-sm text-slate-600 transition hover:text-indigo-700"
              >
                hr@premiumbposolutions.com
              </a>
            </li>
            <li className="flex items-center gap-2.5">
              <Building2 className="h-4 w-4 shrink-0 text-indigo-500" aria-hidden="true" />
              <span className="text-sm text-slate-600">
                hcm.premiumbposolutions.com
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <CalendarDays className="mt-0.5 h-4 w-4 shrink-0 text-indigo-500" aria-hidden="true" />
              <span className="text-sm text-slate-600">
                HR service desk hours
                <span className="block text-xs text-muted">Mon–Fri, 9:00–18:00 (PKT)</span>
              </span>
            </li>
          </ul>
        </div>
      </div>

      <div className="border-t border-border">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-muted sm:px-6 lg:px-8">
          <span>
            © {new Date().getFullYear()} Premium BPO Solutions. All rights
            reserved.
          </span>
          <span>Powered by Supabase · Next.js</span>
        </div>
      </div>
    </footer>
  )
}
