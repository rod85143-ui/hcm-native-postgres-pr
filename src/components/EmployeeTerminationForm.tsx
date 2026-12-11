"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Loader2, UserRoundX } from "lucide-react"

export type ManagedEmployeeOption = {
  id: string
  employee_code: string
  first_name: string
  last_name: string
  title: string
  employment_status: string
  hire_date: string
  manager_id: string | null
}

const fieldClass =
  "h-11 w-full rounded-lg border border-border bg-white px-3 text-sm text-foreground shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"

export default function EmployeeTerminationForm({
  employees,
  today,
}: {
  employees: ManagedEmployeeOption[]
  today: string
}) {
  const router = useRouter()
  const [employeeId, setEmployeeId] = useState("")
  const [replacementManagerId, setReplacementManagerId] = useState("")
  const [terminationDate, setTerminationDate] = useState(today)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")

  const selectedEmployee = employees.find((employee) => employee.id === employeeId)
  const directReports = useMemo(
    () => employees.filter((employee) => employee.manager_id === employeeId),
    [employees, employeeId],
  )
  const replacementManagers = employees.filter(
    (employee) =>
      employee.id !== employeeId &&
      (employee.employment_status === "active" || employee.employment_status === "probation"),
  )

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!selectedEmployee) return
    const needsReplacement = directReports.length > 0
    if (needsReplacement && !replacementManagerId) {
      setError("Select an active replacement manager for this employee’s direct reports.")
      return
    }
    if (!window.confirm(
      `Terminate ${selectedEmployee.first_name} ${selectedEmployee.last_name} effective ${terminationDate}? This is recorded in the audit log.`,
    )) return

    setSaving(true)
    setMessage("")
    setError("")
    try {
      const response = await fetch("/api/employees/terminate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employee_id: employeeId,
          termination_date: terminationDate,
          replacement_manager_id: replacementManagerId || null,
        }),
      })
      const result = (await response.json()) as { error?: string; message?: string }
      if (!response.ok) {
        setError(result.error ?? "Termination could not be completed.")
        return
      }
      setMessage(result.message ?? "Termination recorded.")
      setEmployeeId("")
      setReplacementManagerId("")
      router.refresh()
    } catch {
      setError("Network error. Please try again.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} className="rounded-2xl bg-surface p-5 shadow-sm ring-1 ring-border sm:p-7">
      <div className="mb-6 flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
          <UserRoundX className="h-5 w-5" aria-hidden="true" />
        </span>
        <div>
          <h3 className="text-sm font-semibold text-foreground">Record employee termination</h3>
          <p className="mt-1 text-xs text-muted">
            The employee record is retained and marked terminated. The change is captured in the immutable audit log.
          </p>
        </div>
      </div>

      {employees.length === 0 ? (
        <p className="rounded-lg bg-slate-50 p-4 text-sm text-muted">No non-terminated employees are available.</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-1.5 text-xs font-medium text-slate-600">
            Employee <span className="text-rose-600">*</span>
            <select
              required
              value={employeeId}
              onChange={(event) => {
                setEmployeeId(event.target.value)
                setReplacementManagerId("")
                setError("")
              }}
              className={fieldClass}
            >
              <option value="">Select an employee</option>
              {employees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.employee_code} · {employee.first_name} {employee.last_name} — {employee.title}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1.5 text-xs font-medium text-slate-600">
            Effective date <span className="text-rose-600">*</span>
            <input
              required
              type="date"
              min={selectedEmployee?.hire_date}
              value={terminationDate}
              onChange={(event) => setTerminationDate(event.target.value)}
              className={fieldClass}
            />
          </label>

          {directReports.length > 0 && (
            <label className="space-y-1.5 text-xs font-medium text-slate-600 sm:col-span-2">
              Replacement manager for {directReports.length} direct report{directReports.length === 1 ? "" : "s"}
              <span className="text-rose-600"> *</span>
              <select
                required
                value={replacementManagerId}
                onChange={(event) => setReplacementManagerId(event.target.value)}
                className={fieldClass}
              >
                <option value="">Select an active manager</option>
                {replacementManagers.map((employee) => (
                  <option key={employee.id} value={employee.id}>
                    {employee.employee_code} · {employee.first_name} {employee.last_name} — {employee.title}
                  </option>
                ))}
              </select>
              {replacementManagers.length === 0 && (
                <span className="block text-xs font-normal text-rose-700">
                  No eligible replacement is available. Add or activate a manager first.
                </span>
              )}
            </label>
          )}
        </div>
      )}

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
        <button
          type="submit"
          disabled={saving || employees.length === 0 || !employeeId || (directReports.length > 0 && !replacementManagers.length)}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-rose-600 px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          Confirm termination
        </button>
        <p role="status" className="text-sm text-emerald-700">{message}</p>
        <p role="alert" className="text-sm text-rose-700">{error}</p>
      </div>
    </form>
  )
}
