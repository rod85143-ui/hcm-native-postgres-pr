import "server-only"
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

  // Call is_in_reporting_chain via the Supabase REST API directly (fetch).
  // The supabase-js client's .rpc() method can fail in some server
  // environments ("Cannot read properties of undefined (reading 'rest')");
  // fetch bypasses the client transport layer entirely.
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (supabaseUrl && serviceKey) {
    try {
      const response = await fetch(`${supabaseUrl}/rest/v1/rpc/is_in_reporting_chain`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
        },
        body: JSON.stringify({ viewer: actorEmployeeId, target: targetEmployeeId }),
      })
      const json = await response.json()
      if (!response.ok || json?.error) {
        return {
          allowed: false,
          error: `Unable to verify reporting-line access: ${json?.error?.message ?? response.statusText}`,
        }
      }
      if (json === true || json?.data === true) {
        return { allowed: true }
      }
    } catch (err) {
      return {
        allowed: false,
        error: `Unable to verify reporting-line access: ${err instanceof Error ? err.message : String(err)}`,
      }
    }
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
