import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database } from "@/types/database.types"

export async function canDecideForEmployee(
  supabase: SupabaseClient<Database>,
  actorEmployeeId: string,
  actorRole: string | null,
  targetEmployeeId: string,
): Promise<{ allowed: boolean; error?: string }> {
  if (actorRole === "hr_admin" || actorRole === "super_admin") {
    return { allowed: true }
  }
  if (actorRole !== "manager" || actorEmployeeId === targetEmployeeId) {
    return { allowed: false }
  }

  const { data, error } = await supabase.rpc("is_reporting_line", {
    target_employee: targetEmployeeId,
  })
  if (error) {
    return { allowed: false, error: `Unable to verify reporting-line access: ${error.message}` }
  }
  return { allowed: data }
}
