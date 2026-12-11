import { createServerSupabaseClient } from "@/lib/supabase/server"

export async function getHrAdminAccess() {
  const supabase = await createServerSupabaseClient()
  if (!supabase) {
    return { supabase: null, user: null, error: "Supabase is not configured.", status: 500 as const }
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()
  if (authError || !user) {
    return { supabase: null, user: null, error: "Sign in with an HR admin account.", status: 401 as const }
  }

  const { data: role, error: roleError } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id)
    .maybeSingle()

  if (roleError) {
    return {
      supabase: null,
      user: null,
      error: `Unable to verify HR permissions: ${roleError.message}`,
      status: 500 as const,
    }
  }

  if (role?.role !== "hr_admin" && role?.role !== "super_admin") {
    return { supabase: null, user: null, error: "HR administrator access required.", status: 403 as const }
  }

  return { supabase, user, error: null, status: null }
}
