import "server-only"
import { queryOne } from "@/lib/db"

/**
 * Decision eligibility (Task 8), mirrored in SQL by `can_decide_for`
 * so RLS remains the enforcement boundary:
 * - never decide your own request (no self-acceptance/rejection, HR included);
 * - reporting-chain ancestors may decide;
 * - HR admin / super admin may decide non-HR requesters only — an HR admin's
 *   own request is decided by their reporting head (e.g. the CEO).
 */
export async function canDecideForEmployee(
  actorEmployeeId: string,
  actorRole: string | null,
  targetEmployeeId: string,
): Promise<{ allowed: boolean; error?: string }> {
  if (actorEmployeeId === targetEmployeeId) {
    return { allowed: false }
  }

  // Call is_in_reporting_chain via native PostgreSQL.
  // Uses app.current_employee_id() set in session context.
  const result = await queryOne<{ can_decide: boolean }>(
    `SELECT public.can_decide_for($1::uuid) AS can_decide`,
    [targetEmployeeId]
  )

  if (result?.can_decide === true) {
    return { allowed: true }
  }

  if (actorRole !== "hr_admin" && actorRole !== "super_admin") {
    return { allowed: false }
  }

  // HR admin / super_admin may decide non-HR requesters only
  const requesterRole = await queryOne<{ role: string }>(
    `SELECT role FROM public.user_roles WHERE employee_id = $1`,
    [targetEmployeeId]
  )
  if (
    requesterRole?.role === "hr_admin" ||
    requesterRole?.role === "super_admin"
  ) {
    return { allowed: false }
  }
  return { allowed: true }
}