import type { Metadata } from "next"
import Alert from "@/components/Alert"
import HrEmployeeForm from "@/components/HrEmployeeForm"
import { getHrAdminAccess } from "@/lib/hr-admin"

export const metadata: Metadata = {
  title: "Add employee · Premium BPO HCM",
}

export default async function NewEmployeePage() {
  const access = await getHrAdminAccess()
  if (!access.supabase) {
    return (
      <div className="space-y-5">
        <PageHeading />
        <Alert tone="amber" title="HR admin access required">{access.error}</Alert>
      </div>
    )
  }

  const [departments, locations, managers] = await Promise.all([
    access.supabase.from("departments").select("id, name").eq("is_active", true).order("name"),
    access.supabase.from("locations").select("id, name, city").eq("is_active", true).order("city"),
    access.supabase
      .from("employees")
      .select("id, employee_code, first_name, last_name, title")
      .in("employment_status", ["active", "probation"])
      .order("first_name"),
  ])
  if (departments.error) throw new Error(`Departments: ${departments.error.message}`)
  if (locations.error) throw new Error(`Locations: ${locations.error.message}`)
  if (managers.error) throw new Error(`Managers: ${managers.error.message}`)

  return (
    <div className="space-y-5">
      <PageHeading />
      <HrEmployeeForm
        departments={(departments.data ?? []).map((row) => ({
          id: row.id,
          label: row.name,
        }))}
        locations={(locations.data ?? []).map((row) => ({
          id: row.id,
          label: `${row.name} — ${row.city}`,
        }))}
        managers={(managers.data ?? []).map((row) => ({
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
        Create an employee record in Supabase. Sensitive payroll and identity information belongs in the restricted HR workflow.
      </p>
    </header>
  )
}
