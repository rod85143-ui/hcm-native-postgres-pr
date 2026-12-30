import type { Metadata } from "next"
import { getSessionEmployee } from "@/lib/session-employee"
import Alert from "@/components/Alert"
import StatCard from "@/components/StatCard"
import { StatusPill } from "@/components/StatusPill"

interface PayrollRun {
  id: string
  run_name: string
  pay_period_from: string
  pay_period_to: string
  pay_date: string
  status: string
  total_gross: number
  total_deductions: number
  total_net: number
  created_at: string
  updated_at: string
  locked_at: string | null
  disbursed_at: string | null
}

interface VarianceRow {
  employee_id: string
  employee_code: string
  first_name: string
  last_name: string
  current_gross: number
  current_net: number
  prev_gross: number
  prev_net: number
  gross_delta: number
  net_delta: number
  gross_delta_percent: number | null
  net_delta_percent: number | null
}

export const metadata: Metadata = {
  title: "Payroll Admin · Premium BPO HCM",
}

export default async function PayrollAdminPage() {
  const { employeeId, role, error } = await getSessionEmployee()
  if (error) {
    return (
      <div className="space-y-6">
        <h1 className="text-lg font-semibold text-foreground">Payroll Admin</h1>
        <Alert tone="amber" title="HR admin access required">
          {error}
        </Alert>
      </div>
    )
  }
  if (!employeeId || (role !== "hr_admin" && role !== "super_admin" && role !== "finance_admin")) {
    return (
      <div className="space-y-6">
        <h1 className="text-lg font-semibold text-foreground">Payroll Admin</h1>
        <Alert tone="amber" title="Access denied">
          Payroll admin access required. HR admin, super admin, or finance admin role needed.
        </Alert>
      </div>
    )
  }

  // Fetch payroll runs via enqueue endpoint (creates if not exists)
  let runs: PayrollRun[] = []
  try {
    const enqueueRes = await fetch("/api/payroll/enqueue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ run_id: "00000000-0000-0000-000000000000" }),
    })
    if (enqueueRes.ok) {
      const enqueueData = await enqueueRes.json()
      const statusRes = await fetch(
        `/api/payroll/${enqueueData.run_id}/status`,
        { headers: { "Content-Type": "application/json" } }
      )
      if (statusRes.ok) {
        const statusData = await statusRes.json()
        runs = [statusData.job]
      }
    }
  } catch {
    // Ignore errors, runs will be empty
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-semibold text-foreground">Payroll Admin</h1>
        <p className="mt-1 text-sm text-muted">
          Manage payroll runs, adjustments, and variance analysis. All data
          comes from native PostgreSQL via Row Level Security.
        </p>
      </div>

      <div className="flex flex-col lg:flex-row gap-4 items-end">
        <button
          onClick={() => {
            // Trigger enqueue via client-side fetch
            ;(async () => {
              try {
                const res = await fetch("/api/payroll/enqueue", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    run_id: "00000000-0000-0000-0000-000000000000",
                  }),
                })
                if (res.ok) {
                  const data = await res.json()
                  window.location.href = `/api/payroll/${data.run_id}/status`
                }
              } catch {
                // Ignore errors
              }
            })()
          }}
          className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground shadow-sm transition hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
        >
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          Enqueue Draft Payroll
        </button>
      </div>

      {runs.length === 0 ? (
        <div className="rounded-lg border border-muted p-6 text-center">
          <h2 className="text-sm font-semibold text-muted-foreground">No payroll runs</h2>
          <p className="text-sm">
            Click &apos;Enqueue Draft Payroll&apos; to create your first payroll run.
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="p-4 rounded-lg bg-muted/50">
              <p className="text-xs font-semibold text-muted-foreground">Total Gross</p>
              <p className="text-lg font-semibold">${runs[0].total_gross.toLocaleString()}</p>
            </div>
            <div className="p-4 rounded-lg bg-muted/50">
              <p className="text-xs font-semibold text-muted-foreground">Total Deductions</p>
              <p className="text-lg font-semibold">${runs[0].total_deductions.toLocaleString()}</p>
            </div>
            <div className="p-4 rounded-lg bg-muted/50">
              <p className="text-xs font-semibold text-muted-foreground">Net Pay</p>
              <p className="text-lg font-semibold">${runs[0].total_net.toLocaleString()}</p>
            </div>
          </div>

          <div className="mt-6">
            <h2 className="text-sm font-semibold text-muted-foreground">Payroll Run Details</h2>
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className="text-left font-medium text-muted-foreground">Field</th>
                  <th className="text-left font-medium text-muted-foreground">Value</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-t border-border">
                  <td className="py-3">Run Name</td>
                  <td className="py-3">{runs[0].run_name}</td>
                </tr>
                <tr className="border-t border-border">
                  <td className="py-3">Status</td>
                  <td className="py-3">
                    <StatusPill status={runs[0].status} />
                  </td>
                </tr>
                <tr className="border-t border-border">
                  <td className="py-3">Period</td>
                  <td className="py-3">{runs[0].pay_period_from} to {runs[0].pay_period_to}</td>
                </tr>
                <tr className="border-t border-border">
                  <td className="py-3">Pay Date</td>
                  <td className="py-3">{runs[0].pay_date}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Variance Section */}
          <div className="mt-8">
            <h2 className="text-sm font-semibold text-muted-foreground">Month-over-Month Variance</h2>
            <p className="text-xs text-muted-foreground mb-4">
              Compare current month against previous month payroll runs.
            </p>
            <button
              onClick={() => {
                ;(async () => {
                  const res = await fetch(
                    `/api/payroll/${runs[0].id}/variance/${runs[0].id}`,
                    { headers: { "Content-Type": "application/json" } }
                  )
                  if (res.ok) {
                    const data = await res.json()
                    console.log("Variance data:", data.variances)
                  }
                })()
              }}
              className="inline-flex items-center gap-2 rounded-md border border-input bg-transparent px-3 py-2 text-sm font-medium text-muted-foreground shadow-sm transition hover:bg-accent hover:text-accent-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Refresh Variance
            </button>
          </div>
        </>
      )}
    </div>
  )
}
