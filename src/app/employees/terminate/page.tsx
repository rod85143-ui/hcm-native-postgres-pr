import type { Metadata } from "next"
import Alert from "@/components/Alert"
import EmployeeTerminationForm from "@/components/EmployeeTerminationForm"
import type { ManagedEmployeeOption } from "@/components/EmployeeTerminationForm"
import { getHrAdminAccess } from "@/lib/hr-admin"

export const metadata: Metadata = {
  title: "Terminate employee · Premium BPO HCM",
}

export default async function TerminateEmployeePage() {
  const access = await getHrAdminAccess()
  if (!access.supabase) {
    return (
      <div className="space-y-5">
        <PageHeading />
        <Alert tone="amber" title="HR admin access required">{access.error}</Alert>
      </div>
    )
  }

  const { data, error } = await access.supabase
    .from("employees")
    .select("id, employee_code, first_name, last_name, title, employment_status, hire_date, manager_id")
    .neq("employment_status", "terminated")
    .order("first_name")
  if (error) throw new Error(`Employees: ${error.message}`)

  const employees: ManagedEmployeeOption[] = data ?? []
  const karachiDate = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date())
  const today = [
    karachiDate.find((part) => part.type === "year")?.value,
    karachiDate.find((part) => part.type === "month")?.value,
    karachiDate.find((part) => part.type === "day")?.value,
  ].join("-")
  return (
    <div className="space-y-5">
      <PageHeading />
      <EmployeeTerminationForm
        employees={employees}
        today={today}
      />
    </div>
  )
}

function PageHeading() {
  return (
    <header>
      <h2 className="text-lg font-semibold text-foreground">Employee termination</h2>
      <p className="mt-1 text-sm text-muted">
        Termination retains historical records. If the employee has active direct reports, assign a replacement manager as part of the same transaction.
      </p>
    </header>
  )
}
