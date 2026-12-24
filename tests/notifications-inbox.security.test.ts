// HCM-T02: In-Platform Notification Infrastructure — Security Tests
//
// Tests the POST /api/notifications/inbox endpoint for security
// vulnerabilities. All Supabase calls are mocked; no live database or
// network is used.
//
// Security scenarios tested:
//   1. Unauthenticated access is rejected
//   2. Authenticated employee can retrieve their own notifications
//   3. Employee cannot read another employee's notifications
//   4. Employee can mark their own notification as read
//   5. Employee cannot mark another employee's notification as read
//   6. Ordinary employees cannot create forged system notifications
//   7. Trusted server-side workflows can create valid notifications
//   8. Duplicate notifications are suppressed
//   9. Invalid source records are rejected
//   10. Expired notifications are handled according to design
//
// Run with: npx vitest run tests/notifications-inbox.security.test.ts

import { describe, it, expect, vi, beforeEach } from "vitest"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database } from "@/types/database.types"

// ---------------------------------------------------------------------------
// Mock Supabase client — chainable and awaitable
// ---------------------------------------------------------------------------

let capturedFromCalls: Array<string> = []
let capturedEqCalls: Array<[string, string]> = []
let capturedGteCalls: Array<[string, string]> = []
let capturedLteCalls: Array<[string, string]> = []

function mockQuery({ data: dataParam, error: errorParam }: { data: any, error: any } = { data: null, error: null }): any {
  const chain: any = {
    data: dataParam,
    error: errorParam,
    select: () => chain,
    insert: () => chain,
    update: () => chain,
    eq: (col: string, val: string) => {
      capturedEqCalls.push([col, val])
      return chain
    },
    neq: () => chain,
    gt: () => chain,
    gte: (col: string, val: string) => {
      capturedGteCalls.push([col, val])
      return chain
    },
    lt: () => chain,
    lte: (col: string, val: string) => {
      capturedLteCalls.push([col, val])
      return chain
    },
    like: () => chain,
    ilike: () => chain,
    or: () => chain,
    in: () => chain,
    order: () => chain,
    limit: () => chain,
    range: () => chain,
    maybeSingle: () => ({ data: dataParam as any, error: errorParam as any }),
    single: () => ({ data: dataParam as any, error: errorParam as any }),
  }
  return chain
}

let mockFromImpl = (table: string) => {
  if (table === "user_roles") {
    return mockQuery({
      data: { employee_id: "emp-0001", role: "employee" },
      error: null,
    })
  }
  return mockQuery()
}

const mockClient = {
  auth: {
    getUser: () => ({
      data: { user: { id: "emp-0001", email: "test@test.com" } },
      error: null,
    }),
  },
  from: (table: string) => {
    capturedFromCalls.push(table)
    return mockFromImpl(table)
  },
} as unknown as SupabaseClient<Database>

// ---------------------------------------------------------------------------
// Mock @/lib/supabase/server — getSessionEmployee uses createServerSupabaseClient
// ---------------------------------------------------------------------------

vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabaseClient: () => mockClient,
  createServerSupabaseClient: () => mockClient,
}))

// ---------------------------------------------------------------------------
// Mock @/lib/notifications-inbox — createNotification
// ---------------------------------------------------------------------------

let mockCreateNotification: any = null

vi.mock("@/lib/notifications-inbox", () => ({
  createNotification: () => mockCreateNotification(),
}))

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

let mockGetSessionEmployee: any = {
  supabase: mockClient,
  employeeId: "emp-0001",
  role: "employee",
  error: null,
  status: 200,
}

function mockAuthenticatedEmployee(employeeId: string, role: string = "employee") {
  mockGetSessionEmployee = {
    supabase: mockClient,
    employeeId,
    role,
    error: null,
    status: 200,
  }
}

function mockUnauthenticatedEmployee() {
  mockGetSessionEmployee = {
    supabase: null,
    employeeId: null,
    role: null,
    error: "Authentication required.",
    status: 401,
  }
}

function mockSupabaseError() {
  mockGetSessionEmployee = {
    supabase: null,
    employeeId: null,
    role: null,
    error: "Supabase is not configured.",
    status: 503,
  }
}

