import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"
import { createNotification } from "@/lib/notifications-inbox"
import { getServiceClient, queryOne, query } from "@/lib/db"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export async function POST(request: Request): Promise<Response> {
  const { employeeId, error, status } = await getSessionEmployee()
  if (error) {
    return NextResponse.json({ error }, { status: status ?? 503 })
  }
  if (!employeeId) {
    return NextResponse.json({ error: "Employee mapping required." }, { status: 403 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 })
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400 })
  }

  const { leave_type_id, start_date, end_date, reason } = body as {
    leave_type_id?: unknown
    start_date?: unknown
    end_date?: unknown
    reason?: unknown
  }

  if (typeof leave_type_id !== "string" || !UUID.test(leave_type_id)) {
    return NextResponse.json(
      { error: "Provide `leave_type_id` (uuid)." },
      { status: 400 },
    )
  }

  if (
    typeof start_date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(start_date) ||
    Number.isNaN(Date.parse(`${start_date}T00:00:00Z`)) ||
    new Date(`${start_date}T00:00:00Z`).toISOString().slice(0, 10) !== start_date
  ) {
    return NextResponse.json({ error: "Provide `start_date` (YYYY-MM-DD)." }, { status: 400 })
  }

  if (
    typeof end_date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(end_date) ||
    Number.isNaN(Date.parse(`${end_date}T00:00:00Z`)) ||
    new Date(`${end_date}T00:00:00Z`).toISOString().slice(0, 10) !== end_date
  ) {
    return NextResponse.json({ error: "Provide `end_date` (YYYY-MM-DD)." }, { status: 400 })
  }

  if (typeof reason !== "string" && reason !== null && reason !== "") {
    return NextResponse.json({ error: "`reason` must be a string if provided." }, { status: 400 })
  }
  if (typeof reason === "string" && reason.length > 2000) {
    return NextResponse.json({ error: "Reason must not exceed 2000 characters." }, { status: 400 })
  }

  const client = await getServiceClient()
  let requestId: string | null = null
  try {
    const inserted = await queryOne<{ id: string }>(
      `SELECT public.submit_leave_request($1::uuid, $2::date, $3::date, $4::text) AS id`,
      [leave_type_id, start_date, end_date, reason?.trim() ?? null],
    )

    requestId = inserted?.id ?? null
    if (!requestId) {
      return NextResponse.json(
        { error: "Unable to submit leave request: no ID returned." },
        { status: 500 },
      )
    }
  } catch (err: any) {
    client.release()
    if (err?.code === "42501") {
      return NextResponse.json({ error: "Authentication required." }, { status: 403 })
    }
    if (err?.code === "22023") {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    if (err?.code === "23514") {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    if (err?.code === "55000") {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    return NextResponse.json(
      { error: `Unable to submit leave request: ${err?.message}` },
      { status: 500 },
    )
  }

  // --- In-app notification: alert the manager --------------------------------
  // Fire-and-forget: do not block the response if notification creation fails.
  void (async () => {
    try {
      const leaveReq = await queryOne<{
        id: string
        employee_id: string
        leave_type_id: string
        start_date: string
        end_date: string
        days_requested: number
        leave_types?: { name: string; code: string } | null
        employees?: {
          first_name?: string | null
          last_name?: string | null
          work_email?: string | null
          manager_id?: string | null
          department_id?: string | null
        } | null
      }>(
        `SELECT lr.*, lt.name AS leave_types_name, lt.code AS leave_types_code,
                e.first_name AS employees_first_name,
                e.last_name AS employees_last_name,
                e.work_email AS employees_work_email,
                e.manager_id AS employees_manager_id,
                e.department_id AS employees_department_id
         FROM public.leave_requests lr
         LEFT JOIN public.leave_types lt ON lt.id = lr.leave_type_id
         LEFT JOIN public.employees e ON e.id = lr.employee_id
         WHERE lr.id = $1`,
        [requestId],
      )

      if (!leaveReq) return

      const managerId = leaveReq.employees?.manager_id

      if (managerId) {
        await createNotification({
          employeeId: managerId,
          title: "New Leave Request Requires Approval",
          message: `${leaveReq.employees?.first_name ?? "Employee"} ${leaveReq.employees?.last_name ?? ""} has submitted a ${leaveReq.leave_types?.name ?? "leave"} request from ${leaveReq.start_date} to ${leaveReq.end_date} (${leaveReq.days_requested} day${leaveReq.days_requested !== 1 ? "s" : ""}).`,
          category: "leave_approval",
          eventType: "leave_request_submitted",
          sourceRecordId: requestId,
          sourceTable: "leave_requests",
          destinationRoute: "/manager-dashboard",
          dedupKey: `leave_request_submitted:${requestId}:${managerId}`,
        })
      }

      // HR escalation if duration exceeds policy threshold
      const policy = await queryOne<{ escalation_threshold_days: number }>(
        `SELECT escalation_threshold_days
         FROM public.leave_policies
         WHERE leave_type_id = $1
           AND (department_id = $2 OR department_id IS NULL)
         ORDER BY department_id DESC NULLS LAST
         LIMIT 1`,
        [leaveReq.leave_type_id, leaveReq.employees?.department_id ?? null],
      )

      const threshold = policy?.escalation_threshold_days
      if (threshold !== null && threshold !== undefined && Number(leaveReq.days_requested) > threshold) {
        const hrAdmins = await query<{
          employee_id: string
          employees?: { first_name?: string | null; last_name?: string | null; work_email?: string | null } | null
        }>(
          `SELECT ur.employee_id, e.first_name, e.last_name, e.work_email
           FROM public.user_roles ur
           LEFT JOIN public.employees e ON e.id = ur.employee_id
           WHERE ur.role IN ('hr_admin', 'super_admin')
             AND e.work_email IS NOT NULL`,
        )

        for (const ur of hrAdmins ?? []) {
          if (!ur.employee_id || typeof ur.employee_id !== "string") continue
          if (ur.employees?.work_email) {
            await createNotification({
              employeeId: ur.employee_id,
              title: "HR Escalation: Leave Request Exceeds Threshold",
              message: `${leaveReq.employees?.first_name ?? "Employee"} ${leaveReq.employees?.last_name ?? ""} has submitted a ${Number(leaveReq.days_requested)}-day ${leaveReq.leave_types?.name ?? "leave"} request that exceeds the escalation threshold of ${threshold} day${threshold !== 1 ? "s" : ""}.`,
              category: "hr_escalation",
              eventType: "hr_escalation",
              sourceRecordId: requestId,
              sourceTable: "leave_requests",
              destinationRoute: "/manager-dashboard",
              dedupKey: `hr_escalation:${requestId}:${ur.employee_id}`,
            })
          }
        }
      }
    } catch {
      // Notification creation failure must not fail the leave request submit.
    }
  })()

  return NextResponse.json({
    ok: true,
    request_id: requestId,
    message: "Leave request submitted for approval.",
  }, { status: 201 })
}
