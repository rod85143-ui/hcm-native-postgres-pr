/**
 * POST /api/cron/notifications/retry
 *
 * Vercel Cron endpoint that invokes the existing
 * processPendingNotifications() retry processor.
 *
 * Configured in vercel.json to run every 5 minutes.
 *
 * Security:
 * - Requires CRON_SECRET header (Bearer token) for authorization
 * - CRON_SECRET is server-only; never exposed via NEXT_PUBLIC_ variables
 * - Concurrency protection is provided by atomic row-level claiming
 *   (claimed_at) inside processPendingNotifications(); overlapping cron
 *   invocations cannot send the same notification twice because only one
 *   worker can claim a given notification_log row at a time.
 * - Invokes the existing processPendingNotifications() function only;
 *   no notification processing logic is duplicated here.
 *
 * Example:
 *   curl -X POST https://your-app.vercel.app/api/cron/notifications/retry \
 *     -H "Authorization: Bearer your-cron-secret"
 */

import { NextResponse } from "next/server"
import { getServiceSupabaseClient } from "@/lib/supabase/server"
import { processPendingNotifications } from "@/lib/notifications"

export const runtime = "nodejs"

export async function POST(request: Request): Promise<Response> {
  // ---------------------------------------------------------------------------
  // 1. Authorization
  // ---------------------------------------------------------------------------
  const auth = request.headers.get("authorization")
  const expected = `Bearer ${process.env.CRON_SECRET}`
  if (!auth || auth !== expected || !process.env.CRON_SECRET) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const supabase = getServiceSupabaseClient()
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase service client unavailable." },
      { status: 503 },
    )
  }

  // ---------------------------------------------------------------------------
  // 2. Invoke the existing retry processor
  // ---------------------------------------------------------------------------
  // Concurrency safety: processPendingNotifications() atomically claims each
  // notification_log row using UPDATE ... WHERE claimed_at IS NULL, so
  // overlapping cron invocations cannot process the same row twice.
  const result = await processPendingNotifications()

  return NextResponse.json(
    {
      ok: true,
      processed: result.processed,
      sent: result.sent,
      failed: result.failed,
      deadLetter: result.deadLetter,
    },
    { status: 200 },
  )
}
