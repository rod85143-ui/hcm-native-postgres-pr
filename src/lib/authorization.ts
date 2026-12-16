import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database } from "@/types/database.types"

/**
 * Decision eligibility (Task 8), mirrored in SQL by `can_decide_for`
 * (migration 21) so RLS remains the enforcement boundary:
 * - never decide your own request (no self-acceptance/rejection, HR included);
 * - reporting-chain ancestors may decide;
 * - HR admin / super admin may decide non-HR requesters only — an HR admin's
 *   own request is decided by their reporting head (e.g. the CEO).
 */
export async function canDecideForEmployee(
  supabase: SupabaseClient<Database>,
  actorEmployeeId: string,
  actorRole: string | null,
  targetEmployeeId: string,
): Promise<{ allowed: boolean; error?: string }> {
  if (actorEmployeeId === targetEmployeeId) {
    return { allowed: false }
  }

  const rpc = supabase.rpc as unknown as (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: boolean | null; error: { message: string } | null }>
  const { data: inChain, error } = await rpc("is_in_reporting_chain", {
    viewer: actorEmployeeId,
    target: targetEmployeeId,
  })
  if (error) {
    return { allowed: false, error: `Unable to verify reporting-line access: ${error.message}` }
  }
  if (inChain) {
    return { allowed: true }
  }
  if (actorRole !== "hr_admin" && actorRole !== "super_admin") {
    return { allowed: false }
  }

  const { data: requesterRole, error: roleError } = await supabase
    .from("user_roles")
    .select("role")
    .eq("employee_id", targetEmployeeId)
    .maybeSingle()
  if (roleError) {
    return { allowed: false, error: `Unable to verify the requester's role: ${roleError.message}` }
  }
  if (requesterRole?.role === "hr_admin" || requesterRole?.role === "super_admin") {
    return { allowed: false }
  }
  return { allowed: true }
}
