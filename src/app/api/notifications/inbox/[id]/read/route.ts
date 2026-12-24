import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"
import { markNotificationAsRead } from "@/lib/notifications-inbox"

/**
 * POST /api/notifications/inbox/[id]/read
 *
 * Marks a single notification as read. Only the notification's owner
 * (employee_id = jwt_employee_id()) may update it, enforced by RLS.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params
  const { supabase, employeeId, error, status } = await getSessionEmployee()
  if (!supabase) {
    return NextResponse.json(
      { error: error ?? "Supabase unavailable." },
      { status: status ?? 503 },
    )
  }
  if (error) {
    return NextResponse.json({ error }, { status: status ?? 503 })
  }
  if (!employeeId) {
    return NextResponse.json(
      { error: "Employee mapping required." },
      { status: 403 },
    )
  }

  const ok = await markNotificationAsRead(id)

  if (!ok) {
    return NextResponse.json(
      { error: "Notification not found or not owned by you." },
      { status: 404 },
    )
  }

  return NextResponse.json({ ok: true, message: "Marked as read." })
}
