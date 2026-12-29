import "server-only"
import { queryOne, getClient } from "@/lib/db"

export interface HrAdminAccess {
  employeeId: string | null
  role: string | null
  error: string | null
  status: number | null
}

export async function getHrAdminAccess(): Promise<HrAdminAccess> {
  const client = await getClient()
  try {
    // Read session context (set by middleware from x-hcm-employee-id / x-hcm-user-role)
    const sessionRow = await queryOne<{ id: string | null; email: string | null }>(
      `SELECT current_setting('app.employee_id', true)::uuid AS id,
              current_setting('app.user_role', true) AS email`
    )

    const employeeId = sessionRow?.id ?? null
    const role = sessionRow?.email ?? null

    if (!employeeId) {
      return { employeeId: null, role: null, error: "Sign in with an HR admin account.", status: 401 }
    }

    // Verify role via user_roles
    const roleRow = await queryOne<{ role: string }>(
      `SELECT role FROM public.user_roles WHERE employee_id = $1`,
      [employeeId]
    )

    const empRole = roleRow?.role ?? null
    const isHrAdmin = empRole === "hr_admin" || empRole === "super_admin"

    if (!empRole) {
      return { employeeId, role: null, error: "This account is not mapped to an HCM employee.", status: 403 }
    }

    // Verify employee status
    const empRow = await queryOne<{ employment_status: string }>(
      `SELECT employment_status FROM public.employees WHERE id = $1`,
      [employeeId]
    )
    if (!empRow || empRow.employment_status === "terminated") {
      return { employeeId, role: empRole, error: "This employee account is inactive.", status: 403 }
    }

    if (!isHrAdmin) {
      return { employeeId, role: empRole, error: "HR administrator access required.", status: 403 }
    }

    return { employeeId, role: empRole, error: null, status: null }
  } finally {
    client.release()
  }
}