import { queryOne, setSessionContext, getClient } from "@/lib/db"

export interface SessionEmployee {
  employeeId: string | null
  role: string | null
  error: string | null
  status: number
}

/**
 * Resolves the signed-in user's employee row. If employeeId/userRole are not
 * provided, reads them from the PostgreSQL session context (app.employee_id,
 * app.user_role) which middleware sets from x-hcm-employee-id /
 * x-hcm-user-role headers.
 */
export async function getSessionEmployee(
  employeeId?: string | null,
  userRole?: string | null
): Promise<SessionEmployee> {
  const client = await getClient()
  try {
    // If not provided, read from session context
    if (!employeeId || !userRole) {
      const sessionRow = await queryOne<{ id: string | null; email: string | null }>(
        `SELECT current_setting('app.employee_id', true)::uuid AS id,
                current_setting('app.user_role', true) AS email`
      )
      if (!employeeId) employeeId = sessionRow?.id ?? null
      if (!userRole) userRole = sessionRow?.email ?? null
    }

    // Set session context for RLS
    await setSessionContext(client, employeeId, userRole)

    if (!employeeId) {
      return {
        employeeId: null,
        role: null,
        error: "Authentication required.",
        status: 401,
      }
    }

    // Preferred: user_roles mapping (employee_id → role)
    const roleRow = await queryOne<{ employee_id: string; role: string }>(
      `SELECT employee_id, role FROM public.user_roles WHERE employee_id = $1`,
      [employeeId]
    )

    if (roleRow) {
      const empRow = await queryOne<{ employment_status: string }>(
        `SELECT employment_status FROM public.employees WHERE id = $1`,
        [roleRow.employee_id]
      )
      if (!empRow || empRow.employment_status === "terminated") {
        return {
          employeeId: null,
          role: null,
          error: "This employee account is inactive.",
          status: 403,
        }
      }
      return {
        employeeId: roleRow.employee_id,
        role: roleRow.role,
        error: null,
        status: 200,
      }
    }

    // Fallback: work email match against employees (if employeeId is an email)
    const empRow = await queryOne<{ id: string; employment_status: string }>(
      `SELECT id, employment_status FROM public.employees WHERE work_email = $1`,
      [employeeId.trim().toLowerCase()]
    )
    if (empRow) {
      if (empRow.employment_status === "terminated") {
        return {
          employeeId: null,
          role: null,
          error: "This employee account is inactive.",
          status: 403,
        }
      }
      return {
        employeeId: empRow.id,
        role: userRole ?? null,
        error: null,
        status: 200,
      }
    }

    return {
      employeeId: null,
      role: userRole ?? null,
      error: "No employee record is mapped to this account.",
      status: 403,
    }
  } finally {
    client.release()
  }
}