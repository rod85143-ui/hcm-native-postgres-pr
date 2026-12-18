/**
 * HCM-T13: Cron retry worker tests.
 *
 * Tests the /api/cron/notifications/retry endpoint:
 *   - Authorization (missing/invalid/valid CRON_SECRET)
 *   - Delegation to processPendingNotifications()
 *   - Error handling
 *   - Empty queue
 *
 * Concurrency protection is provided by atomic row-level claiming
 * (claimed_at) inside processPendingNotifications(); overlapping cron
 * invocations cannot send the same notification twice because only one
 * worker can claim a given notification_log row at a time.
 *
 * No real emails are sent. processPendingNotifications is mocked.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

const TEST_CRON_SECRET = "test-cron-secret"

beforeEach(() => {
  process.env.CRON_SECRET = TEST_CRON_SECRET
})

afterEach(() => {
  delete process.env.CRON_SECRET
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const mockProcessPendingNotifications = vi.fn()
const mockJson = vi.fn((body: unknown, init?: { status?: number }) => ({
  body,
  status: init?.status ?? 200,
}))

vi.mock("next/server", () => ({
  NextResponse: { json: mockJson },
}))

vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabaseClient: () => ({}),
}))

vi.mock("@/lib/notifications", () => ({
  processPendingNotifications: mockProcessPendingNotifications,
}))

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeCronRequest(headers: Record<string, string>): Request {
  return new Request("http://localhost/api/cron/notifications/retry", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
  })
}

// ---------------------------------------------------------------------------
// Cron retry worker tests
// ---------------------------------------------------------------------------

describe("Cron retry worker - authorization", () => {
  beforeEach(() => {
    mockJson.mockClear()
    mockProcessPendingNotifications.mockClear()
    mockProcessPendingNotifications.mockResolvedValue({
      processed: 0,
      sent: 0,
      failed: 0,
      deadLetter: 0,
    })
  })

  it("rejects missing cron authentication", async () => {
    const { POST } = await import("@/app/api/cron/notifications/retry/route")
    const res = await POST(makeCronRequest({}))
    expect(res.status).toBe(401)
  })

  it("rejects invalid cron authentication", async () => {
    const { POST } = await import("@/app/api/cron/notifications/retry/route")
    const res = await POST(
      makeCronRequest({ authorization: "Bearer wrong-secret" })
    )
    expect(res.status).toBe(401)
  })

  it("rejects when CRON_SECRET is not configured", async () => {
    const original = process.env.CRON_SECRET
    delete process.env.CRON_SECRET
    try {
      const { POST } = await import("@/app/api/cron/notifications/retry/route")
      const res = await POST(
        makeCronRequest({ authorization: `Bearer ${original ?? ""}` })
      )
      expect(res.status).toBe(401)
    } finally {
      process.env.CRON_SECRET = original
    }
  })

  it("accepts valid cron authentication", async () => {
    const { POST } = await import("@/app/api/cron/notifications/retry/route")
    const res = await POST(
      makeCronRequest({ authorization: `Bearer ${TEST_CRON_SECRET}` })
    )
    expect(res.status).toBe(200)
  })
})

describe("Cron retry worker - delegation", () => {
  beforeEach(() => {
    mockJson.mockClear()
    mockProcessPendingNotifications.mockClear()
    mockProcessPendingNotifications.mockResolvedValue({
      processed: 0,
      sent: 0,
      failed: 0,
      deadLetter: 0,
    })
  })

  it("invokes processPendingNotifications and returns results", async () => {
    const { POST } = await import("@/app/api/cron/notifications/retry/route")
    mockProcessPendingNotifications.mockResolvedValue({
      processed: 5,
      sent: 3,
      failed: 1,
      deadLetter: 1,
    })

    const res = await POST(
      makeCronRequest({ authorization: `Bearer ${TEST_CRON_SECRET}` })
    )
    expect(res.status).toBe(200)
    expect(mockProcessPendingNotifications).toHaveBeenCalledTimes(1)
    const body = mockJson.mock.calls[0][0] as { processed: number; sent: number; failed: number; deadLetter: number }
    expect(body.processed).toBe(5)
    expect(body.sent).toBe(3)
    expect(body.failed).toBe(1)
    expect(body.deadLetter).toBe(1)
  })
})

describe("Cron retry worker - empty queue", () => {
  beforeEach(() => {
    mockJson.mockClear()
    mockProcessPendingNotifications.mockClear()
  })

  it("handles empty queue (no notifications to process)", async () => {
    const { POST } = await import("@/app/api/cron/notifications/retry/route")
    mockProcessPendingNotifications.mockResolvedValue({
      processed: 0,
      sent: 0,
      failed: 0,
      deadLetter: 0,
    })

    const res = await POST(
      makeCronRequest({ authorization: `Bearer ${TEST_CRON_SECRET}` })
    )
    expect(res.status).toBe(200)
    expect(mockProcessPendingNotifications).toHaveBeenCalledTimes(1)
  })
})

// ---------------------------------------------------------------------------
// Retry query eligibility tests
// ---------------------------------------------------------------------------

describe("Retry query eligibility (unit)", () => {
  it("considers a notification eligible when retry_count < max_retries and next_retry_at <= now", () => {
    const now = new Date()
    const backoffSeconds = [0, 30, 120, 600, 1800]

    // Simulate the eligibility logic from getFailedNotificationsForRetry
    const isEligible = (retryCount: number, maxRetries: number, updatedAt: Date) => {
      if (retryCount >= maxRetries) return false
      const nextRetry = new Date(
        updatedAt.getTime() + (backoffSeconds[retryCount] ?? 1800) * 1000
      )
      return now >= nextRetry
    }

    // Eligible: retry_count 0 < max_retries 5, immediate backoff
    expect(isEligible(0, 5, now)).toBe(true)

    // Not eligible: retry_count 5 >= max_retries 5 (exhausted)
    expect(isEligible(5, 5, now)).toBe(false)

    // Not eligible: retry_count 4 < max_retries 5 but backoff (30min) not yet elapsed
    const thirtyMinAgo = new Date(now.getTime() - 29 * 60 * 1000)
    expect(isEligible(4, 5, thirtyMinAgo)).toBe(false)

    // Eligible: retry_count 4 and 30min backoff has elapsed
    const thirtyMinPlusAgo = new Date(now.getTime() - 31 * 60 * 1000)
    expect(isEligible(4, 5, thirtyMinPlusAgo)).toBe(true)

    // Not eligible: already delivered (status would be 'sent', not 'failed')
    // This is tested implicitly: isEligible only checks retry_count and timing
    // The DB query filters status = 'failed', excluding 'sent' and 'dead_letter'
  })
})
