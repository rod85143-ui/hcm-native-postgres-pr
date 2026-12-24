import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"
import { createNotification } from "@/lib/notifications-inbox"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export async function POST(request: Request): Promise<Response> {
  const { supabase, employeeId, error, status } = await getSessionEmployee()
  if (!supabase) {
    return NextResponse.json({ error }, { status: status ?? 503 })
  }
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

  const { data: requestId, error: rpcError } = await supabase.rpc("submit_leave_request", {
    p_leave_type_id: leave_type_id,
    p_start_date: start_date,
    p_end_date: end_date,
    p_reason: reason?.trim() ?? null,
  })

  if (rpcError) {
    if (rpcError.code === "42501") {
      return NextResponse.json({ error: "Authentication required." }, { status: 403 })
    }
    if (rpcError.code === "22023") {
      return NextResponse.json({ error: rpcError.message }, { status: 400 })
    }
    if (rpcError.code === "23514") {
      return NextResponse.json({ error: rpcError.message }, { status: 409 })
    }
    if (rpcError.code === "55000") {
      return NextResponse.json({ error: rpcError.message }, { status: 409 })
    }
    return NextResponse.json(
      { error: `Unable to submit leave request: ${rpcError.message}` },
      { status: 500 },
    )
  }

  // --- In-app notification: alert the manager --------------------------------
  // Fire-and-forget: do not block the response if notification creation fails.
  void (async () => {
    try {
      const { data: leaveReq } = await supabase
        .from("leave_requests")
        .select(
          "*, leave_types(name, code), employees!employee_id(first_name, last_name, work_email, manager_id)"
        )
        .eq("id", requestId)
        .maybeSingle()

      if (!leaveReq) return

      const managerId = (leaveReq as any).employees?.manager_id

      if (managerId) {
        await createNotification({
          employeeId: managerId,
          title: "New Leave Request Requires Approval",
          message: `${(leaveReq as any).employees?.first_name ?? "Employee"} ${(leaveReq as any).employees?.last_name ?? ""} has submitted a ${(leaveReq as any).leave_types?.name ?? "leave"} request from ${leaveReq.start_date} to ${leaveReq.end_date} (${leaveReq.days_requested} day${leaveReq.days_requested !== 1 ? "s" : ""}).`,
          category: "leave_approval",
          eventType: "leave_request_submitted",
          sourceRecordId: requestId,
          sourceTable: "leave_requests",
          destinationRoute: "/manager-dashboard",
          dedupKey: `leave_request_submitted:${requestId}:${managerId}`,
        })
      }

      // HR escalation if duration exceeds policy threshold
      const { data: policy } = await supabase
        .from("leave_policies")
        .select("escalation_threshold_days")
        .eq("leave_type_id", leaveReq.leave_type_id)
        .or(`department_id.eq.${(leaveReq as any).employees?.department_id ?? "null"},department_id.is.null`)
        .order("department_id", { ascending: false })
        .limit(1)
        .maybeSingle()

      const threshold = (policy as any)?.escalation_threshold_days
      if (threshold !== null && threshold !== undefined && Number(leaveReq.days_requested) > threshold) {
        const { data: hrAdmins } = await supabase
          .from("user_roles")
          .select("employee_id, employees(first_name, last_name, work_email)")
          .in("role", ["hr_admin", "super_admin"])

        for (const ur of (hrAdmins ?? [])) {
          const hrEmployeeId = ur.employee_id
          if (!hrEmployeeId || typeof hrEmployeeId !== "string") continue
          if (ur.employees?.work_email) {
            await createNotification({
              employeeId: hrEmployeeId,
              title: "HR Escalation: Leave Request Exceeds Threshold",
              message: `${(leaveReq as any).employees?.first_name ?? "Employee"} ${(leaveReq as any).employees?.last_name ?? ""} has submitted a ${Number(leaveReq.days_requested)}-day ${(leaveReq as any).leave_types?.name ?? "leave"} request that exceeds the escalation threshold of ${threshold} day${threshold !== 1 ? "s" : ""}.`,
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