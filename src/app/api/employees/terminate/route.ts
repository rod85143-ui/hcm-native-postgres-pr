import { NextResponse } from "next/server"
import { getHrAdminAccess } from "@/lib/hr-admin"
import { getServiceClient, queryOne } from "@/lib/db"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export async function POST(request: Request) {
  const access = await getHrAdminAccess()
  if (access.error) {
    return NextResponse.json({ error: access.error }, { status: access.status ?? 503 })
  }

  let body: { employee_id?: unknown; termination_date?: unknown; replacement_manager_id?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 })
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400 })
  }

  const { employee_id, termination_date, replacement_manager_id } = body
  if (typeof employee_id !== "string" || !UUID.test(employee_id)) {
    return NextResponse.json({ error: "Select a valid employee." }, { status: 400 })
  }
  if (
    typeof termination_date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(termination_date) ||
    Number.isNaN(Date.parse(`${termination_date}T00:00:00.000Z`)) ||
    new Date(`${termination_date}T00:00:00.000Z`).toISOString().slice(0, 10) !== termination_date
  ) {
    return NextResponse.json({ error: "Termination date must be a valid YYYY-MM-DD date." }, { status: 400 })
  }
  if (
    replacement_manager_id !== undefined &&
    replacement_manager_id !== null &&
    replacement_manager_id !== "" &&
    (typeof replacement_manager_id !== "string" || !UUID.test(replacement_manager_id))
  ) {
    return NextResponse.json({ error: "Select a valid replacement manager." }, { status: 400 })
  }

  const client = await getServiceClient()
  try {
    const result = await queryOne<{ result: { success: boolean; error_code?: string; error_message?: string } }>(
      `SELECT public.hr_terminate_employee($1::uuid, $2::date, $3::uuid) AS result`,
      [employee_id, termination_date,
       typeof replacement_manager_id === "string" && replacement_manager_id
         ? replacement_manager_id
         : null],
    )
    if (!result || !result.result?.success) {
      const errorCode = result?.result?.error_code
      const errorMessage = result?.result?.error_message || "Unknown error"
      const status =
        errorCode === "42501" ? 403 :
        errorCode === "P0002" ? 404 :
        errorCode === "55000" ? 409 :
        errorCode === "23514" || errorCode === "22023" ? 422 : 500
      return NextResponse.json(
        { error: `Termination was not completed: ${errorMessage}` },
        { status },
      )
    }
  } finally {
    client.release()
  }

  return NextResponse.json({
    ok: true,
    message: "Employee termination recorded. The employee record was retained and the audit log updated.",
  })
}
