import { NextResponse } from "next/server"
import { getHrAdminAccess } from "@/lib/hr-admin"
import { getServiceClient, queryOne, execute } from "@/lib/db"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function optionalUuid(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return null
  return typeof value === "string" && UUID.test(value) ? value : undefined
}

export async function POST(request: Request) {
  const access = await getHrAdminAccess()
  if (access.error) {
    return NextResponse.json({ error: access.error }, { status: access.status ?? 503 })
  }

  let body: Record<string, unknown>
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 })
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400 })
  }

  const employeeCode =
    typeof body.employee_code === "string" ? body.employee_code.trim().toUpperCase() : ""
  const firstName = typeof body.first_name === "string" ? body.first_name.trim() : ""
  const lastName = typeof body.last_name === "string" ? body.last_name.trim() : ""
  const workEmail =
    typeof body.work_email === "string" ? body.work_email.trim().toLowerCase() : ""
  const title = typeof body.title === "string" ? body.title.trim() : ""
  const hireDate = typeof body.hire_date === "string" ? body.hire_date : ""
  const departmentId = optionalUuid(body.department_id)
  const locationId = optionalUuid(body.location_id)
  const managerId = optionalUuid(body.manager_id)

  if (!/^[A-Z0-9][A-Z0-9-]{1,39}$/.test(employeeCode)) {
    return NextResponse.json(
      { error: "Employee code must contain 2–40 letters, numbers, or hyphens." },
      { status: 400 },
    )
  }
  if (!firstName || firstName.length > 100 || !lastName || lastName.length > 100) {
    return NextResponse.json({ error: "Enter first and last names (up to 100 characters)." }, { status: 400 })
  }
  if (!EMAIL.test(workEmail) || workEmail.length > 254) {
    return NextResponse.json({ error: "Enter a valid work email address." }, { status: 400 })
  }
  if (!title || title.length > 120) {
    return NextResponse.json({ error: "Enter a job title (up to 120 characters)." }, { status: 400 })
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(hireDate) ||
      Number.isNaN(Date.parse(`${hireDate}T00:00:00.000Z`)) ||
      new Date(`${hireDate}T00:00:00.000Z`).toISOString().slice(0, 10) !== hireDate) {
    return NextResponse.json({ error: "Hire date must be a valid YYYY-MM-DD date." }, { status: 400 })
  }
  if (departmentId === undefined || locationId === undefined || managerId === undefined) {
    return NextResponse.json({ error: "Department, location, or manager selection is invalid." }, { status: 400 })
  }

  const client = await getServiceClient()
  try {
    const [department, location, manager] = await Promise.all([
      departmentId
        ? queryOne<{ id: string }>(
            `SELECT id FROM public.departments WHERE id = $1 AND is_active = true`,
            [departmentId],
          )
        : Promise.resolve(null),
      locationId
        ? queryOne<{ id: string }>(
            `SELECT id FROM public.locations WHERE id = $1 AND is_active = true`,
            [locationId],
          )
        : Promise.resolve(null),
      managerId
        ? queryOne<{ id: string }>(
            `SELECT id FROM public.employees WHERE id = $1 AND employment_status IN ('active', 'probation')`,
            [managerId],
          )
        : Promise.resolve(null),
    ])
    if ((departmentId && !department) || (locationId && !location) || (managerId && !manager)) {
      return NextResponse.json(
        { error: "Choose an active department, location, and manager." },
        { status: 422 },
      )
    }

    const inserted = await queryOne<{ id: string; employee_code: string }>(
      `INSERT INTO public.employees
        (employee_code, first_name, last_name, work_email, title,
         hire_date, department_id, location_id, manager_id, employment_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'active')
       RETURNING id, employee_code`,
      [employeeCode, firstName, lastName, workEmail, title,
       hireDate, departmentId, locationId, managerId],
    )

    return NextResponse.json(
      {
        ok: true,
        employee: inserted,
        message: "Employee added. They can be mapped to an Entra account after their first sign-in.",
      },
      { status: 201 },
    )
  } catch (err: any) {
    client.release()
    const status =
      err?.code === "23505" ? 409 :
      err?.code === "42501" ? 403 :
      err?.code === "23503" ? 422 : 500
    return NextResponse.json(
      {
        error:
          err?.code === "23505"
            ? "Employee code or work email already exists."
            : `Employee could not be added: ${err?.message}`,
      },
      { status },
    )
  } finally {
    client.release()
  }
}
