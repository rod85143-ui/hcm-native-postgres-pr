import { createServerSupabaseClient } from "@/lib/supabase/server"

/**
 * Resolves the signed-in user's employee row (via the user_roles mapping,
 * falling back to a work-email match). Used by the approval API routes to
 * stamp `decided_by` / `employee_id`.
 */
export async function getSessionEmployee() {
  const supabase = await createServerSupabaseClient()
  if (!supabase) {
    return {
      supabase: null,
      employeeId: null as string | null,
      role: null as string | null,
      error: "Supabase is not configured.",
      status: 503,
    }
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()
  if (authError) {
    return {
      supabase: null,
      employeeId: null,
      role: null,
      error: `Unable to verify the Supabase session: ${authError.message}`,
      status: 503,
    }
  }
  if (!user) {
    return {
      supabase,
      employeeId: null,
      role: null,
      error: "Authentication required.",
      status: 401,
    }
  }

  // Preferred: user_roles mapping (user_id → employee_id + role)
  const { data: role, error: roleError } = await supabase
    .from("user_roles")
    .select("employee_id, role")
    .eq("user_id", user.id)
    .maybeSingle()
  if (roleError) {
    return {
      supabase: null,
      employeeId: null,
      role: null,
      error: `Unable to load the user role: ${roleError.message}`,
      status: 503,
    }
  }

  if (role?.employee_id) {
    const { data: employee, error: employeeError } = await supabase
      .from("employees")
      .select("employment_status")
      .eq("id", role.employee_id)
      .maybeSingle()
    if (employeeError) {
      return {
        supabase: null,
        employeeId: null,
        role: null,
        error: `Unable to verify employee status: ${employeeError.message}`,
        status: 503,
      }
    }
    if (!employee || employee.employment_status === "terminated") {
      return {
        supabase: null,
        employeeId: null,
        role: null,
        error: "This employee account is inactive.",
        status: 403,
      }
    }
    return { supabase, employeeId: role.employee_id, role: role.role, error: null, status: 200 }
  }

  // Fallback: work email match against employees
  if (user.email) {
    const { data: emp, error: employeeError } = await supabase
      .from("employees")
      .select("id, employment_status")
      .eq("work_email", user.email.trim().toLowerCase())
      .maybeSingle()
    if (employeeError) {
      return {
        supabase: null,
        employeeId: null,
        role: null,
        error: `Unable to map the signed-in user to an employee: ${employeeError.message}`,
        status: 503,
      }
    }
    if (emp) {
      if (emp.employment_status === "terminated") {
        return {
          supabase: null,
          employeeId: null,
          role: null,
          error: "This employee account is inactive.",
          status: 403,
        }
      }
      return {
        supabase,
        employeeId: emp.id,
        role: role?.role ?? null,
        error: null,
        status: 200,
      }
    }
  }

  return {
    supabase,
    employeeId: null,
    role: role?.role ?? null,
    error: "No employee record is mapped to this account.",
    status: 403,
  }
}
