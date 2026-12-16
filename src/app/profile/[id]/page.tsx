import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import {
  CalendarDays,
  ChevronRight,
  Mail,
  MapPin,
  Phone,
  Building2,
  IdCard,
  FileText,
} from "lucide-react"
import { Avatar } from "@/components/Avatar"
import { StatusPill } from "@/components/StatusPill"
import DocumentViewer from "@/components/DocumentViewer"
import { getEmployeeDetail } from "@/lib/data"
import { cn } from "@/lib/cn"
import { formatDate, formatDateRange } from "@/lib/format"

interface ProfilePageProps {
  params: Promise<{ id: string }>
  searchParams: Promise<{ tab?: string }>
}

const TABS: { key: string; label: string; icon: React.ElementType }[] = [
  { key: "profile", label: "Profile", icon: IdCard },
  { key: "leave", label: "Leave", icon: CalendarDays },
  { key: "documents", label: "Documents", icon: FileText },
]

export async function generateMetadata({
  params,
}: ProfilePageProps): Promise<Metadata> {
  const { id } = await params
  const detail = await getEmployeeDetail(id)
  const name = detail
    ? `${detail.employee.first_name} ${detail.employee.last_name}`
    : "Profile"
  return { title: `${name} · Premium BPO HCM` }
}

export default async function ProfilePage({ params, searchParams }: ProfilePageProps) {
  const { id } = await params
  const { tab: tabParam } = await searchParams
  const activeTab = TABS.some((t) => t.key === tabParam) ? tabParam : "profile"

  const detail = await getEmployeeDetail(id)
  if (!detail) notFound()

  const { employee, department, location, manager, reports, leaveBalances, leaveRequests, documents, holidays } =
    detail
  const fullName = `${employee.first_name} ${employee.last_name}`

  const infoRows = [
    {
      icon: IdCard,
      label: "Employee code",
      value: employee.employee_code,
    },
    {
      icon: Mail,
      label: "Work email",
      value: employee.work_email,
    },
    {
      icon: Phone,
      label: "Phone",
      value: employee.phone ?? "Not provided",
    },
    {
      icon: Building2,
      label: "Department",
      value: department?.name ?? "Unassigned",
    },
    {
      icon: MapPin,
      label: "Location",
      value: location ? `${location.name} (${location.code})` : "Unassigned",
    },
    {
      icon: CalendarDays,
      label: "Hire date",
      value: formatDate(employee.hire_date),
    },
  ]

  const tabUrl = (key: string) => `/profile/${id}?tab=${key}`

  return (
    <div className="space-y-6">
      {/* Tab navigation */}
      <nav aria-label="Profile tabs" className="flex gap-1 border-b border-border">
        {TABS.map((t) => {
          const isActive = activeTab === t.key
          const Icon = t.icon
          return (
            <Link
              key={t.key}
              href={tabUrl(t.key)}
              className={cn(
                "flex items-center gap-2 px-3 py-3 text-sm font-medium border-b-2 transition-colors",
                isActive
                  ? "border-indigo-500 text-indigo-700"
                  : "border-transparent text-slate-500 hover:text-slate-700 hover:bg-slate-50/50",
              )}
              aria-current={isActive ? "page" : undefined}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {t.label}
            </Link>
          )
        })}
      </nav>

      {activeTab === "profile" && (
        <>
          {/* Header card */}
          <section
            aria-label="Employee header"
            className="rounded-2xl bg-surface p-6 shadow-sm ring-1 ring-border"
          >
            <div className="flex flex-col gap-6 sm:flex-row sm:items-start">
              <Avatar name={fullName} size="xl" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="text-2xl font-semibold tracking-tight text-foreground">
                    {fullName}
                  </h2>
                  <StatusPill status={employee.employment_status} />
                </div>
                <p className="mt-1 text-sm text-muted">{employee.title}</p>
                {manager && (
                  <p className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted">
                    Reports to{" "}
                    <Link
                      href={`/profile/${manager.id}`}
                      className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1 font-medium text-foreground transition hover:border-indigo-300 hover:text-indigo-700"
                    >
                      <Avatar name={manager.full_name} size="sm" />
                      {manager.full_name}
                      <span className="text-xs font-normal text-muted">
                        {manager.title}
                      </span>
                    </Link>
                  </p>
                )}
              </div>
            </div>

            <dl className="mt-6 grid grid-cols-1 gap-4 border-t border-border pt-6 sm:grid-cols-2 lg:grid-cols-3">
              {infoRows.map((row) => {
                const Icon = row.icon
                return (
                  <div key={row.label} className="flex items-start gap-3">
                    <Icon
                      className="mt-0.5 h-4 w-4 shrink-0 text-muted"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <dt className="text-xs font-medium uppercase tracking-wide text-muted">
                        {row.label}
                      </dt>
                      <dd className="mt-0.5 truncate text-sm text-foreground">
                        {row.value}
                      </dd>
                    </div>
                  </div>
                )
              })}
            </dl>
          </section>

          {/* Direct reports */}
          {reports.length > 0 && (
            <section aria-label="Direct reports">
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">
                Direct reports ({reports.length})
              </h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {reports.map((report) => (
                  <Link
                    key={report.id}
                    href={`/profile/${report.id}`}
                    className="group flex items-center gap-3 rounded-2xl bg-surface p-4 shadow-sm ring-1 ring-border transition hover:shadow-md hover:ring-indigo-300"
                  >
                    <Avatar name={report.full_name} size="md" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-foreground group-hover:text-indigo-700">
                        {report.full_name}
                      </span>
                      <span className="block truncate text-xs text-muted">
                        {report.title}
                      </span>
                    </span>
                    <StatusPill status={report.employment_status} />
                    <ChevronRight
                      className="h-4 w-4 shrink-0 text-muted"
                      aria-hidden="true"
                    />
                  </Link>
                ))}
              </div>
            </section>
          )}

          {/* Upcoming holidays */}
          <section
            aria-label="Upcoming holidays"
            className="rounded-2xl bg-surface p-6 shadow-sm ring-1 ring-border"
          >
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
              Upcoming holidays
            </h2>
            <ul className="mt-4 space-y-3">
              {holidays
                .slice()
                .sort((a, b) => a.holiday_date.localeCompare(b.holiday_date))
                .map((holiday) => (
                  <li
                    key={holiday.id}
                    className="flex items-start justify-between gap-3 text-sm"
                  >
                    <span className="text-foreground">{holiday.name}</span>
                    <span className="shrink-0 text-xs text-muted">
                      {formatDate(holiday.holiday_date)}
                      {holiday.is_optional ? " · Optional" : ""}
                    </span>
                  </li>
                ))}
            </ul>
          </section>
        </>
      )}

      {activeTab === "leave" && (
        <div className="grid gap-6 lg:grid-cols-3">
          {/* Leave balances */}
          <section
            aria-label="Leave balances"
            className="rounded-2xl bg-surface p-6 shadow-sm ring-1 ring-border lg:col-span-2"
          >
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
              Leave balances · {new Date().getUTCFullYear()}
            </h2>
            {leaveBalances.length === 0 ? (
              <p className="mt-4 text-sm text-muted">No leave balances on record.</p>
            ) : (
              <div className="mt-4 space-y-5">
                {leaveBalances.map((balance) => {
                  const total =
                    balance.entitled_days + balance.carried_over_days
                  const remaining = Math.max(total - balance.used_days, 0)
                  const usedPct =
                    total > 0 ? Math.min((balance.used_days / total) * 100, 100) : 0
                  return (
                    <div key={balance.id}>
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="text-sm font-medium text-foreground">
                          {balance.leave_type_name}
                        </p>
                        <p className="text-xs text-muted">
                          <span className="font-semibold text-foreground">
                            {remaining} of {total}
                          </span>{" "}
                          days remaining
                        </p>
                      </div>
                      <div
                        className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-slate-100"
                        role="progressbar"
                        aria-valuenow={balance.used_days}
                        aria-valuemin={0}
                        aria-valuemax={total}
                        aria-label={`${balance.leave_type_name}: ${balance.used_days} of ${total} days used`}
                      >
                        <div
                          className="h-full rounded-full bg-indigo-600"
                          style={{ width: `${usedPct}%` }}
                        />
                      </div>
                      <p className="mt-1.5 text-[11px] text-muted">
                        {balance.used_days} used · {balance.entitled_days} entitled
                        {balance.carried_over_days > 0
                          ? ` + ${balance.carried_over_days} carried over`
                          : ""}
                      </p>
                    </div>
                  )
                })}
              </div>
            )}
          </section>

          {/* Leave requests */}
          <section
            aria-label="Leave requests"
            className="rounded-2xl bg-surface shadow-sm ring-1 ring-border"
          >
            <div className="p-6 pb-0">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
                Leave requests
              </h2>
            </div>
            {leaveRequests.length === 0 ? (
              <p className="p-6 text-sm text-muted">No leave requests on record.</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead>
                    <tr className="border-y border-border text-xs uppercase tracking-wide text-muted">
                      <th scope="col" className="px-6 py-3 font-medium">Type</th>
                      <th scope="col" className="px-6 py-3 font-medium">Dates</th>
                      <th scope="col" className="px-6 py-3 font-medium">Days</th>
                      <th scope="col" className="px-6 py-3 font-medium">Status</th>
                      <th scope="col" className="px-6 py-3 font-medium">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {leaveRequests.map((request) => (
                      <tr key={request.id} className="border-b border-border last:border-b-0">
                        <td className="px-6 py-3.5 font-medium text-foreground">
                          {request.leave_type_name}
                        </td>
                        <td className="px-6 py-3.5 text-muted">
                          {formatDateRange(request.start_date, request.end_date)}
                        </td>
                        <td className="px-6 py-3.5 text-muted">
                          {request.days_requested}
                        </td>
                        <td className="px-6 py-3.5">
                          <StatusPill status={request.status} />
                        </td>
                        <td className="px-6 py-3.5 text-muted">
                          {request.reason ?? "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {activeTab === "documents" && (
        <section aria-label="Documents" className="rounded-2xl bg-surface shadow-sm ring-1 ring-border">
          <div className="p-6 pb-0">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
              Documents
            </h2>
          </div>
          <div className="p-6">
            <DocumentViewer documents={documents} />
          </div>
        </section>
      )}
    </div>
  )
}
