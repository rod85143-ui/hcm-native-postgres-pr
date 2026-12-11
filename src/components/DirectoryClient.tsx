"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { Building2, Mail, MapPin, Search, Users } from "lucide-react"
import { Avatar } from "@/components/Avatar"
import { StatusPill } from "@/components/StatusPill"
import type { DirectoryProfile } from "@/types/database.types"

const ALL = "all"

function uniqueSorted(values: Array<string | null>): string[] {
  return [...new Set(values.filter((v): v is string => Boolean(v)))].sort((a, b) =>
    a.localeCompare(b),
  )
}

const selectClasses =
  "h-10 w-full rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"

export default function DirectoryClient({
  profiles,
}: {
  profiles: DirectoryProfile[]
}) {
  const [query, setQuery] = useState("")
  const [department, setDepartment] = useState(ALL)
  const [status, setStatus] = useState(ALL)
  const [location, setLocation] = useState(ALL)

  const departments = useMemo(() => uniqueSorted(profiles.map((p) => p.department)), [profiles])
  const locations = useMemo(() => uniqueSorted(profiles.map((p) => p.location)), [profiles])
  const statuses = useMemo(() => uniqueSorted(profiles.map((p) => p.employment_status)), [profiles])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return profiles.filter((p) => {
      if (q) {
        const haystack = `${p.full_name} ${p.title} ${p.work_email} ${p.employee_code}`.toLowerCase()
        if (!haystack.includes(q)) return false
      }
      if (department !== ALL && p.department !== department) return false
      if (status !== ALL && p.employment_status !== status) return false
      if (location !== ALL && p.location !== location) return false
      return true
    })
  }, [profiles, query, department, status, location])

  return (
    <div className="space-y-6">
      {/* Filters */}
      <section aria-label="Directory filters" className="rounded-2xl bg-surface p-4 shadow-sm ring-1 ring-border sm:p-6">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="relative sm:col-span-2 lg:col-span-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
              aria-hidden="true"
            />
            <label htmlFor="directory-search" className="sr-only">
              Search by name, title, email, or employee code
            </label>
            <input
              id="directory-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, title, email, code..."
              className="h-10 w-full rounded-lg border border-border bg-white pl-9 pr-3 text-sm text-foreground shadow-sm outline-none transition placeholder:text-muted focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
            />
          </div>

          <div>
            <label htmlFor="filter-department" className="sr-only">
              Filter by department
            </label>
            <select
              id="filter-department"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              className={selectClasses}
            >
              <option value={ALL}>All departments</option>
              {departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="filter-status" className="sr-only">
              Filter by status
            </label>
            <select
              id="filter-status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className={selectClasses}
            >
              <option value={ALL}>All statuses</option>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {s.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="filter-location" className="sr-only">
              Filter by location
            </label>
            <select
              id="filter-location"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className={selectClasses}
            >
              <option value={ALL}>All locations</option>
              {locations.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </div>
        </div>

        <p className="mt-4 text-sm text-muted" role="status">
          Showing{" "}
          <span className="font-semibold text-foreground">{filtered.length}</span> of{" "}
          {profiles.length} employees
        </p>
      </section>

      {/* Results */}
      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl bg-surface px-6 py-16 text-center shadow-sm ring-1 ring-border">
          <span className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-slate-100">
            <Users className="h-7 w-7 text-slate-400" aria-hidden="true" />
          </span>
          <h2 className="mt-4 text-sm font-semibold text-foreground">
            No employees match your filters
          </h2>
          <p className="mt-1 text-sm text-muted">
            Try clearing the search box or resetting the filters.
          </p>
        </div>
      ) : (
        <ul
          aria-label="Employee results"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3"
        >
          {filtered.map((p) => (
            <li key={p.id}>
              <Link
                href={`/profile/${p.id}`}
                className="group flex h-full flex-col rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-border transition hover:shadow-md hover:ring-indigo-300"
              >
                <div className="flex items-start gap-4">
                  <Avatar name={p.full_name} size="lg" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="truncate text-sm font-semibold text-foreground group-hover:text-indigo-700">
                        {p.full_name}
                      </h3>
                      <StatusPill status={p.employment_status} />
                    </div>
                    <p className="mt-0.5 truncate text-sm text-muted">{p.title}</p>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  {p.department && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
                      <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                      {p.department}
                    </span>
                  )}
                  {p.location && (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
                      <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                      {p.location}
                    </span>
                  )}
                </div>

                <div className="mt-4 space-y-1.5 border-t border-border pt-4 text-xs text-muted">
                  <p className="flex items-center gap-2">
                    <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{p.work_email}</span>
                  </p>
                  <p>
                    <span className="font-medium text-slate-500">{p.employee_code}</span>
                    {p.manager_name ? ` · Reports to ${p.manager_name}` : ""}
                  </p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
