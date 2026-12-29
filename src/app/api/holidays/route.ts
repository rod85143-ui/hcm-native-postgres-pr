import { NextResponse } from "next/server"
import { getHrAdminAccess } from "@/lib/hr-admin"
import { getServiceClient, queryOne, execute } from "@/lib/db"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * POST /api/holidays — HR admins add a company holiday (Task 9).
 * Body: { name: string, holiday_date: "YYYY-MM-DD", is_optional?: boolean }
 * Writes run under the HR session so RLS (`holidays_write_hr_admin`) applies.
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

  const name = typeof body.name === "string" ? body.name.trim() : ""
  const holidayDate = typeof body.holiday_date === "string" ? body.holiday_date : ""
  const isOptional = body.is_optional === true

  if (!name || name.length > 120) {
    return NextResponse.json({ error: "Enter a holiday name (up to 120 characters)." }, { status: 400 })
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(holidayDate) ||
      Number.isNaN(Date.parse(`${holidayDate}T00:00:00.000Z`)) ||
      new Date(`${holidayDate}T00:00:00.000Z`).toISOString().slice(0, 10) !== holidayDate) {
    return NextResponse.json({ error: "Holiday date must be a valid YYYY-MM-DD date." }, { status: 400 })
  }

  const client = await getServiceClient()
  try {
    const inserted = await queryOne<{ id: string; name: string; holiday_date: string; is_optional: boolean }>(
      `INSERT INTO public.holidays (name, holiday_date, is_optional)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [name, holidayDate, isOptional],
    )

    if (!inserted) {
      return NextResponse.json(
        { error: "Holiday could not be added." },
        { status: 500 },
      )
    }

    return NextResponse.json(
      { ok: true, holiday: inserted, message: "Holiday added." },
      { status: 201 },
    )
  } catch (err: any) {
    client.release()
    const status = err?.code === "23505" ? 409 : err?.code === "42501" ? 403 : 500
    return NextResponse.json(
      {
        error:
          err?.code === "23505"
            ? "A holiday already exists on that date."
            : `Holiday could not be added: ${err?.message}`,
      },
      { status },
    )
  } finally {
    client.release()
  }
}

/**
 * DELETE /api/holidays — HR admins remove a company holiday (Task 9).
 * Body: { id: uuid }
 */
export async function DELETE(request: Request) {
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
  const id = body?.id
  if (typeof id !== "string" || !UUID.test(id)) {
    return NextResponse.json({ error: "Provide a valid holiday `id`." }, { status: 400 })
  }

  const client = await getServiceClient()
  try {
    const deleted = await queryOne<{ id: string }>(
      `DELETE FROM public.holidays WHERE id = $1 RETURNING id`,
      [id],
    )

    if (!deleted) {
      return NextResponse.json({ error: "Holiday not found." }, { status: 404 })
    }

    return NextResponse.json({ ok: true, message: "Holiday removed." })
  } catch (err: any) {
    client.release()
    return NextResponse.json(
      { error: `Holiday could not be removed: ${err?.message}` },
      { status: err?.code === "42501" ? 403 : 500 },
    )
  } finally {
    client.release()
  }
}
