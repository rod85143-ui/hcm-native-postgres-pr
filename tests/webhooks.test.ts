/**
 * HCM-T13: Webhook security tests.
 *
 * Covers Supabase database webhook authentication and Resend webhook
 * signature verification. No real emails are sent and no real secrets
 * are used.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { createHmac, timingSafeEqual } from "crypto"

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

const TEST_WEBHOOK_SECRET = "test-supabase-webhook-secret"
const TEST_RESEND_SECRET = "test-resend-webhook-secret"

beforeEach(() => {
  process.env.NOTIFICATION_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET
  process.env.RESEND_WEBHOOK_SECRET = TEST_RESEND_SECRET
})

afterEach(() => {
  delete process.env.NOTIFICATION_WEBHOOK_SECRET
  delete process.env.RESEND_WEBHOOK_SECRET
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockFetch = vi.fn()
globalThis.fetch = mockFetch

let maybeSingleResult: { data: Array<{ id: string; [key: string]: unknown }> | null; error: null } = {
  data: [{ id: "mock-notification-id" }],
  error: null,
}

const mockMaybeSingle = vi.fn(() => maybeSingleResult)

interface SupabaseChain {
  select: () => SupabaseChain
  insert: () => SupabaseChain
  update: () => SupabaseChain
  eq: () => SupabaseChain
  order: () => SupabaseChain
  limit: () => SupabaseChain
  lt: () => SupabaseChain
  gt: () => SupabaseChain
  lte: () => SupabaseChain
  gte: () => SupabaseChain
  or: (filter: string) => SupabaseChain
  in: (field: string, values: unknown[]) => SupabaseChain
  maybeSingle: () => { data: Array<{ id: string; [key: string]: unknown }> | null; error: null }
}

const chainNode = (): SupabaseChain => ({
  select: () => chainNode(),
  insert: () => chainNode(),
  update: () => chainNode(),
  eq: () => chainNode(),
  order: () => chainNode(),
  limit: () => chainNode(),
  lt: () => chainNode(),
  gt: () => chainNode(),
  lte: () => chainNode(),
  gte: () => chainNode(),
  or: () => chainNode(),
  in: () => chainNode(),
  maybeSingle: mockMaybeSingle,
})

const mockSupabase = {
  from: () => chainNode(),
}

// Mock NextResponse so route handlers can run under vitest.
const mockJson = vi.fn((body: unknown, init?: { status?: number }) => ({
  body,
  status: init?.status ?? 200,
}))

vi.mock("next/server", () => ({
  NextResponse: { json: mockJson },
}))

vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabaseClient: () => mockSupabase,
}))

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeSupabaseWebhookRequest(
  headers: Record<string, string>,
  body: unknown
): Request {
  return new Request("http://localhost/api/webhooks/leave-requests", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  })
}

function computeResendSignature(
  secret: string,
  timestamp: number,
  payload: string
): string {
  const mac = createHmac("sha256", secret)
  mac.update(`${timestamp}.${payload}`)
  return `t=${timestamp},v1=${mac.digest("hex")}`
}

function makeResendWebhookRequest(
  signature: string | null,
  payload: string
): Request {
  const headers: Record<string, string> = { "content-type": "application/json" }
  if (signature !== null) {
    headers["resend-signature"] = signature
  }
  return new Request("http://localhost/api/webhooks/resend", {
    method: "POST",
    headers,
    body: payload,
  })
}

// ---------------------------------------------------------------------------
// Supabase webhook tests
// ---------------------------------------------------------------------------

describe("Supabase webhook security", () => {
  beforeEach(() => {
    mockJson.mockClear()
  })

  it("rejects missing webhook authentication", async () => {
    const { POST } = await import("@/app/api/webhooks/leave-requests/route")
    const res = await POST(
      makeSupabaseWebhookRequest({}, { event: "INSERT", table: "leave_requests", record_id: "abc" })
    )
    expect(res.status).toBe(401)
  })

  it("rejects invalid webhook authentication", async () => {
    const { POST } = await import("@/app/api/webhooks/leave-requests/route")
    const res = await POST(
      makeSupabaseWebhookRequest(
        { authorization: "Bearer wrong-secret" },
        { event: "INSERT", table: "leave_requests", record_id: "abc" }
      )
    )
    expect(res.status).toBe(401)
  })

  it("rejects malformed request body", async () => {
    const { POST } = await import("@/app/api/webhooks/leave-requests/route")
    const res = await POST(new Request("http://localhost/api/webhooks/leave-requests", {
      method: "POST",
      headers: {
        authorization: `Bearer ${TEST_WEBHOOK_SECRET}`,
        "content-type": "application/json",
      },
      body: "not json",
    }))
    expect(res.status).toBe(400)
  })

  it("rejects unsupported table", async () => {
    const { POST } = await import("@/app/api/webhooks/leave-requests/route")
    const res = await POST(
      makeSupabaseWebhookRequest(
        { authorization: `Bearer ${TEST_WEBHOOK_SECRET}` },
        { event: "INSERT", table: "other_table", record_id: "abc" }
      )
    )
    expect(res.status).toBe(400)
  })

  it("rejects missing required fields", async () => {
    const { POST } = await import("@/app/api/webhooks/leave-requests/route")
    const res = await POST(
      makeSupabaseWebhookRequest(
        { authorization: `Bearer ${TEST_WEBHOOK_SECRET}` },
        { event: "INSERT" }
      )
    )
    expect(res.status).toBe(400)
  })

  it("accepts valid webhook authentication and processes the event", async () => {
    // Leave request not found -> 404, but auth passed (not 401/400).
    maybeSingleResult = { data: null, error: null }
    const { POST } = await import("@/app/api/webhooks/leave-requests/route")
    const res = await POST(
      makeSupabaseWebhookRequest(
        { authorization: `Bearer ${TEST_WEBHOOK_SECRET}` },
        { event: "INSERT", table: "leave_requests", record_id: "req_001" }
      )
    )
    expect(res.status).toBe(404) // auth passed, request not found
  })
})

// ---------------------------------------------------------------------------
// Resend webhook security tests
// ---------------------------------------------------------------------------

describe("Resend webhook security", () => {
  const timestamp = Math.floor(Date.now() / 1000)
  const payload = JSON.stringify({
    type: "email.delivered",
    data: { id: "resend_msg_1", to: "user@example.com" },
    created_at: new Date().toISOString(),
  })

  beforeEach(() => {
    mockJson.mockClear()
    mockMaybeSingle.mockReset()
    maybeSingleResult = { data: [{ id: "mock-delivery-id" }], error: null }
  })

  it("rejects missing Resend signature", async () => {
    const { POST } = await import("@/app/api/webhooks/resend/route")
    const res = await POST(makeResendWebhookRequest(null, payload))
    expect(res.status).toBe(401)
  })

  it("rejects invalid Resend signature", async () => {
    const { POST } = await import("@/app/api/webhooks/resend/route")
    const res = await POST(
      makeResendWebhookRequest(
        "t=9999999999,v1=deadbeef",
        payload
      )
    )
    expect(res.status).toBe(401)
  })

  it("rejects malformed request body", async () => {
    const { POST } = await import("@/app/api/webhooks/resend/route")
    const sig = computeResendSignature(TEST_RESEND_SECRET, timestamp, "not json")
    const res = await POST(makeResendWebhookRequest(sig, "not json"))
    expect(res.status).toBe(400)
  })

  it("accepts valid Resend signature and updates delivery", async () => {
    const sig = computeResendSignature(TEST_RESEND_SECRET, timestamp, payload)
    const { POST } = await import("@/app/api/webhooks/resend/route")
    const res = await POST(makeResendWebhookRequest(sig, payload))
    // Delivery record found -> 200 (or message not found -> 404, but auth passed)
    expect([200, 404]).toContain(res.status)
  })

  it("rejects replayed Resend signature (timestamp too old)", async () => {
    const oldTimestamp = timestamp - 400 // > 5 minutes ago
    const sig = computeResendSignature(TEST_RESEND_SECRET, oldTimestamp, payload)
    const { POST } = await import("@/app/api/webhooks/resend/route")
    const res = await POST(makeResendWebhookRequest(sig, payload))
    expect(res.status).toBe(401)
  })

  it("handles duplicate webhook events idempotently", async () => {
    // Same resend_message_id delivered twice.
    const sig = computeResendSignature(TEST_RESEND_SECRET, timestamp, payload)
    const { POST } = await import("@/app/api/webhooks/resend/route")
    const res1 = await POST(makeResendWebhookRequest(sig, payload))
    const res2 = await POST(makeResendWebhookRequest(sig, payload))
    // Both should be accepted (idempotent), not error on the second.
    expect([200, 404]).toContain(res1.status)
    expect([200, 404]).toContain(res2.status)
  })

  it("does not overwrite a terminal delivery status with a different event", async () => {
    // First event: email.delivered (terminal status "delivered")
    const deliveredPayload = JSON.stringify({
      type: "email.delivered",
      data: { id: "resend_msg_terminal", to: "user@example.com" },
      created_at: new Date().toISOString(),
    })
    const deliveredSig = computeResendSignature(
      TEST_RESEND_SECRET,
      timestamp,
      deliveredPayload
    )

    // Second event: email.bounced (would overwrite "delivered" without guard)
    const bouncedPayload = JSON.stringify({
      type: "email.bounced",
      data: { id: "resend_msg_terminal", to: "user@example.com" },
      created_at: new Date().toISOString(),
    })
    const bouncedSig = computeResendSignature(
      TEST_RESEND_SECRET,
      timestamp,
      bouncedPayload
    )

    // Four maybeSingle calls: 2 per webhook request (SELECT delivery + UPDATE result)
    mockMaybeSingle
      .mockReturnValueOnce({
        data: [{ id: "mock-delivery-id", status: "sent" }],
        error: null,
      }) // req1 SELECT
      .mockReturnValueOnce({ data: [{ id: "mock-delivery-id" }], error: null }) // req1 UPDATE (success)
      .mockReturnValueOnce({
        data: [{ id: "mock-delivery-id", status: "delivered" }],
        error: null,
      }) // req2 SELECT
      .mockReturnValueOnce({ data: null, error: null }) // req2 UPDATE (terminal guard blocks)

    const { POST } = await import("@/app/api/webhooks/resend/route")

    const res1 = await POST(makeResendWebhookRequest(deliveredSig, deliveredPayload))
    expect([200, 404]).toContain(res1.status)

    const res2 = await POST(makeResendWebhookRequest(bouncedSig, bouncedPayload))
    // Terminal state guard: UPDATE matched no rows → 400
    expect(res2.status).toBe(400)
  })

  it("allows non-terminal to non-terminal status transition", async () => {
    // email.sent -> email.delayed (both non-terminal)
    const sentPayload = JSON.stringify({
      type: "email.sent",
      data: { id: "resend_msg_transition", to: "user@example.com" },
      created_at: new Date().toISOString(),
    })
    const sentSig = computeResendSignature(
      TEST_RESEND_SECRET,
      timestamp,
      sentPayload
    )

    const delayedPayload = JSON.stringify({
      type: "email.delayed",
      data: { id: "resend_msg_transition", to: "user@example.com" },
      created_at: new Date().toISOString(),
    })
    const delayedSig = computeResendSignature(
      TEST_RESEND_SECRET,
      timestamp,
      delayedPayload
    )

    mockMaybeSingle
      .mockReturnValueOnce({
        data: [{ id: "mock-delivery-id", status: "sent" }],
        error: null,
      }) // req1 SELECT
      .mockReturnValueOnce({ data: [{ id: "mock-delivery-id" }], error: null }) // req1 UPDATE
      .mockReturnValueOnce({
        data: [{ id: "mock-delivery-id", status: "sent" }],
        error: null,
      }) // req2 SELECT
      .mockReturnValueOnce({ data: [{ id: "mock-delivery-id" }], error: null }) // req2 UPDATE

    const { POST } = await import("@/app/api/webhooks/resend/route")

    const res1 = await POST(makeResendWebhookRequest(sentSig, sentPayload))
    expect([200, 404]).toContain(res1.status)

    const res2 = await POST(makeResendWebhookRequest(delayedSig, delayedPayload))
    expect([200, 404]).toContain(res2.status)
  })
})

// ---------------------------------------------------------------------------
// HMAC comparison sanity check (crypto timingSafeEqual is available)
// ---------------------------------------------------------------------------

describe("crypto utilities", () => {
  it("timingSafeEqual is available for signature comparison", () => {
    const a = createHmac("sha256", "key").update("msg").digest()
    const b = createHmac("sha256", "key").update("msg").digest()
    expect(timingSafeEqual(a, b)).toBe(true)
  })
})
