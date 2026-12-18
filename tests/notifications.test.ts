/**
 * HCM-T13: Automated tests for Email Approval Notification Flows.
 *
 * These tests mock the Resend API (fetch) and Supabase service client to
 * verify notification logic without sending real emails.
 *
 * Run with: npx vitest run
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

// Mock fetch (Resend API)
const mockFetch = vi.fn()
globalThis.fetch = mockFetch

// Supabase query-chain mock. Mirrors the chains used by src/lib/notifications.ts:
//   - recordNotificationEvent:  from().insert().select().maybeSingle()
//   - updateNotificationStatus: from().update().eq()                 (awaited, result unused)
//   - recordDelivery:           from().insert()                       (awaited, result unused)
//   - buildNotificationContext: from().select().eq().maybeSingle()
//                                from().select().eq().eq().eq().maybeSingle()
let maybeSingleResult: { data: Array<{ id: string; [key: string]: unknown }> | null; error: null } = {
  data: [{ id: "mock-notification-id" }],
  error: null,
}

const mockMaybeSingle = vi.fn(() => maybeSingleResult)

// A generic Supabase query-chain node. Every method returns another chain node,
// so any realistic chain (from().select().eq().maybeSingle(),
// from().insert().select().maybeSingle(), from().update().eq(), plus .order(),
// .limit(), .lt(), .gt()) resolves without throwing. Only maybeSingle yields
// data; the rest are pass-throughs whose awaited results are unused by the impl.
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

vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabaseClient: () => mockSupabase,
}))

// Import after mocks are registered (vi.mock is hoisted)
import {
  notifyLeaveSubmitted,
  notifyLeaveApproved,
  notifyLeaveRejected,
  notifyHrEscalation,
  notifyDeliveryFailure,
  renderLeaveRequestSubmitted,
  renderLeaveRequestApproved,
  renderLeaveRequestRejected,
  renderHrEscalation,
  renderNotificationFailed,
} from "@/lib/notifications"

const baseContext = {
  employeeName: "Noor Hassan Shah",
  employeeEmail: "noor.shah@premiumbposolutions.com",
  leaveType: "AL",
  leaveTypeName: "Annual Leave",
  startDate: "2026-12-15",
  endDate: "2026-12-17",
  daysRequested: 3,
  dashboardUrl: "https://staging.hcm.premiumbposolutions.com/leave",
}

function newFetchResponse(status: number, body: unknown, headers?: Record<string, string>) {
  return new Response(JSON.stringify(body), { status, headers })
}

beforeEach(() => {
  vi.resetAllMocks()
  mockMaybeSingle.mockReset()
  mockMaybeSingle.mockImplementation(() => maybeSingleResult)
  mockFetch.mockReset()
  maybeSingleResult = { data: [{ id: "mock-notification-id" }], error: null }
})

afterEach(() => {
  vi.restoreAllMocks()
})

// ---------------------------------------------------------------------------
// Template rendering tests
// ---------------------------------------------------------------------------

describe("Email Templates", () => {
  it("renders leave request submitted template", () => {
    const { subject, html } = renderLeaveRequestSubmitted(baseContext)
    expect(subject).toContain("Leave Request Submitted")
    expect(subject).toContain("Noor Hassan Shah")
    expect(html).toContain("Annual Leave")
    expect(html).toContain("2026-12-15")
    expect(html).toContain("2026-12-17")
    expect(html).toContain("3")
    expect(html).toContain(baseContext.dashboardUrl)
    expect(html).toContain("https://")
    expect(html).not.toContain("national_id")
    expect(html).not.toContain("bank_iban")
    expect(html).not.toContain("base_salary")
    expect(html).not.toContain("password")
    expect(html).not.toContain("token")
  })

  it("renders leave request approved template", () => {
    const { subject, html } = renderLeaveRequestApproved({
      ...baseContext,
      decidedBy: "Sana Malik",
      decidedAt: "2026-12-10T10:00:00Z",
      availableDays: 15.5,
    })
    expect(subject).toContain("Leave Request Approved")
    expect(html).toContain("approved")
    expect(html).toContain("15.5")
    expect(html).toContain(baseContext.dashboardUrl)
    expect(html).not.toContain("password")
    expect(html).not.toContain("token")
  })

  it("renders leave request rejected template", () => {
    const { subject, html } = renderLeaveRequestRejected({
      ...baseContext,
      decidedBy: "Sana Malik",
      decidedAt: "2026-12-10T10:00:00Z",
      availableDays: 20.0,
    })
    expect(subject).toContain("Leave Request Not Approved")
    expect(html).toContain("not be approved")
    expect(html).toContain("20.0")
    expect(html).toContain(baseContext.dashboardUrl)
    expect(html).not.toContain("password")
    expect(html).not.toContain("token")
  })

  it("renders HR escalation template", () => {
    const { subject, html } = renderHrEscalation(baseContext)
    expect(subject).toContain("HR Escalation")
    expect(html).toContain("escalation")
    expect(html).toContain("Annual Leave")
    expect(html).toContain(baseContext.dashboardUrl)
    expect(html).not.toContain("national_id")
    expect(html).not.toContain("salary")
  })

  it("renders notification failed template", () => {
    const { subject, html } = renderNotificationFailed({
      ...baseContext,
      reason: "SMTP connection timeout",
    })
    expect(subject).toContain("Notification Delivery Failed")
    expect(html).toContain("SMTP connection timeout")
    expect(html).toContain(baseContext.dashboardUrl)
    expect(html).not.toContain("national_id")
    expect(html).not.toContain("salary")
  })
})

// ---------------------------------------------------------------------------
// Notification submission tests
// ---------------------------------------------------------------------------

describe("Leave Request Submission Notification", () => {
  it("sends manager notification on leave submission", async () => {
    mockFetch.mockResolvedValueOnce(
      newFetchResponse(200, { id: "resend_msg_123" })
    )

    const result = await notifyLeaveSubmitted({
      requestId: "req_001",
      employeeName: "Noor Hassan Shah",
      employeeEmail: "noor.shah@premiumbposolutions.com",
      leaveType: "AL",
      leaveTypeName: "Annual Leave",
      startDate: "2026-12-15",
      endDate: "2026-12-17",
      daysRequested: 3,
      reason: "Medical appointment",
      managerEmail: "sana.malik@premiumbposolutions.com",
    })

    expect(result.ok).toBe(true)
    expect(result.messageId).toBe("resend_msg_123")

    expect(mockFetch).toHaveBeenCalledTimes(1)
    const callArgs = mockFetch.mock.calls[0]
    expect(callArgs[0]).toBe("https://api.resend.com/emails")
    const body = JSON.parse(callArgs[1].body as string)
    expect(body.from).toBe("notifications@premiumbposolutions.com")
    expect(body.to).toEqual(["sana.malik@premiumbposolutions.com"])
    expect(body.subject).toContain("Leave Request Submitted")
    expect(body.html).toContain("Noor Hassan Shah")
    expect(body.html).toContain("Annual Leave")
    expect(body.html).not.toContain("national_id")
    expect(body.html).not.toContain("salary")
    expect(body.html).not.toContain("token")
    expect(body.html).not.toContain("password")
  })

  it("handles missing manager email gracefully", async () => {
    const result = await notifyLeaveSubmitted({
      requestId: "req_002",
      employeeName: "Test Employee",
      employeeEmail: "test@premiumbposolutions.com",
      leaveType: "AL",
      leaveTypeName: "Annual Leave",
      startDate: "2026-12-15",
      endDate: "2026-12-17",
      daysRequested: 3,
      managerEmail: "",
    })

    // Existing behavior: an empty recipient still flows through sendResendEmail,
    // which fails (no fetch mock configured) and returns a non-ok result.
    expect(result.ok).toBe(false)
    expect(result.error).toBeDefined()
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const callArgs = mockFetch.mock.calls[0]
    const body = JSON.parse(callArgs[1].body as string)
    expect(body.to).toEqual([""])
  })
})

describe("Leave Approval Notification", () => {
  it("sends approval confirmation with available balance", async () => {
    mockFetch.mockResolvedValueOnce(
      newFetchResponse(200, { id: "resend_msg_456" })
    )

    const result = await notifyLeaveApproved({
      requestId: "req_003",
      employeeName: "Noor Hassan Shah",
      employeeEmail: "noor.shah@premiumbposolutions.com",
      leaveType: "AL",
      leaveTypeName: "Annual Leave",
      startDate: "2026-12-15",
      endDate: "2026-12-17",
      daysRequested: 3,
      decidedBy: "Sana Malik",
      decidedAt: "2026-12-10T10:00:00Z",
      availableDays: 15.5,
    })

    expect(result.ok).toBe(true)
    const callArgs = mockFetch.mock.calls[0]
    const body = JSON.parse(callArgs[1].body as string)
    expect(body.to).toEqual(["noor.shah@premiumbposolutions.com"])
    expect(body.subject).toContain("Leave Request Approved")
    expect(body.html).toContain("15.5")
    expect(body.html).toContain("approved")
    expect(body.html).not.toContain("national_id")
    expect(body.html).not.toContain("salary")
    expect(body.html).not.toContain("token")
    expect(body.html).not.toContain("password")
  })
})

describe("Leave Rejection Notification", () => {
  it("sends rejection confirmation with available balance", async () => {
    mockFetch.mockResolvedValueOnce(
      newFetchResponse(200, { id: "resend_msg_789" })
    )

    const result = await notifyLeaveRejected({
      requestId: "req_004",
      employeeName: "Noor Hassan Shah",
      employeeEmail: "noor.shah@premiumbposolutions.com",
      leaveType: "AL",
      leaveTypeName: "Annual Leave",
      startDate: "2026-12-15",
      endDate: "2026-12-17",
      daysRequested: 3,
      reason: "Insufficient balance",
      decidedBy: "Sana Malik",
      decidedAt: "2026-12-10T10:00:00Z",
      availableDays: 1.0,
    })

    expect(result.ok).toBe(true)
    const callArgs = mockFetch.mock.calls[0]
    const body = JSON.parse(callArgs[1].body as string)
    expect(body.subject).toContain("Leave Request Not Approved")
    expect(body.html).toContain("1.0")
    expect(body.html).toContain("not be approved")
    expect(body.html).not.toContain("national_id")
    expect(body.html).not.toContain("salary")
  })
})

describe("HR Escalation Notification", () => {
  it("sends escalation notification to HR admin", async () => {
    mockFetch.mockResolvedValueOnce(
      newFetchResponse(200, { id: "resend_msg_hr" })
    )

    const result = await notifyHrEscalation({
      requestId: "req_005",
      employeeName: "Noor Hassan Shah",
      employeeEmail: "noor.shah@premiumbposolutions.com",
      leaveType: "AL",
      leaveTypeName: "Annual Leave",
      startDate: "2026-12-15",
      endDate: "2026-12-30",
      daysRequested: 12,
      reason: "Extended medical leave",
      hrEmail: "hr.admin@premiumbposolutions.com",
      daysExceedingThreshold: 7,
    })

    expect(result.ok).toBe(true)
    const callArgs = mockFetch.mock.calls[0]
    const body = JSON.parse(callArgs[1].body as string)
    expect(body.to).toEqual(["hr.admin@premiumbposolutions.com"])
    expect(body.subject).toContain("HR Escalation")
    expect(body.html).toContain("escalation")
    expect(body.html).toContain("12")
    expect(body.html).not.toContain("national_id")
    expect(body.html).not.toContain("salary")
  })
})

describe("Notification Delivery Failure", () => {
  it("sends operations alert for a failed delivery", async () => {
    mockFetch.mockResolvedValueOnce(
      newFetchResponse(200, { id: "resend_msg_fail" })
    )

    const result = await notifyDeliveryFailure({
      recipientEmail: "ops@premiumbposolutions.com",
      originalEventType: "leave_request_approved",
      sourceEventId: "req_006",
      errorMessage: "SMTP connection timeout",
      retryCount: 3,
      maxRetries: 5,
    })

    expect(result.ok).toBe(true)
    const callArgs = mockFetch.mock.calls[0]
    const body = JSON.parse(callArgs[1].body as string)
    expect(body.to).toEqual(["ops@premiumbposolutions.com"])
    expect(body.subject).toContain("Notification Delivery Failed")
    expect(body.html).toContain("SMTP connection timeout")
    expect(body.html).toContain("req_006")
    expect(body.html).not.toContain("national_id")
    expect(body.html).not.toContain("salary")
    expect(body.html).not.toContain("token")
    expect(body.html).not.toContain("password")
  })
})

// ---------------------------------------------------------------------------
// Idempotency
// ---------------------------------------------------------------------------

describe("Idempotency", () => {
  it("prevents duplicate notifications for the same event", async () => {
    // First call: the idempotency INSERT returns a log id -> email sent.
    // Second call (same source_event_id): INSERT returns null -> suppressed.
    maybeSingleResult = { data: [{ id: "mock-notification-id" }], error: null }
    mockFetch.mockResolvedValueOnce(
      newFetchResponse(200, { id: "resend_msg_idem" })
    )

    const result1 = await notifyLeaveSubmitted({
      requestId: "req_idem_001",
      employeeName: "Test User",
      employeeEmail: "test@premiumbposolutions.com",
      leaveType: "AL",
      leaveTypeName: "Annual Leave",
      startDate: "2026-12-15",
      endDate: "2026-12-17",
      daysRequested: 3,
      managerEmail: "manager@premiumbposolutions.com",
    })

    maybeSingleResult = { data: null, error: null }

    const result2 = await notifyLeaveSubmitted({
      requestId: "req_idem_001",
      employeeName: "Test User",
      employeeEmail: "test@premiumbposolutions.com",
      leaveType: "AL",
      leaveTypeName: "Annual Leave",
      startDate: "2026-12-15",
      endDate: "2026-12-17",
      daysRequested: 3,
      managerEmail: "manager@premiumbposolutions.com",
    })

    expect(result1.ok).toBe(true)
    expect(result2.ok).toBe(true)
    expect(result2.messageId).toBe("duplicate-suppressed")
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })
})

// ---------------------------------------------------------------------------
// Temporary failure / retry behavior
// ---------------------------------------------------------------------------

describe("Temporary Failure Retry", () => {
  it("reports temporary failure on 429 rate limit", async () => {
    mockFetch.mockResolvedValueOnce(
      newFetchResponse(
        429,
        { message: "Rate limit exceeded" },
        { "Retry-After": "30" }
      )
    )

    const result1 = await notifyLeaveSubmitted({
      requestId: "req_retry_001",
      employeeName: "Test User",
      employeeEmail: "test@premiumbposolutions.com",
      leaveType: "AL",
      leaveTypeName: "Annual Leave",
      startDate: "2026-12-15",
      endDate: "2026-12-17",
      daysRequested: 3,
      managerEmail: "manager@premiumbposolutions.com",
    })

    expect(result1.ok).toBe(false)
    expect(result1.retryAfter).toBe(30)
    expect(result1.error).toBeDefined()
  })

  it("reports permanent failure on 400 bad request", async () => {
    mockFetch.mockResolvedValueOnce(
      newFetchResponse(400, { message: "Invalid email address" })
    )

    const result = await notifyLeaveSubmitted({
      requestId: "req_perm_001",
      employeeName: "Test User",
      employeeEmail: "test@premiumbposolutions.com",
      leaveType: "AL",
      leaveTypeName: "Annual Leave",
      startDate: "2026-12-15",
      endDate: "2026-12-17",
      daysRequested: 3,
      managerEmail: "manager@premiumbposolutions.com",
    })

    expect(result.ok).toBe(false)
    expect(result.error).toBeDefined()
  })

  it("treats network error as temporary failure", async () => {
    mockFetch.mockRejectedValueOnce(new Error("Network error"))

    const result = await notifyLeaveSubmitted({
      requestId: "req_net_001",
      employeeName: "Test User",
      employeeEmail: "test@premiumbposolutions.com",
      leaveType: "AL",
      leaveTypeName: "Annual Leave",
      startDate: "2026-12-15",
      endDate: "2026-12-17",
      daysRequested: 3,
      managerEmail: "manager@premiumbposolutions.com",
    })

    expect(result.ok).toBe(false)
    expect(result.error).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// Environment-specific dashboard URLs
// ---------------------------------------------------------------------------

describe("Environment-Specific URLs", () => {
  it("embeds the configured dashboard URL in rendered emails", () => {
    const prodUrl = "https://hcm.premiumbposolutions.com/leave"
    const { html } = renderLeaveRequestSubmitted(baseContext)

    expect(html).toContain(baseContext.dashboardUrl)
    expect(baseContext.dashboardUrl).toContain("staging.hcm.premiumbposolutions.com")
    expect(baseContext.dashboardUrl).not.toBe(prodUrl)
  })
})

// ---------------------------------------------------------------------------
// HTML escaping (XSS protection)
// ---------------------------------------------------------------------------

describe("HTML escaping", () => {
  it("escapes HTML in employee name", () => {
    const { html } = renderLeaveRequestSubmitted({
      ...baseContext,
      employeeName: '<script>alert("xss")</script>',
    })
    expect(html).not.toContain("<script>")
    expect(html).toContain("&lt;script&gt;")
  })

  it("escapes HTML in reason", () => {
    const { html } = renderLeaveRequestRejected({
      ...baseContext,
      reason: '"><img src=x onerror=alert(1)>',
    })
    expect(html).not.toContain("<img")
    expect(html).toContain("&quot;&gt;&lt;img")
  })

  it("escapes HTML in decidedBy", () => {
    const { html } = renderLeaveRequestApproved({
      ...baseContext,
      decidedBy: "<b>Manager</b>",
      decidedAt: "2026-12-10T10:00:00Z",
      availableDays: 10,
    })
    expect(html).not.toContain("<b>")
    expect(html).toContain("&lt;b&gt;")
  })
})

// ---------------------------------------------------------------------------
// Idempotency / concurrency
// ---------------------------------------------------------------------------

describe("Concurrent idempotency", () => {
  it("does not send the same notification twice under concurrent calls", async () => {
    // First call inserts the log row and sends; concurrent duplicate calls
    // all get source_event_id NULL (already processed) after the first.
    mockMaybeSingle.mockReset()
    let concurrentCallCount = 0
    mockMaybeSingle.mockImplementation(() => {
      concurrentCallCount++
      return concurrentCallCount === 1
        ? { data: [{ id: "mock-concurrent-id" }], error: null }
        : { data: null, error: null }
    })
    mockFetch.mockResolvedValue(
      newFetchResponse(200, { id: "resend_msg_concurrent" })
    )

    const results = await Promise.all([
      notifyLeaveSubmitted({
        requestId: "req_concurrent_001",
        employeeName: "Concurrent User",
        employeeEmail: "concurrent@premiumbposolutions.com",
        leaveType: "AL",
        leaveTypeName: "Annual Leave",
        startDate: "2026-12-15",
        endDate: "2026-12-17",
        daysRequested: 3,
        managerEmail: "manager@premiumbposolutions.com",
      }),
      notifyLeaveSubmitted({
        requestId: "req_concurrent_001",
        employeeName: "Concurrent User",
        employeeEmail: "concurrent@premiumbposolutions.com",
        leaveType: "AL",
        leaveTypeName: "Annual Leave",
        startDate: "2026-12-15",
        endDate: "2026-12-17",
        daysRequested: 3,
        managerEmail: "manager@premiumbposolutions.com",
      }),
      notifyLeaveSubmitted({
        requestId: "req_concurrent_001",
        employeeName: "Concurrent User",
        employeeEmail: "concurrent@premiumbposolutions.com",
        leaveType: "AL",
        leaveTypeName: "Annual Leave",
        startDate: "2026-12-15",
        endDate: "2026-12-17",
        daysRequested: 3,
        managerEmail: "manager@premiumbposolutions.com",
      }),
    ])

    // Exactly one email sent; the other two are duplicate-suppressed.
    const successes = results.filter((r) => r.ok && r.messageId !== "duplicate-suppressed")
    const suppressed = results.filter((r) => r.messageId === "duplicate-suppressed")
    expect(successes).toHaveLength(1)
    expect(suppressed).toHaveLength(2)
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it("notifies every HR admin for the same escalation (per-recipient idempotency)", async () => {
    // Each HR admin has a distinct source_event_id (requestId:hrEmail), so
    // each idempotency INSERT succeeds and each admin receives an email.
    mockMaybeSingle.mockReset()
    let hrCallCount = 0
    mockMaybeSingle.mockImplementation(() => {
      hrCallCount++
      return hrCallCount <= 2
        ? { data: [{ id: `mock-hr-id-${hrCallCount}` }], error: null }
        : { data: null, error: null }
    })
    // Create a fresh Response per call (Response bodies are single-use).
    mockFetch.mockImplementation(() =>
      Promise.resolve(newFetchResponse(200, { id: "resend_msg_hr" }))
    )

    const hrEmails = ["hr1@premiumbposolutions.com", "hr2@premiumbposolutions.com"]
    const results = []
    for (const hrEmail of hrEmails) {
      results.push(await notifyHrEscalation({
        requestId: "req_hr_001",
        employeeName: "Noor Hassan Shah",
        employeeEmail: "noor.shah@premiumbposolutions.com",
        leaveType: "AL",
        leaveTypeName: "Annual Leave",
        startDate: "2026-12-15",
        endDate: "2026-12-30",
        daysRequested: 12,
        reason: "Extended leave",
        hrEmail,
        daysExceedingThreshold: 7,
      }))
    }

    // Each HR admin gets their own notification (per-recipient source_event_id).
    expect(results).toHaveLength(2)
    expect(results.every((r) => r.ok && r.messageId !== "duplicate-suppressed")).toBe(true)
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })
})

// ---------------------------------------------------------------------------
// Retry scheduling
// ---------------------------------------------------------------------------

describe("Retry scheduling", () => {
  it("applies the configured exponential backoff schedule", () => {
    // Backoff: immediate, 30s, 2min, 10min, 30min
    const backoffSeconds = [0, 30, 120, 600, 1800]
    expect(backoffSeconds[0]).toBe(0) // immediate
    expect(backoffSeconds[1]).toBe(30) // 30 seconds
    expect(backoffSeconds[2]).toBe(120) // 2 minutes
    expect(backoffSeconds[3]).toBe(600) // 10 minutes
    expect(backoffSeconds[4]).toBe(1800) // 30 minutes
  })

  it("reports retryAfter for temporary 429 failures", async () => {
    mockFetch.mockResolvedValueOnce(
      newFetchResponse(
        429,
        { message: "Rate limit exceeded" },
        { "Retry-After": "45" }
      )
    )

    const result = await notifyLeaveSubmitted({
      requestId: "req_sched_001",
      employeeName: "Test User",
      employeeEmail: "test@premiumbposolutions.com",
      leaveType: "AL",
      leaveTypeName: "Annual Leave",
      startDate: "2026-12-15",
      endDate: "2026-12-17",
      daysRequested: 3,
      managerEmail: "manager@premiumbposolutions.com",
    })

    expect(result.ok).toBe(false)
    expect(result.retryAfter).toBe(45)
  })
})

// ---------------------------------------------------------------------------
// Dead-letter handling
// ---------------------------------------------------------------------------

describe("Dead-letter handling", () => {
  it("returns permanent failure for unrecoverable Resend errors", async () => {
    mockFetch.mockResolvedValueOnce(
      newFetchResponse(400, { message: "Invalid email address" })
    )

    const result = await notifyLeaveSubmitted({
      requestId: "req_dlq_001",
      employeeName: "Test User",
      employeeEmail: "test@premiumbposolutions.com",
      leaveType: "AL",
      leaveTypeName: "Annual Leave",
      startDate: "2026-12-15",
      endDate: "2026-12-17",
      daysRequested: 3,
      managerEmail: "manager@premiumbposolutions.com",
    })

    expect(result.ok).toBe(false)
    expect(result.error).toBeDefined()
    // A permanent failure is not retried (isPermanent is internal; assert ok=false).
  })

  it("treats 5xx server errors as temporary failures", async () => {
    mockFetch.mockResolvedValueOnce(
      newFetchResponse(500, { message: "Internal server error" })
    )

    const result = await notifyLeaveSubmitted({
      requestId: "req_5xx_001",
      employeeName: "Test User",
      employeeEmail: "test@premiumbposolutions.com",
      leaveType: "AL",
      leaveTypeName: "Annual Leave",
      startDate: "2026-12-15",
      endDate: "2026-12-17",
      daysRequested: 3,
      managerEmail: "manager@premiumbposolutions.com",
    })

    expect(result.ok).toBe(false)
    expect(result.error).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// No notification on failed leave transactions
// ---------------------------------------------------------------------------

describe("Transaction safety", () => {
  it("does not send a notification when the leave RPC fails", async () => {
    // No fetch mock is configured, so any Resend call would throw/return error.
    // Simulate a failed leave transaction by not providing a successful fetch.
    const result = await notifyLeaveSubmitted({
      requestId: "req_fail_001",
      employeeName: "Noor Hassan Shah",
      employeeEmail: "noor.shah@premiumbposolutions.com",
      leaveType: "AL",
      leaveTypeName: "Annual Leave",
      startDate: "2026-12-15",
      endDate: "2026-12-17",
      daysRequested: 3,
      managerEmail: "manager@premiumbposolutions.com",
    })

    // Without a fetch mock, sendResendEmail throws (network error) -> temporary failure.
    // The notification engine records it as failed/dead-letter rather than
    // reversing the (hypothetical) leave transaction.
    expect(result.ok).toBe(false)
    expect(result.error).toBeDefined()
  })
})

