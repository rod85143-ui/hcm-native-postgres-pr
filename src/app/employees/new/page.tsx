import type { Metadata } from "next"
import Alert from "@/components/Alert"
import HrEmployeeForm from "@/components/HrEmployeeForm"
import { getHrAdminAccess } from "@/lib/hr-admin"
import { query } from "@/lib/db"

export const metadata: Metadata = {
  title: "Add employee · Premium BPO HCM",
}

export default async function NewEmployeePage() {
  const access = await getHrAdminAccess()
  if (access.error) {
    return (
      <div className="space-y-5">
        <PageHeading />
        <Alert tone="amber" title="HR admin access required">{access.error}</Alert>
      </div>
    )
  }

  const [departments, locations, managers] = await Promise.all([
    query<{ id: string; name: string }>(
      `SELECT id, name FROM public.departments WHERE is_active = true ORDER BY name`,
    ),
    query<{ id: string; name: string; city: string }>(
      `SELECT id, name, city FROM public.locations WHERE is_active = true ORDER BY city`,
    ),
    query<{ id: string; employee_code: string; first_name: string; last_name: string; title: string }>(
      `SELECT id, employee_code, first_name, last_name, title
       FROM public.employees
       WHERE employment_status IN ('active', 'probation')
       ORDER BY first_name`,
    ),
  ])
  if (departments === null) throw new Error("Departments: query failed")
  if (locations === null) throw new Error("Locations: query failed")
  if (managers === null) throw new Error("Managers: query failed")

  return (
    <div className="space-y-5">
      <PageHeading />
      <HrEmployeeForm
        departments={departments.map((row) => ({
          id: row.id,
          label: row.name,
        }))}
        locations={locations.map((row) => ({
          id: row.id,
          label: `${row.name} — ${row.city}`,
        }))}
        managers={managers.map((row) => ({
          id: row.id,
          label: `${row.employee_code} · ${row.first_name} ${row.last_name} — ${row.title}`,
        }))}
      />
    </div>
  )
}

function PageHeading() {
  return (
    <header>
      <h2 className="text-lg font-semibold text-foreground">Add employee</h2>
      <p className="mt-1 text-sm text-muted">
        Create an employee record. Sensitive payroll and identity information belongs in the restricted HR workflow.
      </p>
    </header>
  )
}
