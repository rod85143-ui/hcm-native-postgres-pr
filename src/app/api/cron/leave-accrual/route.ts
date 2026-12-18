import { NextResponse } from "next/server"
import { execSync } from "child_process"

/**
 * Vercel Cron endpoint for monthly leave accrual.
 *
 * Configured in vercel.json to run on the 1st of every month at 00:00 UTC.
 * Secured via CRON_SECRET header verification.
 *
 * Example:
 *   curl -X POST https://your-app.vercel.app/api/cron/leave-accrual \
 *     -H "Authorization: Bearer your-cron-secret"
 */
export const runtime = "nodejs"

export async function POST(request: Request): Promise<Response> {
  // Authorization check
  const auth = request.headers.get("authorization")
  const expected = `Bearer ${process.env.CRON_SECRET}`
  if (!auth || auth !== expected) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  // Compute the target month (current month for accrual)
  const now = new Date()
  const yearMonth = now.toISOString().slice(0, 7) // "YYYY-MM"

  try {
    const result = execSync(
      `python -m etl.accrue.accrue_leave --year-month ${yearMonth}`,
      {
        env: {
          ...process.env,
          HCM_DATABASE_URL: process.env.HCM_DATABASE_URL!,
        },
        encoding: "utf-8",
        maxBuffer: 10 * 1024 * 1024, // 10MB buffer for verbose output
        cwd: process.cwd(),
      },
    )

    return NextResponse.json({
      ok: true,
      yearMonth,
      output: result,
    }, { status: 200 })
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err)
    return NextResponse.json(
      { ok: false, yearMonth, error: message },
      { status: 500 },
    )
  }
}