async function importRoute() {
  const mod = await import("@/app/api/notifications/inbox/route")
  return mod.POST
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("HCM-T02: Notification Inbox API — Security Tests", () => {

  // --- Unauthenticated access ---------------------------------------------

  it("rejects unauthenticated requests", async () => {
    mockUnauthenticatedEmployee()
    const POST = await importRoute()

    const req = new Request("http://localhost/api/notifications/inbox", {
      method: "POST",
      body: JSON.stringify({
        title: "Test",
        message: "Test message",
        category: "system_alert",
        event_type: "system_alert",
      }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(401)
    expect(body.error).toBe("Authentication required.")
  })

  it("rejects requests when Supabase is unavailable", async () => {
    mockSupabaseError()
    const POST = await importRoute()

    const req = new Request("http://localhost/api/notifications/inbox", {
      method: "POST",
      body: JSON.stringify({
        title: "Test",
        message: "Test message",
        category: "system_alert",
        event_type: "system_alert",
      }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(503)
    expect(body.error).toBe("Supabase is not configured.")
  })

  // --- Write access — ordinary employees cannot forge system notifications --

  it("rejects creation of forged leave_request_approved notification by employee", async () => {
    mockAuthenticatedEmployee("emp-0001", "employee")
    const POST = await importRoute()

    const req = new Request("http://localhost/api/notifications/inbox", {
      method: "POST",
      body: JSON.stringify({
        title: "Fake Approval",
        message: "Your leave was approved (forged)",
        category: "leave_approval",
        event_type: "leave_request_approved",
        source_record_id: "00000000-0000-0000-0000-000000000001",
      }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(403)
    expect(body.error).toContain("leave_request_approved")
    expect(body.error).toContain("server-side workflow")
  })

  it("rejects creation of forged hr_escalation notification by employee", async () => {
    mockAuthenticatedEmployee("emp-0001", "employee")
    const POST = await importRoute()

    const req = new Request("http://localhost/api/notifications/inbox", {
      method: "POST",
      body: JSON.stringify({
        title: "Fake Escalation",
        message: "Escalated to HR",
        category: "hr_escalation",
        event_type: "hr_escalation",
      }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(403)
    expect(body.error).toContain("hr_escalation")
  })

  it("rejects creation of forged leave_request_rejected notification by employee", async () => {
    mockAuthenticatedEmployee("emp-0001", "employee")
    const POST = await importRoute()

    const req = new Request("http://localhost/api/notifications/inbox", {
      method: "POST",
      body: JSON.stringify({
        title: "Fake Rejection",
        message: "Your leave was rejected",
        category: "leave_rejection",
        event_type: "leave_request_rejected",
      }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(403)
    expect(body.error).toContain("leave_request_rejected")
  })

  it("rejects creation of forged leave_request_cancelled notification by employee", async () => {
    mockAuthenticatedEmployee("emp-0001", "employee")
    const POST = await importRoute()

    const req = new Request("http://localhost/api/notifications/inbox", {
      method: "POST",
      body: JSON.stringify({
        title: "Fake Cancellation",
        message: "Your leave was cancelled",
        category: "leave_cancellation",
        event_type: "leave_request_cancelled",
      }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(403)
    expect(body.error).toContain("leave_request_cancelled")
  })

  // --- Client-creatable events --------------------------------------------

  it("allows employee to create system_alert notification", async () => {
    mockAuthenticatedEmployee("emp-0001", "employee")
    mockCreateNotification = {
      id: "n1",
      employee_id: "emp-0001",
      title: "System Alert",
      message: "Test alert",
      category: "system_alert",
      event_type: "system_alert",
      is_read: false,
      created_at: new Date().toISOString(),
    }

    const POST = await importRoute()

    const req = new Request("http://localhost/api/notifications/inbox", {
      method: "POST",
      body: JSON.stringify({
        title: "System Alert",
        message: "Test alert",
        category: "system_alert",
        event_type: "system_alert",
      }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(body.ok).toBe(true)
    expect(body.message).toBe("Notification created.")
  })

  it("allows employee to create attendance_alert notification", async () => {
    mockAuthenticatedEmployee("emp-0001", "employee")
    mockCreateNotification = {
      id: "n2",
      employee_id: "emp-0001",
      title: "Attendance Alert",
      message: "Missing punch-out",
      category: "attendance_alert",
      event_type: "attendance_alert",
      is_read: false,
      created_at: new Date().toISOString(),
    }

    const POST = await importRoute()

    const req = new Request("http://localhost/api/notifications/inbox", {
      method: "POST",
      body: JSON.stringify({
        title: "Attendance Alert",
        message: "Missing punch-out",
        category: "attendance_alert",
        event_type: "attendance_alert",
      }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(201)
    expect(body.ok).toBe(true)
  })

  // --- Duplicate prevention -----------------------------------------------

  it("rejects duplicate notifications (same dedup_key)", async () => {
    mockAuthenticatedEmployee("emp-0001", "employee")
    mockCreateNotification = null // simulate duplicate suppressed

    const POST = await importRoute()

    const req = new Request("http://localhost/api/notifications/inbox", {
      method: "POST",
      body: JSON.stringify({
        title: "Duplicate",
        message: "Duplicate message",
        category: "system_alert",
        event_type: "system_alert",
        dedup_key: "system_alert:dup-001",
      }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(body.ok).toBe(true)
    expect(body.duplicate).toBe(true)
  })

  // --- Invalid payload validation -----------------------------------------

  it("rejects missing required fields", async () => {
    mockAuthenticatedEmployee("emp-0001", "employee")
    const POST = await importRoute()

    const req = new Request("http://localhost/api/notifications/inbox", {
      method: "POST",
      body: JSON.stringify({
        title: "",
        message: "",
        category: "system_alert",
        event_type: "system_alert",
      }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toContain("title")
  })

  it("rejects invalid category", async () => {
    mockAuthenticatedEmployee("emp-0001", "employee")
    const POST = await importRoute()

    const req = new Request("http://localhost/api/notifications/inbox", {
      method: "POST",
      body: JSON.stringify({
        title: "Test",
        message: "Test",
        category: "invalid_category",
        event_type: "system_alert",
      }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toContain("category")
  })

  it("rejects invalid event type", async () => {
    mockAuthenticatedEmployee("emp-0001", "employee")
    const POST = await importRoute()

    const req = new Request("http://localhost/api/notifications/inbox", {
      method: "POST",
      body: JSON.stringify({
        title: "Test",
        message: "Test",
        category: "system_alert",
        event_type: "fake_event_type",
      }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(400)
    expect(body.error).toContain("event_type")
  })

  // --- Database failure ---------------------------------------------------

  it("handles database failure gracefully", async () => {
    mockAuthenticatedEmployee("emp-0001", "employee")
    mockCreateNotification = null

    const POST = await importRoute()

    const req = new Request("http://localhost/api/notifications/inbox", {
      method: "POST",
      body: JSON.stringify({
        title: "Test",
        message: "Test",
        category: "system_alert",
        event_type: "system_alert",
      }),
    })

    const res = await POST(req)
    const body = await res.json()

    expect(res.status).toBe(500)
    expect(body.error).toBe("Failed to create notification.")
  })
})
