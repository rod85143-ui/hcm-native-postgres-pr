import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"
import { getServiceClient, queryOne } from "@/lib/db"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * POST /api/leave-requests/cancel
 * Body: { id: uuid }
 *
 * Cancels a pending leave request owned by the authenticated employee.
 * The cancel_leave_request stored procedure enforces requester ownership
 * and request status restrictions inside the database.
 */
export async function POST(request: Request) {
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

  const { id } = body as { id?: unknown }
  if (typeof id !== "string" || !UUID.test(id)) {
    return NextResponse.json(
      { error: "Provide `id` (uuid)." },
      { status: 400 },
    )
  }

  const client = await getServiceClient()
  try {
    const result = await queryOne<{ result: { success: boolean; error_code?: string; error_message?: string } }>(
      `SELECT public.cancel_leave_request($1::uuid) AS result`,
      [id],
    )
    const rpcResult = result?.result
    if (!rpcResult || rpcResult.success === false) {
      const errorCode = rpcResult?.error_code
      const errorMessage = rpcResult?.error_message || "Unknown error"
      if (errorCode === "42501") {
        return NextResponse.json(
          { error: "Cancellation rejected by authorization." },
          { status: 403 },
        )
      }
      if (errorCode === "P0002") {
        return NextResponse.json(
          { error: "Request not found or not visible under RLS." },
          { status: 404 },
        )
      }
      if (errorCode === "55000") {
        return NextResponse.json(
          { error: errorMessage },
          { status: 409 },
        )
      }
      return NextResponse.json(
        { error: `Unable to cancel leave request: ${errorMessage}` },
        { status: 500 },
      )
    }
  } catch (err: any) {
    client.release()
    return NextResponse.json(
      { error: `Unable to cancel leave request: ${err?.message}` },
      { status: 500 },
    )
  } finally {
    client.release()
  }

  return NextResponse.json({
    ok: true,
    message: "Leave request cancelled. Reserved balance has been released.",
  })
}
