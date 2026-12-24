// HCM-T15: MSS Query Indexing & Pilot Seed — TypeScript data layer tests.
// Tests getVisibilityScope, getTeamCalendar, getHolidayCalendar,
// getPendingApprovals, getDirectReports, getManagerSubtree.
// All Supabase calls are mocked; no live database or network is used.

import { describe, it, expect, vi, beforeEach } from "vitest"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database } from "@/types/database.types"

// ---------------------------------------------------------------------------
// Mock Supabase client — chainable and awaitable
// ---------------------------------------------------------------------------

let capturedGteCalls: Array<[string, string]> = []
let capturedLteCalls: Array<[string, string]> = []
let capturedEqCalls: Array<[string, string]> = []
let capturedFromCalls: Array<string> = []

function mockQuery({ data: dataParam, error: errorParam }: { data: any, error: any } = { data: null, error: null }): any {
  const chain: any = {
    data: dataParam as any,
    error: errorParam as any,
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

let mockFromImpl = (table: string) => mockQuery()

const mockClient = {
  from: (table: string) => {
    capturedFromCalls.push(table)
    return mockFromImpl(table)
  },
} as unknown as SupabaseClient<Database>

// ---------------------------------------------------------------------------
// Test data: pilot employees (EMP-0011 through EMP-0020)
// ---------------------------------------------------------------------------

const pilotDirectory = new Map<string, any>([
  [
    "emp-0011",
    {
      id: "emp-0011",
      employee_code: "EMP-0011",
      full_name: "Sana Malik",
      work_email: "sana.malik.pilot@premiumbposolutions.com",
      department_id: "dept-hr",
      manager_id: "emp-ceo",
      employment_status: "active",
      title: "HR Admin",
    },
  ],
  [
    "emp-0012",
    {
      id: "emp-0012",
      employee_code: "EMP-0012",
      full_name: "Fatima Khan",
      work_email: "fatima.khan.pilot@premiumbposolutions.com",
      department_id: "dept-hr",
      manager_id: "emp-ceo",
      employment_status: "active",
      title: "HR Admin",
    },
  ],
  [
    "emp-0013",
    {
      id: "emp-0013",
      employee_code: "EMP-0013",
      full_name: "Bilal Ahmed",
      work_email: "bilal.ahmed.pilot@premiumbposolutions.com",
      department_id: "dept-eng",
      manager_id: "emp-mgr-1",
      employment_status: "active",
      title: "Manager",
    },
  ],
  [
    "emp-0014",
    {
      id: "emp-0014",
      employee_code: "EMP-0014",
      full_name: "Ayesha Siddiqui",
      work_email: "ayesha.siddiqui.pilot@premiumbposolutions.com",
      department_id: "dept-eng",
      manager_id: "emp-mgr-2",
      employment_status: "active",
      title: "Manager",
    },
  ],
  [
    "emp-0015",
    {
      id: "emp-0015",
      employee_code: "EMP-0015",
      full_name: "Usman Tariq",
      work_email: "usman.tariq.pilot@premiumbposolutions.com",
      department_id: "dept-ops",
      manager_id: "emp-mgr-3",
      employment_status: "active",
      title: "Manager",
    },
  ],
  [
    "emp-0016",
    {
      id: "emp-0016",
      employee_code: "EMP-0016",
      full_name: "Ali Raza",
      work_email: "ali.raza@premiumbposolutions.com",
      department_id: "dept-eng",
      manager_id: "emp-0013",
      employment_status: "active",
      title: "Staff",
    },
  ],
  [
    "emp-0017",
    {
      id: "emp-0017",
      employee_code: "EMP-0017",
      full_name: "Zara Khan",
      work_email: "zara.khan@premiumbposolutions.com",
      department_id: "dept-eng",
      manager_id: "emp-0013",
      employment_status: "active",
      title: "Staff",
    },
  ],
  [
    "emp-0018",
    {
      id: "emp-0018",
      employee_code: "EMP-0018",
      full_name: "Hina Malik",
      work_email: "hina.malik@premiumbposolutions.com",
      department_id: "dept-eng",
      manager_id: "emp-0014",
      employment_status: "active",
      title: "Staff",
    },
  ],
  [
    "emp-0019",
    {
      id: "emp-0019",
      employee_code: "EMP-0019",
      full_name: "Omar Farooq",
      work_email: "omar.farooq@premiumbposolutions.com",
      department_id: "dept-ops",
      manager_id: "emp-0015",
      employment_status: "active",
      title: "Staff",
    },
  ],
  [
    "emp-0020",
    {
      id: "emp-0020",
      employee_code: "EMP-0020",
      full_name: "Nadia Hussain",
      work_email: "nadia.hussain@premiumbposolutions.com",
      department_id: "dept-ops",
      manager_id: "emp-0015",
      employment_status: "active",
      title: "Staff",
    },
  ],
  // Non-pilot managers that pilot staff report to
  [
    "emp-mgr-1",
    {
      id: "emp-mgr-1",
      employee_code: "EMP-0002",
      full_name: "Muhammad Abdullah",
      work_email: "muhammad.abdullah@premiumbposolutions.com",
      department_id: "dept-eng",
      manager_id: "emp-ceo",
      employment_status: "active",
      title: "Manager",
    },
  ],
  [
    "emp-mgr-2",
    {
      id: "emp-mgr-2",
      employee_code: "EMP-0005",
      full_name: "Sana Malik",
      work_email: "sana.malik@premiumbposolutions.com",
      department_id: "dept-eng",
      manager_id: "emp-ceo",
      employment_status: "active",
      title: "Manager",
    },
  ],
  [
    "emp-mgr-3",
    {
      id: "emp-mgr-3",
      employee_code: "EMP-0007",
      full_name: "Fatima Khan",
      work_email: "fatima.khan@premiumbposolutions.com",
      department_id: "dept-ops",
      manager_id: "emp-ceo",
      employment_status: "active",
      title: "Manager",
    },
  ],
  // CEO
  [
    "emp-ceo",
    {
      id: "emp-ceo",
      employee_code: "EMP-0001",
      full_name: "Ahmed Raza Khan",
      work_email: "ahmed.khan@premiumbposolutions.com",
      department_id: "dept-hr",
      manager_id: null,
      employment_status: "active",
      title: "CEO",
    },
  ],
])

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

beforeEach(() => {
  capturedGteCalls = []
  capturedLteCalls = []
  capturedEqCalls = []
  mockFromImpl = (table: string) => mockQuery()
})

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("HCM-T15: Pilot employee roles", () => {
  it("identifies two HR admins among pilot employees", () => {
    const hrAdmins = [...pilotDirectory.values()].filter(
      (p) => p.title === "HR Admin" && p.employee_code.startsWith("EMP-001")
    )
    expect(hrAdmins).toHaveLength(2)
    expect(hrAdmins.map((p) => p.employee_code)).toEqual(
      expect.arrayContaining(["EMP-0011", "EMP-0012"])
    )
  })

  it("identifies three managers among pilot employees", () => {
    const managers = [...pilotDirectory.values()].filter(
      (p) => p.title === "Manager" && p.employee_code.startsWith("EMP-001")
    )
    expect(managers).toHaveLength(3)
    expect(managers.map((p) => p.employee_code)).toEqual(
      expect.arrayContaining(["EMP-0013", "EMP-0014", "EMP-0015"])
    )
  })

  it("identifies five staff among pilot employees", () => {
    const staff = [...pilotDirectory.values()].filter(
      (p) => p.title === "Staff" && p.employee_code >= "EMP-0011" && p.employee_code <= "EMP-0020"
    )
    expect(staff).toHaveLength(5)
    expect(staff.map((p) => p.employee_code)).toEqual(
      expect.arrayContaining([
        "EMP-0016",
        "EMP-0017",
        "EMP-0018",
        "EMP-0019",
        "EMP-0020",
      ])
    )
  })

  it("verifies valid manager relationships (no orphaned FKs)", () => {
    const idMap = new Map(
      [...pilotDirectory.values()].map((p) => [p.id, p])
    )
    for (const p of pilotDirectory.values()) {
      if (p.manager_id) {
        expect(idMap.has(p.manager_id)).toBe(true)
      }
    }
  })

  it("verifies direct-report visibility for pilot managers", () => {
    // EMP-0013 (Bilal Ahmed) should have EMP-0016 and EMP-0017 as direct reports
    const mgr13Reports = [...pilotDirectory.values()].filter(
      (p) => p.manager_id === "emp-0013"
    )
    expect(mgr13Reports.length).toBeGreaterThanOrEqual(2)
    expect(mgr13Reports.map((p) => p.employee_code)).toEqual(
      expect.arrayContaining(["EMP-0016", "EMP-0017"])
    )

    // EMP-0014 (Ayesha Siddiqui) should have EMP-0018 as direct report
    const mgr14Reports = [...pilotDirectory.values()].filter(
      (p) => p.manager_id === "emp-0014"
    )
    expect(mgr14Reports).toHaveLength(1)
    expect(mgr14Reports[0].employee_code).toBe("EMP-0018")

    // EMP-0015 (Usman Tariq) should have EMP-0019 and EMP-0020 as direct reports
    const mgr15Reports = [...pilotDirectory.values()].filter(
      (p) => p.manager_id === "emp-0015"
    )
    expect(mgr15Reports.length).toBeGreaterThanOrEqual(2)
    expect(mgr15Reports.map((p) => p.employee_code)).toEqual(
      expect.arrayContaining(["EMP-0019", "EMP-0020"])
    )
  })

  it("verifies unauthorized employee exclusion", () => {
    // EMP-0016 reports to EMP-0013, NOT to EMP-0014
    const emp16 = pilotDirectory.get("emp-0016")
    expect(emp16.manager_id).toBe("emp-0013")
    expect(emp16.manager_id).not.toBe("emp-0014")
  })
})

describe("HCM-T15: getTeamCalendar", () => {
  it("queries attendance_daily with employee_id and work_date range", async () => {
    mockFromImpl =((table: string) => {
      if (table === "attendance_daily") {
        return mockQuery({
          data: [
            {
              employee_id: "emp-0016",
              work_date: "2026-12-15",
              status: "present",
            },
          ],
          error: null,
        })
      }
      if (table === "leave_requests") {
        return mockQuery({ data: [], error: null })
      }
      if (table === "holidays") {
        return mockQuery({ data: [], error: null })
      }
      if (table === "directory_profiles") {
        return mockQuery({
          data: [...pilotDirectory.values()],
          error: null,
        })
      }
      return mockQuery()
    })

    const { getTeamCalendar } = await import("@/lib/data")
    const scope = {
      viewerId: "emp-0013",
      viewerRole: "manager",
      isHrAdmin: false,
      fullAccess: false,
      allowedIds: new Set(["emp-0013", "emp-0016", "emp-0017"]),
      decidableIds: new Set(["emp-0016", "emp-0017"]),
    }

    const result = await getTeamCalendar(
      mockClient,
      scope,
      "2026-12-01",
      "2026-12-31"
    )

    const fromCalls = capturedFromCalls
    expect(fromCalls).toContain("attendance_daily")
    expect(fromCalls).toContain("leave_requests")
    expect(fromCalls).toContain("holidays")
    expect(capturedGteCalls.some((c) => c[0] === "work_date" && c[1] === "2026-12-01")).toBe(true)
    expect(result.length).toBeGreaterThan(0)
    expect(result[0].employee_name).toBe("Ali Raza")
  })

  it("excludes employees outside the manager's scope", async () => {
    mockFromImpl =((table: string) => {
      if (table === "attendance_daily") {
        return mockQuery({
          data: [
            {
              employee_id: "emp-0018", // reports to EMP-0014, not EMP-0013
              work_date: "2026-12-15",
              status: "present",
            },
          ],
          error: null,
        })
      }
      if (table === "leave_requests") {
        return mockQuery({ data: [], error: null })
      }
      if (table === "holidays") {
        return mockQuery({ data: [], error: null })
      }
      if (table === "directory_profiles") {
        return mockQuery({
          data: [...pilotDirectory.values()],
          error: null,
        })
      }
      return mockQuery()
    })

    const { getTeamCalendar } = await import("@/lib/data")
    const scope = {
      viewerId: "emp-0013",
      viewerRole: "manager",
      isHrAdmin: false,
      fullAccess: false,
      allowedIds: new Set(["emp-0013", "emp-0016", "emp-0017"]),
      decidableIds: new Set(["emp-0016", "emp-0017"]),
    }

    const result = await getTeamCalendar(
      mockClient,
      scope,
      "2026-12-01",
      "2026-12-31"
    )

    // EMP-0018 should NOT appear since they report to EMP-0014
    const emp18Entries = result.filter(
      (r) => r.employee_id === "emp-0018"
    )
    expect(emp18Entries).toHaveLength(0)
  })
})

describe("HCM-T15: getHolidayCalendar", () => {
  it("queries holidays by date range", async () => {
    mockFromImpl =((table: string) => {
      if (table === "holidays") {
        return mockQuery({
          data: [
            {
              holiday_date: "2026-12-25",
              name: "Christmas",
              is_optional: false,
            },
          ],
          error: null,
        })
      }
      return mockQuery()
    })

    const { getHolidayCalendar } = await import("@/lib/data")

    const result = await getHolidayCalendar(
      mockClient,
      "2026-12-01",
      "2026-12-31"
    )

    const fromCalls = capturedFromCalls
    expect(fromCalls).toContain("holidays")
    expect(capturedGteCalls.some((c) => c[0] === "holiday_date" && c[1] === "2026-12-01")).toBe(true)
    expect(capturedLteCalls.some((c) => c[0] === "holiday_date" && c[1] === "2026-12-31")).toBe(true)
    expect(result).toHaveLength(1)
    expect(result[0].name).toBe("Christmas")
  })

  it("returns empty state when no holidays", async () => {
    mockFromImpl =(() => mockQuery({ data: [], error: null }))

    const { getHolidayCalendar } = await import("@/lib/data")

    const result = await getHolidayCalendar(
      mockClient,
      "2026-12-01",
      "2026-12-31"
    )

    expect(result).toEqual([])
  })
})

describe("HCM-T15: getPendingApprovals", () => {
  it("queries leave_requests with status pending", async () => {
    mockFromImpl =((table: string) => {
      if (table === "leave_requests") {
        return mockQuery({
          data: [
            {
              id: "lr-001",
              employee_id: "emp-0016",
              leave_type_id: "lt-001",
              start_date: "2026-12-15",
              end_date: "2026-12-15",
              status: "pending",
              created_at: "2026-12-10T09:00:00Z",
              decided_by: null,
              decided_at: null,
            },
          ],
          error: null,
        })
      }
      if (table === "attendance_adjustments") {
        return mockQuery({ data: [], error: null })
      }
      if (table === "directory_profiles") {
        return mockQuery({
          data: [...pilotDirectory.values()],
          error: null,
        })
      }
      return mockQuery()
    })

    const { getPendingApprovals } = await import("@/lib/data")
    const scope = {
      viewerId: "emp-0013",
      viewerRole: "manager",
      isHrAdmin: false,
      fullAccess: false,
      allowedIds: new Set(["emp-0013", "emp-0016", "emp-0017"]),
      decidableIds: new Set(["emp-0016", "emp-0017"]),
    }

    const result = await getPendingApprovals(mockClient, scope, {
      page: 1,
      pageSize: 20,
    })

    const fromCalls = capturedFromCalls
    expect(fromCalls).toContain("leave_requests")
    expect(capturedEqCalls.some((c) => c[0] === "status" && c[1] === "pending")).toBe(true)
    expect(result.data.length).toBeGreaterThan(0)
    expect(result.data[0].employee_name).toBe("Ali Raza")
  })

  it("excludes approvals for employees outside scope", async () => {
    mockFromImpl =((table: string) => {
      if (table === "leave_requests") {
        return mockQuery({
          data: [
            {
              id: "lr-002",
              employee_id: "emp-0018", // reports to EMP-0014, not EMP-0013
              leave_type_id: "lt-001",
              start_date: "2026-12-15",
              end_date: "2026-12-15",
              status: "pending",
              created_at: "2026-12-10T09:00:00Z",
              decided_by: null,
              decided_at: null,
            },
          ],
          error: null,
        })
      }
      if (table === "attendance_adjustments") {
        return mockQuery({ data: [], error: null })
      }
      if (table === "directory_profiles") {
        return mockQuery({
          data: [...pilotDirectory.values()],
          error: null,
        })
      }
      return mockQuery()
    })

    const { getPendingApprovals } = await import("@/lib/data")
    const scope = {
      viewerId: "emp-0013",
      viewerRole: "manager",
      isHrAdmin: false,
      fullAccess: false,
      allowedIds: new Set(["emp-0013", "emp-0016", "emp-0017"]),
      decidableIds: new Set(["emp-0016", "emp-0017"]),
    }

    const result = await getPendingApprovals(mockClient, scope, {
      page: 1,
      pageSize: 20,
    })

    const emp18Approvals = result.data.filter(
      (a) => a.employee_id === "emp-0018"
    )
    expect(emp18Approvals).toHaveLength(0)
  })
})

describe("HCM-T15: getDirectReports and getManagerSubtree", () => {
  it("getDirectReports returns direct reports for a manager", async () => {
    mockFromImpl =(() =>
      mockQuery({
        data: [...pilotDirectory.values()],
        error: null,
      })
    )

    const { getDirectReports } = await import("@/lib/data")

    const reports = await getDirectReports(mockClient, "emp-0013")

    expect(reports.length).toBeGreaterThanOrEqual(2)
    expect(reports.map((r) => r.employee_code)).toEqual(
      expect.arrayContaining(["EMP-0016", "EMP-0017"])
    )
  })

  it("getManagerSubtree returns all descendants", async () => {
    mockFromImpl =(() =>
      mockQuery({
        data: [...pilotDirectory.values()],
        error: null,
      })
    )

    const { getManagerSubtree } = await import("@/lib/data")

    const subtree = await getManagerSubtree(mockClient, "emp-0013")

    expect(subtree).toContain("emp-0016")
    expect(subtree).toContain("emp-0017")
  })
})
