/**
 * POST /api/attendance/punches
 * Body: { employee_code?: string, employee_id?: string, punch_timestamp: string, direction: "in" | "out", source?: string, terminal_id?: string, device_serial?: string }
 *
 * Web clock-in/out endpoint. Authenticated employees can punch for themselves;
 * HR admins can punch for any employee.
 *
 * The punch is inserted into attendance_raw_punches. Idempotent: re-submitting
 * the same punch (same employee_id + punch_timestamp + direction + source)
 * produces 0 new rows via the natural-key unique constraint.
 *
 * All inserts are audited via the log_row_changes() trigger.
 */

import { NextResponse } from "next/server"
import { getSessionEmployee } from "@/lib/session-employee"
import { getServiceClient, queryOne } from "@/lib/db"

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const DIRECTION_RE = /^(in|out)$/i
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/

export const runtime = "nodejs"

export async function POST(request: Request): Promise<Response> {
  const { employeeId, role, error, status } = await getSessionEmployee()
  if (error) {
    return NextResponse.json({ error }, { status: status ?? 500 })
  }
  if (!employeeId) {
    return NextResponse.json(
      { error: "Employee mapping required." },
      { status: 403 },
    )
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 })
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { error: "Request body must be a JSON object." },
      { status: 400 },
    )
  }

  const {
    employee_code,
    employee_id: bodyEmployeeId,
    punch_timestamp,
    direction,
    source = "web",
  } = body as {
    employee_code?: unknown
    employee_id?: unknown
    punch_timestamp?: unknown
    direction?: unknown
    source?: unknown
  }

  // Resolve target employee: self-punch unless HR admin
  let targetEmployeeId: string
  if (bodyEmployeeId !== undefined && bodyEmployeeId !== null) {
    // Explicit employee_id provided — only HR admin can punch for others
    if (typeof bodyEmployeeId !== "string" || !UUID.test(bodyEmployeeId)) {
      return NextResponse.json(
        { error: "employee_id must be a valid UUID." },
        { status: 400 },
      )
    }
    if (role !== "hr_admin" && role !== "super_admin") {
      return NextResponse.json(
        { error: "Only HR admin can punch for another employee." },
        { status: 403 },
      )
    }
    targetEmployeeId = bodyEmployeeId
  } else {
    // Self-punch
    targetEmployeeId = employeeId
  }

  // Validate punch_timestamp
  if (typeof punch_timestamp !== "string" || !ISO_TS_RE.test(punch_timestamp)) {
    return NextResponse.json(
      { error: "punch_timestamp must be an ISO-8601 timestamp." },
      { status: 400 },
    )
  }

  // Validate direction
  if (typeof direction !== "string" || !DIRECTION_RE.test(direction)) {
    return NextResponse.json(
      { error: 'direction must be "in" or "out".' },
      { status: 400 },
    )
  }
  const normalizedDirection = direction.toLowerCase() === "in" ? "in" : "out"

  // Resolve employee_code to employee_id if provided (HR admin only)
  let resolvedEmployeeId = targetEmployeeId
  if (employee_code !== undefined && employee_code !== null) {
    if (role !== "hr_admin" && role !== "super_admin") {
      return NextResponse.json(
        { error: "Only HR admin can specify employee_code." },
        { status: 403 },
      )
    }
    if (typeof employee_code !== "string" || !employee_code.trim()) {
      return NextResponse.json(
        { error: "employee_code must be a non-empty string." },
        { status: 400 },
      )
    }
    const emp = await queryOne<{ id: string }>(
      `SELECT id FROM public.employees WHERE employee_code = $1`,
      [employee_code.trim()],
    )
    if (!emp) {
      return NextResponse.json(
        { error: `No employee found for employee_code: ${employee_code}` },
        { status: 404 },
      )
    }
    resolvedEmployeeId = emp.id
  }

  // Normalize source
  const normalizedSource = typeof source === "string" && source.trim()
    ? source.trim()
    : "web"

  // Insert raw punch (idempotent via natural-key constraint)
  const client = await getServiceClient()
  try {
    const inserted = await queryOne<{
      id: string
      employee_id: string
      punch_timestamp: string
      direction: string
      source: string
      created_at: string
    }>(
      `INSERT INTO public.attendance_raw_punches
        (employee_id, punch_timestamp, direction, source)
       VALUES ($1, $2, $3, $4)
       RETURNING id, employee_id, punch_timestamp, direction, source, created_at`,
      [resolvedEmployeeId, punch_timestamp, normalizedDirection, normalizedSource],
    )
    client.release()

    return NextResponse.json({
      ok: true,
      message: "Punch recorded.",
      punch: inserted,
    }, { status: 201 })
  } catch (err: any) {
    client.release()

    // Duplicate (natural-key conflict) is not an error — punch already exists
    if (err?.code === "23505") {
      return NextResponse.json(
        {
          ok: true,
          message: "Punch already recorded (duplicate suppressed).",
          duplicate: true,
        },
        { status: 200 },
      )
    }
    return NextResponse.json(
      { error: `Unable to record punch: ${err?.message}` },
      { status: 500 },
    )
  }
}
