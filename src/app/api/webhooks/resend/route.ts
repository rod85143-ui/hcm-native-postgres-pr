import { NextResponse } from "next/server"
import { getServiceSupabaseClient } from "@/lib/supabase/server"

/**
 * POST /api/webhooks/resend
 *
 * Webhook endpoint for Resend delivery events:
 *   - email.delivered
 *   - email.bounced
 *   - email.delayed
 *   - email.complained
 *   - email.rejected
 *
 * Security:
 * - Validates the webhook signature using RESEND_WEBHOOK_SECRET
 * - Updates notification_delivery records with delivery status
 * - Idempotent via unique constraint on notification_log_id
 */

const RESEND_WEBHOOK_SECRET = process.env.RESEND_WEBHOOK_SECRET

/**
 * Verify Resend webhook signature using HMAC-SHA256.
 * Resend sends the signature as: t=timestamp,v1=signature
 */
async function verifyResendSignature(
  signatureHeader: string | null,
  payload: string
): Promise<boolean> {
  if (!RESEND_WEBHOOK_SECRET || !signatureHeader) return false

  try {
    const parts = signatureHeader.split(",")
    let timestamp: string | null = null
    let signature: string | null = null

    for (const part of parts) {
      const [key, value] = part.split("=")
      if (key === "t") timestamp = value
      if (key === "v1") signature = value
    }

    if (!timestamp || !signature) return false

    // Prevent replay attacks: timestamp must be within 5 minutes
    const now = Math.floor(Date.now() / 1000)
    const ts = parseInt(timestamp, 10)
    if (Math.abs(now - ts) > 300) return false

    const encoder = new TextEncoder()
    const keyData = encoder.encode(RESEND_WEBHOOK_SECRET)
    const messageData = encoder.encode(`${timestamp}.${payload}`)

    const key = await crypto.subtle.importKey(
      "raw",
      keyData,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    )

    const sigBytes = Uint8Array.from(
      signature.match(/.{2}/g)!.map((byte) => parseInt(byte, 16))
    )

    return await crypto.subtle.verify(
      { name: "HMAC", hash: "SHA-256" },
      key,
      sigBytes,
      messageData
    )
  } catch {
    return false
  }
}

export async function POST(request: Request): Promise<Response> {
  // Verify webhook signature
  const signatureHeader = request.headers.get("resend-signature")
  const payload = await request.text()

  const isValid = await verifyResendSignature(signatureHeader, payload)
  if (!isValid) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  let body: unknown
  try {
    body = JSON.parse(payload)
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 })
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400 })
  }

  const { type, data, created_at } = body as {
    type?: string
    data?: unknown
    created_at?: string
  }

  if (!type || !data) {
    return NextResponse.json({ error: "Missing required fields: type, data" }, { status: 400 })
  }

  const supabase = getServiceSupabaseClient()
  if (!supabase) {
    return NextResponse.json({ error: "Supabase service client unavailable." }, { status: 503 })
  }

  const resendMessageId = (data as any)?.id

  if (!resendMessageId) {
    return NextResponse.json({ error: "Missing message ID." }, { status: 400 })
  }

  // Find the delivery record by resend_message_id
  const { data: delivery, error: deliveryError } = await (supabase as any)
    .from("notification_delivery")
    .select("notification_log_id, template_type, recipient_email, status")
    .eq("resend_message_id", resendMessageId)
    .maybeSingle()

  if (deliveryError || !delivery) {
    return NextResponse.json({ error: "Message not found." }, { status: 404 })
  }

  // Map Resend event types to our status values
  const statusMap: Record<string, string> = {
    "email.delivered": "delivered",
    "email.bounced": "bounced",
    "email.delayed": "delayed",
    "email.complained": "complained",
    "email.rejected": "rejected",
    "email.sent": "sent",
  }

  const newStatus = statusMap[type] || type

  // Conditional update: only proceed if the current delivery status is
  // not terminal, OR the new status equals the current status (idempotent
  // re-delivery of the same event). This prevents concurrent duplicate
  // webhooks and out-of-order events from corrupting delivery state.
  const { data: updated, error: updateError } = await (supabase as any)
    .from("notification_delivery")
    .update({
      status: newStatus,
      ...(newStatus === "delivered"
        ? { delivered_at: created_at || new Date().toISOString() }
        : {}),
      ...(type === "email.bounced" || type === "email.rejected"
        ? { error_message: (data as any)?.reason || undefined }
        : {}),
    })
    .eq("resend_message_id", resendMessageId)
    .or(
      `status.eq.${newStatus},status.in.(sent,delayed)`
    )
    .select("id")
    .maybeSingle()

  if (updateError || !updated) {
    return NextResponse.json(
      {
        error: "Delivery status could not be updated (message not found or terminal state guard).",
      },
      { status: 400 }
    )
  }

  return NextResponse.json({ ok: true, message: "Delivery status updated." }, { status: 200 })
}
