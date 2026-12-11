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
    }
  }

  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { supabase, employeeId: null, role: null }

  // Preferred: user_roles mapping (user_id → employee_id + role)
  const { data: role } = await supabase
    .from("user_roles")
    .select("employee_id, role")
    .eq("user_id", user.id)
    .maybeSingle()

  if (role?.employee_id) {
    return { supabase, employeeId: role.employee_id, role: role.role }
  }

  // Fallback: work email match against employees
  if (user.email) {
    const { data: emp } = await supabase
      .from("employees")
      .select("id")
      .eq("work_email", user.email)
      .maybeSingle()
    if (emp) return { supabase, employeeId: emp.id, role: role?.role ?? null }
  }

  return { supabase, employeeId: null, role: role?.role ?? null }
}
