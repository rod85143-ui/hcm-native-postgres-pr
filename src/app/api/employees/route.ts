import { NextResponse } from "next/server"
import { getHrAdminAccess } from "@/lib/hr-admin"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function optionalUuid(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return null
  return typeof value === "string" && UUID.test(value) ? value : undefined
}

export async function POST(request: Request) {
  const access = await getHrAdminAccess()
  if (!access.supabase) {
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

  const [department, location, manager] = await Promise.all([
    departmentId
      ? access.supabase.from("departments").select("id").eq("id", departmentId).eq("is_active", true).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    locationId
      ? access.supabase.from("locations").select("id").eq("id", locationId).eq("is_active", true).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    managerId
      ? access.supabase.from("employees").select("id")
          .eq("id", managerId).in("employment_status", ["active", "probation"]).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ])
  const referenceError = department.error ?? location.error ?? manager.error
  if (referenceError) {
    return NextResponse.json(
      { error: `Unable to validate employee assignments: ${referenceError.message}` },
      { status: 500 },
    )
  }
  if ((departmentId && !department.data) || (locationId && !location.data) || (managerId && !manager.data)) {
    return NextResponse.json(
      { error: "Choose an active department, location, and manager." },
      { status: 422 },
    )
  }

  const { data, error } = await access.supabase
    .from("employees")
    .insert({
      employee_code: employeeCode,
      first_name: firstName,
      last_name: lastName,
      work_email: workEmail,
      title,
      hire_date: hireDate,
      department_id: departmentId,
      location_id: locationId,
      manager_id: managerId,
      employment_status: "active",
    })
    .select("id, employee_code")
    .single()

  if (error) {
    const status =
      error.code === "23505" ? 409 :
      error.code === "42501" ? 403 :
      error.code === "23503" ? 422 : 500
    return NextResponse.json(
      {
        error:
          error.code === "23505"
            ? "Employee code or work email already exists."
            : `Employee could not be added: ${error.message}`,
      },
      { status },
    )
  }

  return NextResponse.json(
    {
      ok: true,
      employee: data,
      message: "Employee added. They can be mapped to an Entra account after their first sign-in.",
    },
    { status: 201 },
  )
}
