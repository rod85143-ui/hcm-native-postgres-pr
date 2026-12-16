"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Loader2, UserPlus } from "lucide-react"
import SearchableSelect from "@/components/SearchableSelect"

type Option = { id: string; label: string }

const fieldClass =
  "h-11 w-full rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"

export default function HrEmployeeForm({
  departments,
  locations,
  managers,
}: {
  departments: Option[]
  locations: Option[]
  managers: Option[]
}) {
  const router = useRouter()
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const [managerId, setManagerId] = useState("")

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formElement = event.currentTarget
    setSaving(true)
    setMessage("")
    setError("")
    const form = new FormData(formElement)
    const payload = { ...Object.fromEntries(form.entries()), manager_id: managerId || null }

    try {
      const response = await fetch("/api/employees", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const result = (await response.json()) as { error?: string; message?: string }
      if (!response.ok) {
        setError(result.error ?? "Employee could not be added.")
        return
      }
      setMessage(result.message ?? "Employee added.")
      formElement.reset()
      setManagerId("")
      router.refresh()
    } catch {
      setError("Network error. Please try again.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      onSubmit={submit}
      className="rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-border sm:p-7"
    >
      <div className="mb-6 flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
          <UserPlus className="h-5 w-5" aria-hidden="true" />
        </span>
        <div>
          <h3 className="text-sm font-semibold text-foreground">Employee details</h3>
          <p className="mt-1 text-xs text-muted">
            Adding a record writes an audited change. Do not enter confidential payroll or identity data here.
          </p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1.5 text-xs font-medium text-slate-600">
          Employee code <span className="text-rose-600">*</span>
          <input name="employee_code" required maxLength={40} className={fieldClass} placeholder="EMP-0031" />
        </label>
        <label className="space-y-1.5 text-xs font-medium text-slate-600">
          Work email <span className="text-rose-600">*</span>
          <input name="work_email" type="email" required maxLength={254} className={fieldClass} placeholder="name@company.com" />
        </label>
        <label className="space-y-1.5 text-xs font-medium text-slate-600">
          First name <span className="text-rose-600">*</span>
          <input name="first_name" required maxLength={100} className={fieldClass} />
        </label>
        <label className="space-y-1.5 text-xs font-medium text-slate-600">
          Last name <span className="text-rose-600">*</span>
          <input name="last_name" required maxLength={100} className={fieldClass} />
        </label>
        <label className="space-y-1.5 text-xs font-medium text-slate-600">
          Job title <span className="text-rose-600">*</span>
          <input name="title" required maxLength={120} className={fieldClass} />
        </label>
        <label className="space-y-1.5 text-xs font-medium text-slate-600">
          Hire date <span className="text-rose-600">*</span>
          <input name="hire_date" type="date" required className={fieldClass} />
        </label>
        <label className="space-y-1.5 text-xs font-medium text-slate-600">
          Department
          <select name="department_id" defaultValue="" className={fieldClass}>
            <option value="">Unassigned</option>
            {departments.map((option) => (
              <option key={option.id} value={option.id}>{option.label}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1.5 text-xs font-medium text-slate-600">
          Location
          <select name="location_id" defaultValue="" className={fieldClass}>
            <option value="">Unassigned</option>
            {locations.map((option) => (
              <option key={option.id} value={option.id}>{option.label}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1.5 text-xs font-medium text-slate-600 sm:col-span-2">
          Manager
          <SearchableSelect
            options={managers}
            value={managerId}
            onChange={setManagerId}
            placeholder="Search manager by name, code, or title"
            emptyLabel="No manager"
          />
        </label>
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          Add employee
        </button>
        <p role="status" className="text-sm text-emerald-700">{message}</p>
        <p role="alert" className="text-sm text-rose-700">{error}</p>
      </div>
    </form>
  )
}
