import { NextResponse } from "next/server"
import { getHrAdminAccess } from "@/lib/hr-admin"
import { getServiceClient, queryOne, query, execute } from "@/lib/db"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * POST /api/employees/update-hierarchy — HR admins update an employee's
 * position in the hierarchy (Task 10): reporting manager and/or job title.
 * Body: { employee_id: uuid, manager_id?: uuid | null, title?: string }
 * At least one of `manager_id` / `title` must be present. Reparenting is
 * cycle-checked (the new manager may not be the employee or a descendant).
 * The employees audit trigger records the before/after diff.
 */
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

  const employeeId = typeof body.employee_id === "string" ? body.employee_id : ""
  const hasManager = "manager_id" in body
  const hasTitle = "title" in body
  const managerId =
    body.manager_id === null || body.manager_id === ""
      ? null
      : typeof body.manager_id === "string" && UUID.test(body.manager_id)
        ? body.manager_id
        : undefined
  const title = typeof body.title === "string" ? body.title.trim() : undefined

  if (!UUID.test(employeeId)) {
    return NextResponse.json({ error: "Provide a valid `employee_id`." }, { status: 400 })
  }
  if (!hasManager && !hasTitle) {
    return NextResponse.json(
      { error: "Provide `manager_id` and/or `title` to update." },
      { status: 400 },
    )
  }
  if (hasManager && managerId === undefined) {
    return NextResponse.json({ error: "Manager selection is invalid." }, { status: 400 })
  }
  if (hasTitle && (!title || title.length > 120)) {
    return NextResponse.json({ error: "Enter a job title (up to 120 characters)." }, { status: 400 })
  }

  const client = await getServiceClient()
  try {
    const employee = await queryOne<{
      id: string
      manager_id: string | null
      title: string
      employment_status: string
    }>(
      `SELECT id, manager_id, title, employment_status
       FROM public.employees
       WHERE id = $1`,
      [employeeId],
    )
    if (!employee) {
      return NextResponse.json({ error: "Employee not found." }, { status: 404 })
    }
    if (employee.employment_status === "terminated") {
      return NextResponse.json(
        { error: "A terminated employee's hierarchy position cannot be changed." },
        { status: 422 },
      )
    }

    if (hasManager && managerId) {
      if (managerId === employeeId) {
        return NextResponse.json(
          { error: "An employee cannot report to themselves." },
          { status: 422 },
        )
      }
      const [managerRow, orgRows] = await Promise.all([
        queryOne<{ id: string }>(
          `SELECT id FROM public.employees
           WHERE id = $1 AND employment_status IN ('active', 'probation')`,
          [managerId],
        ),
        query<{ id: string; manager_id: string | null }>(
          `SELECT id, manager_id FROM public.employees`,
        ),
      ])
      if (!managerRow) {
        return NextResponse.json(
          { error: "Choose an active manager." },
          { status: 422 },
        )
      }
      // Cycle check: the new manager must not sit in the employee's subtree.
      const children = new Map<string, string[]>()
      for (const row of orgRows ?? []) {
        if (row.manager_id) {
          const list = children.get(row.manager_id) ?? []
          list.push(row.id)
          children.set(row.manager_id, list)
        }
      }
      const subtree = new Set<string>([employeeId])
      const stack = [employeeId]
      while (stack.length > 0) {
        const current = stack.pop() as string
        for (const child of children.get(current) ?? []) {
          if (!subtree.has(child)) {
            subtree.add(child)
            stack.push(child)
          }
        }
      }
      if (subtree.has(managerId)) {
        return NextResponse.json(
          { error: "That would create a circular reporting chain." },
          { status: 422 },
        )
      }
    }

    const patch: { manager_id?: string | null; title?: string } = {}
    if (hasManager) patch.manager_id = managerId ?? null
    if (hasTitle && title) patch.title = title

    const updated = await queryOne<{ id: string; title: string; manager_id: string | null }>(
      `UPDATE public.employees
       SET manager_id = COALESCE($1, manager_id),
           title = COALESCE($2, title)
       WHERE id = $3
       RETURNING id, title, manager_id`,
      [patch.manager_id !== undefined ? patch.manager_id : null,
       patch.title !== undefined ? patch.title : null,
       employeeId],
    )

    if (!updated) {
      return NextResponse.json(
        { error: "Hierarchy update failed." },
        { status: 500 },
      )
    }

    return NextResponse.json({
      ok: true,
      employee: updated,
      message: "Hierarchy updated. The change is recorded in the audit log.",
    })
  } finally {
    client.release()
  }
}
