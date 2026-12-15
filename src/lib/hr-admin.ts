import { createServerSupabaseClient } from "@/lib/supabase/server"

export async function getHrAdminAccess() {
  const supabase = await createServerSupabaseClient()
  if (!supabase) {
    return { supabase: null, user: null, error: "Supabase is not configured.", status: 503 as const }
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()
  if (authError) {
    return {
      supabase: null,
      user: null,
      error: `Unable to verify the Supabase session: ${authError.message}`,
      status: 503 as const,
    }
  }
  if (!user) {
    return { supabase: null, user: null, error: "Sign in with an HR admin account.", status: 401 as const }
  }

  const { data: role, error: roleError } = await supabase
    .from("user_roles")
    .select("employee_id, role")
    .eq("user_id", user.id)
    .maybeSingle()

  if (roleError) {
    return {
      supabase: null,
      user: null,
      error: `Unable to verify HR permissions: ${roleError.message}`,
      status: 503 as const,
    }
  }

  const isHrAdmin = role?.role === "hr_admin" || role?.role === "super_admin"
  if (!role?.employee_id && !isHrAdmin) {
    return {
      supabase: null,
      user: null,
      error: "This account is not mapped to an HCM employee.",
      status: 403 as const,
    }
  }

  if (role.employee_id) {
    const { data: employee, error: employeeError } = await supabase
      .from("employees")
      .select("employment_status")
      .eq("id", role.employee_id)
      .maybeSingle()
    if (employeeError) {
      return {
        supabase: null,
        user: null,
        error: `Unable to verify employee status: ${employeeError.message}`,
        status: 503 as const,
      }
    }
    if (!employee || employee.employment_status === "terminated") {
      return {
        supabase: null,
        user: null,
        error: "This employee account is inactive.",
        status: 403 as const,
      }
    }
  }

  if (!isHrAdmin) {
    return { supabase: null, user: null, error: "HR administrator access required.", status: 403 as const }
  }

  return { supabase, user, error: null, status: null }
}
