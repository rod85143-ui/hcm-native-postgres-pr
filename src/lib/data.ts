/**
 * Data-access layer for the HCM staging shell.
 *
 * - Authenticated requests query Supabase through the user's RLS-scoped client.
 * - Bundled fixtures are available only in explicitly enabled local demo mode.
 *   Missing configuration or authentication never selects demo data.
 */
import {
  demoAttendance,
  demoAttendanceAdjustments,
  demoDepartments,
  demoDirectoryProfiles,
  demoDocuments,
  demoEmployees,
  demoHolidays,
  demoLeaveBalances,
  demoLeaveRequests,
  demoLeaveTypes,
  demoLocations,
} from "@/lib/demo-data"
import { getLiveSupabaseClient, getServerUser } from "@/lib/supabase/server"
import { isLocalDemoMode } from "@/lib/app-config"
import { getSessionEmployee } from "@/lib/session-employee"
import type {
  AttendanceDaily,
  AttendanceAdjustment,
  Department,
  DirectoryProfile as DirectoryProfileRow,
  Employee,
  EmployeeDocument,
  Holiday,
  LeaveBalance,
  LeaveRequest,
  LeaveType,
  Location,
} from "@/types/database.types"

export type DirectoryProfile = Omit<
  DirectoryProfileRow,
  "id" | "employee_code" | "full_name" | "title" | "work_email" | "employment_status"
> & {
  id: string
  employee_code: string
  full_name: string
  title: string
  work_email: string
  employment_status: NonNullable<DirectoryProfileRow["employment_status"]>
}

function normalizeDirectoryProfile(row: DirectoryProfileRow): DirectoryProfile | null {
  if (
    !row.id ||
    !row.employee_code ||
    !row.full_name ||
    !row.title ||
    !row.work_email ||
    !row.employment_status
  ) {
    return null
  }
  return {
    ...row,
    id: row.id,
    employee_code: row.employee_code,
    full_name: row.full_name,
    title: row.title,
    work_email: row.work_email,
    employment_status: row.employment_status,
  }
}

const demoDirectory = demoDirectoryProfiles
  .map(normalizeDirectoryProfile)
  .filter((profile): profile is DirectoryProfile => profile !== null)

export interface OrgNode {
  id: string
  label: string
  title: string
  department: string | null
  location: string | null
  avatar_url: string | null
  employment_status: string
  direct_reports: number
  children: OrgNode[]
}

export interface EmployeeDetail {
  employee: Employee
  department: Department | null
  location: Location | null
  manager: Pick<
    DirectoryProfile,
    "id" | "full_name" | "title" | "avatar_url"
  > | null
  /** False when the viewer may see the manager's name/title only (no profile link). */
  managerCanView: boolean
  reports: DirectoryProfile[]
  leaveBalances: (LeaveBalance & { leave_type_name: string })[]
  leaveRequests: (LeaveRequest & { leave_type_name: string })[]
  documents: EmployeeDocument[]
  holidays: Holiday[]
}

export interface LeaveRequestWithName extends LeaveRequest {
  employee_name: string
  leave_type_name: string
  employee_code: string | null
}

export interface LeaveBalanceWithName extends LeaveBalance {
  employee_name: string
  leave_type_name: string
  employee_code: string | null
}

export interface OrgIntegrityReport {
  totalEmployees: number
  roots: number
  circularLoops: number
  orphanManagerRefs: number
  inactiveManagersOfActiveStaff: number
}

export interface HrTasksData {
  integrity: OrgIntegrityReport
  pendingRequests: number
  dataMode: "supabase" | "demo"
}

export interface AttendanceRow extends AttendanceDaily {
  employee_name: string
  department: string | null
  employee_code: string | null
}

export interface AttendanceAdjustmentRow extends AttendanceAdjustment {
  employee_name: string
  department: string | null
  employee_code: string | null
}

export interface DashboardStats {
  totalEmployees: number
  activeEmployees: number
  onLeaveEmployees: number
  departments: number
  locations: number
  pendingLeaveRequests: number
  dataMode: "supabase" | "demo"
}

/** Directory id → profile lookup shared by the page queries.
 *
 * Module-level cache avoids redundant DB fetches within the same request
 * (e.g., getAttendance + getLeaveManagement both call directoryMap).
 * Cache expires after DIRECTORY_CACHE_TTL ms to allow data changes.
 */
const DIRECTORY_CACHE_TTL_MS = 300_000 // 5 minutes
let directoryCache: Map<string, DirectoryProfile> | null = null
let directoryCacheTs = 0

async function getCachedDirectory(
  supabase: NonNullable<Awaited<ReturnType<typeof getLiveSupabaseClient>>>,
): Promise<Map<string, DirectoryProfile>> {
  const now = Date.now()
  if (directoryCache && now - directoryCacheTs < DIRECTORY_CACHE_TTL_MS) {
    return directoryCache
  }
  const { data, error } = await supabase.from("directory_profiles").select("*")
  if (error) throw new Error(`directory_profiles: ${error.message}`)
  const profiles = (data ?? [])
    .map(normalizeDirectoryProfile)
    .filter((profile): profile is DirectoryProfile => profile !== null)
  directoryCache = new Map<string, DirectoryProfile>(profiles.map((profile) => [profile.id, profile]))
  directoryCacheTs = now
  return directoryCache
}

/** Directory id → profile lookup shared by the page queries. */
async function directoryMap(
  supabase: NonNullable<Awaited<ReturnType<typeof getLiveSupabaseClient>>>,
) {
  return getCachedDirectory(supabase)
}

function throwQueryError(
  error: { message: string } | null,
  context: string,
): void {
  if (error) throw new Error(`${context}: ${error.message}`)
}

function buildOrgTree(profiles: DirectoryProfile[]): OrgNode[] {
  const byId = new Map(profiles.map((p) => [p.id, p]))
  const counts = new Map<string, number>()
  for (const p of profiles) {
    if (p.manager_id) counts.set(p.manager_id, (counts.get(p.manager_id) ?? 0) + 1)
  }
  const toNode = (p: DirectoryProfile): OrgNode => ({
    id: p.id,
    label: p.full_name,
    title: p.title,
    department: p.department,
    location: p.location,
    avatar_url: p.avatar_url,
    employment_status: p.employment_status,
    direct_reports: counts.get(p.id) ?? 0,
    children: profiles
      .filter((c) => c.manager_id === p.id)
      .map(toNode),
  })
  return profiles.filter((p) => !p.manager_id || !byId.has(p.manager_id)).map(toNode)
}

/* ------------------------------------------------------------------ */
/* Visibility scope: who may see/decide whom (Tasks 2, 3, 5, 8).       */
/* Mirrors SQL: is_reporting_line (subtree), can_decide_for (decisions),*/
/* is_org_full_access (head/chief titles).                             */
/* ------------------------------------------------------------------ */

export interface VisibilityScope {
  viewerId: string | null
  viewerRole: string | null
  isHrAdmin: boolean
  /** HR/super admin, or Department Head / Chief by title: org-wide visibility. */
  fullAccess: boolean
  /** Self + all descendants (every directory id when fullAccess). */
  allowedIds: Set<string>
  /** Employees whose leave/attendance requests the viewer may decide. */
  decidableIds: Set<string>
}

const FULL_ACCESS_TITLE = /\b(head|chief)\b/i

function descendantsOf(rootId: string, profiles: DirectoryProfile[]): Set<string> {
  const children = new Map<string, string[]>()
  for (const p of profiles) {
    if (p.manager_id) {
      const list = children.get(p.manager_id) ?? []
      list.push(p.id)
      children.set(p.manager_id, list)
    }
  }
  const out = new Set<string>()
  const stack = [rootId]
  while (stack.length > 0) {
    const current = stack.pop() as string
    for (const child of children.get(current) ?? []) {
      if (!out.has(child)) {
        out.add(child)
        stack.push(child)
      }
    }
  }
  return out
}

export async function getVisibilityScope(): Promise<VisibilityScope> {
  const profiles = await getDirectory()
  const allIds = profiles.map((p) => p.id)
  const empty: VisibilityScope = {
    viewerId: null,
    viewerRole: null,
    isHrAdmin: false,
    fullAccess: false,
    allowedIds: new Set(),
    decidableIds: new Set(),
  }

  if (isLocalDemoMode()) {
    const viewer =
      profiles.find(
        (p) => p.work_email === "noor.shah@premiumbposolutions.com",
      ) ?? null
    if (!viewer) return empty
    const descendants = descendantsOf(viewer.id, profiles)
    return {
      viewerId: viewer.id,
      viewerRole: "manager",
      isHrAdmin: false,
      fullAccess: false,
      allowedIds: new Set([viewer.id, ...descendants]),
      decidableIds: descendants,
    }
  }

  const session = await getSessionEmployee()
  const viewerId = session.employeeId
  const viewerRole = session.role
  const isHrAdmin = viewerRole === "hr_admin" || viewerRole === "super_admin"
  if (!viewerId) return { ...empty, viewerRole, isHrAdmin }

  const viewerRow = profiles.find((p) => p.id === viewerId) ?? null
  const fullAccess =
    isHrAdmin ||
    (viewerRow ? FULL_ACCESS_TITLE.test(viewerRow.title ?? "") : false)
  const descendants = descendantsOf(viewerId, profiles)
  const allowedIds = fullAccess
    ? new Set(allIds)
    : new Set([viewerId, ...descendants])

  const decidableIds = new Set<string>()
  for (const id of descendants) {
    if (id !== viewerId) decidableIds.add(id)
  }
  if (isHrAdmin && session.supabase) {
    // HR may decide non-HR requesters; HR/super-admin requesters are decided
    // by their reporting head (chain), handled by `descendants` above.
    const { data: roleRows } = await session.supabase
      .from("user_roles")
      .select("employee_id, role")
    const privileged = new Set(
      (roleRows ?? [])
        .filter((r) => r.role === "hr_admin" || r.role === "super_admin")
        .map((r) => r.employee_id)
        .filter((id): id is string => Boolean(id)),
    )
    for (const p of profiles) {
      if (p.id !== viewerId && !privileged.has(p.id)) decidableIds.add(p.id)
    }
  }

  return { viewerId, viewerRole, isHrAdmin, fullAccess, allowedIds, decidableIds }
}

/* ------------------------------------------------------------------ */
/* Directory                                                           */
/* ------------------------------------------------------------------ */

export async function getDirectory(): Promise<DirectoryProfile[]> {
  const supabase = await getLiveSupabaseClient()
  if (supabase) {
    const { data, error } = await supabase
      .from("directory_profiles")
      .select("*")
      .order("full_name")
    if (error) throw new Error(`directory_profiles: ${error.message}`)
    return (data ?? [])
      .map(normalizeDirectoryProfile)
      .filter((profile): profile is DirectoryProfile => profile !== null)
  }
  return [...demoDirectory].sort((a, b) =>
    a.full_name.localeCompare(b.full_name),
  )
}

export async function getOrgTree(): Promise<OrgNode[]> {
  const profiles = await getDirectory()
  return buildOrgTree(profiles)
}

/* ------------------------------------------------------------------ */
/* ESS profile                                                         */
/* ------------------------------------------------------------------ */

export async function getEmployeeDetail(
  employeeId: string,
): Promise<EmployeeDetail | null> {
  const supabase = await getLiveSupabaseClient()

  if (supabase) {
    const { data: employee, error } = await supabase
      .from("employees")
      .select("*")
      .eq("id", employeeId)
      .maybeSingle()
    throwQueryError(error, "employees")
    if (!employee) return null

    const [
      departmentsResult,
      locationsResult,
      leaveTypesResult,
      balancesResult,
      requestsResult,
      documentsResult,
      holidaysResult,
    ] = await Promise.all([
      supabase.from("departments").select("*").eq("id", employee.department_id!),
      supabase.from("locations").select("*").eq("id", employee.location_id!),
      supabase.from("leave_types").select("*"),
      supabase.from("leave_balances").select("*").eq("employee_id", employeeId),
      supabase.from("leave_requests").select("*").eq("employee_id", employeeId).limit(50),
      supabase.from("employee_documents").select("*").eq("employee_id", employeeId).limit(50),
      supabase.from("holidays").select("*"),
    ])
    throwQueryError(departmentsResult.error, "departments")
    throwQueryError(locationsResult.error, "locations")
    throwQueryError(leaveTypesResult.error, "leave_types")
    throwQueryError(balancesResult.error, "leave_balances")
    throwQueryError(requestsResult.error, "leave_requests")
    throwQueryError(documentsResult.error, "employee_documents")
    throwQueryError(holidaysResult.error, "holidays")

    const directory = await getDirectory()
    const manager = employee.manager_id
      ? directory.find((d) => d.id === employee.manager_id) ?? null
      : null
    const reports = directory.filter((d) => d.manager_id === employeeId)
    const scope = await getVisibilityScope()
    const managerCanView =
      scope.fullAccess || (manager ? scope.allowedIds.has(manager.id) : false)

    const lt = new Map((leaveTypesResult.data ?? []).map((t) => [t.id, t]))

    return {
      employee,
      department: departmentsResult.data?.find((d) => d.id === employee.department_id) ?? null,
      location: locationsResult.data?.find((l) => l.id === employee.location_id) ?? null,
      manager: manager
        ? {
            id: manager.id,
            full_name: manager.full_name,
            title: manager.title,
            avatar_url: manager.avatar_url,
          }
        : null,
      managerCanView,
      reports,
      leaveBalances: (balancesResult.data ?? []).map((b) => ({
        ...b,
        leave_type_name: lt.get(b.leave_type_id)?.name ?? "Unknown",
      })),
      leaveRequests: (requestsResult.data ?? []).map((r) => ({
        ...r,
        leave_type_name: lt.get(r.leave_type_id)?.name ?? "Unknown",
      })),
      documents: documentsResult.data ?? [],
      holidays: holidaysResult.data ?? [],
    }
  }

  // Demo mode
  const employee = demoEmployees.find((e) => e.id === employeeId)
  if (!employee) return null
  const directory = demoDirectory
  const manager = employee.manager_id
    ? directory.find((d) => d.id === employee.manager_id) ?? null
    : null
  const scope = await getVisibilityScope()
  const managerCanView =
    scope.fullAccess || (manager ? scope.allowedIds.has(manager.id) : false)
  return {
    employee,
    department:
      demoDepartments.find((d) => d.id === employee.department_id) ?? null,
    location: demoLocations.find((l) => l.id === employee.location_id) ?? null,
    manager: manager
      ? {
          id: manager.id,
          full_name: manager.full_name,
          title: manager.title,
          avatar_url: manager.avatar_url,
        }
        : null,
    managerCanView,
    reports: directory.filter((d) => d.manager_id === employeeId),
    leaveBalances: demoLeaveBalances
      .filter((b) => b.employee_id === employeeId)
      .map((b) => ({
        ...b,
        leave_type_name:
          demoLeaveTypes.find((t) => t.id === b.leave_type_id)?.name ?? "Unknown",
      })),
    leaveRequests: demoLeaveRequests
      .filter((r) => r.employee_id === employeeId)
      .map((r) => ({
        ...r,
        leave_type_name:
          demoLeaveTypes.find((t) => t.id === r.leave_type_id)?.name ?? "Unknown",
      })),
    documents: demoDocuments.filter((d) => d.employee_id === employeeId),
    holidays: demoHolidays,
  }
}

/* ------------------------------------------------------------------ */
/* Dashboard                                                           */
/* ------------------------------------------------------------------ */

export async function getDashboardStats(): Promise<DashboardStats> {
  const supabase = await getLiveSupabaseClient()
  if (supabase) {
    const [directoryResult, pendingResult] = await Promise.all([
      supabase.from("directory_profiles").select("*"),
      supabase
        .from("leave_requests")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending"),
    ])
    throwQueryError(directoryResult.error, "directory_profiles")
    throwQueryError(pendingResult.error, "leave_requests pending count")
    const scope = await getVisibilityScope()
    const allProfiles = directoryResult.data ?? []
    const profiles = scope.fullAccess
      ? allProfiles
      : allProfiles.filter((p) => p.id != null && scope.allowedIds.has(p.id))
    return {
      totalEmployees: profiles.length,
      activeEmployees: profiles.filter((p) => p.employment_status === "active").length,
      onLeaveEmployees: profiles.filter((p) => p.employment_status === "on_leave").length,
      departments: new Set(profiles.map((p) => p.department_id)).size,
      locations: new Set(profiles.map((p) => p.location)).size,
      pendingLeaveRequests: pendingResult.count ?? 0,
      dataMode: "supabase",
    }
  }
  const scope = await getVisibilityScope()
  const visibleDemo = scope.fullAccess
    ? demoDirectory
    : demoDirectory.filter((p) => scope.allowedIds.has(p.id))
  return {
    totalEmployees: visibleDemo.length,
    activeEmployees: visibleDemo.filter(
      (p) => p.employment_status === "active",
    ).length,
    onLeaveEmployees: visibleDemo.filter(
      (p) => p.employment_status === "on_leave",
    ).length,
    departments: new Set(visibleDemo.map((p) => p.department_id)).size,
    locations: demoLocations.length,
    pendingLeaveRequests: demoLeaveRequests.filter((r) => r.status === "pending").length,
    dataMode: "demo",
  }
}

/** All leave types (used by the ESS leave widget). */
export async function getLeaveTypes(): Promise<LeaveType[]> {
  const supabase = await getLiveSupabaseClient()
  if (supabase) {
    const { data, error } = await supabase.from("leave_types").select("*").order("code")
    throwQueryError(error, "leave_types")
    return data ?? []
  }
  return demoLeaveTypes
}

/* ------------------------------------------------------------------ */
/* Attendance (attendance_daily under RLS: self + reporting line)     */
/* ------------------------------------------------------------------ */

export async function getAttendance(): Promise<AttendanceRow[]> {
  const supabase = await getLiveSupabaseClient()
  if (supabase) {
    const [{ data: rows, error }, directory] = await Promise.all([
      supabase
        .from("attendance_daily")
        .select("*")
        .order("work_date", { ascending: false })
        .limit(600),
      directoryMap(supabase),
    ])
    if (error) throw new Error(`attendance_daily: ${error.message}`)
    return (rows ?? []).map((r) => {
      const p = directory.get(r.employee_id)
      return {
        ...r,
        employee_name: p?.full_name ?? "Unknown employee",
        department: p?.department ?? null,
        employee_code: p?.employee_code ?? null,
      }
    })
  }
  const byId = new Map(demoDirectory.map((p) => [p.id, p]))
  return demoAttendance
    .map((r) => ({
      ...r,
      employee_name: byId.get(r.employee_id)?.full_name ?? "Unknown employee",
      department: byId.get(r.employee_id)?.department ?? null,
      employee_code: byId.get(r.employee_id)?.employee_code ?? null,
    }))
    .sort((a, b) => b.work_date.localeCompare(a.work_date))
}

/* ------------------------------------------------------------------ */
/* Leave management (requests, balances, holidays)                      */
/* ------------------------------------------------------------------ */

export interface LeaveManagementData {
  requests: LeaveRequestWithName[]
  balances: LeaveBalanceWithName[]
  holidays: Holiday[]
  leaveTypes: LeaveType[]
  dataMode: "supabase" | "demo"
}

export async function getLeaveManagement(): Promise<LeaveManagementData> {
  const supabase = await getLiveSupabaseClient()
  if (supabase) {
    const [req, bal, types, hol, directory] = await Promise.all([
      supabase
        .from("leave_requests")
        .select("*", { count: "exact" })
        .order("created_at", { ascending: false })
        .limit(50),
      supabase.from("leave_balances").select("*").limit(600),
      supabase.from("leave_types").select("*"),
      supabase.from("holidays").select("*").order("holiday_date"),
      directoryMap(supabase),
    ])
    throwQueryError(req.error, "leave_requests")
    throwQueryError(bal.error, "leave_balances")
    throwQueryError(types.error, "leave_types")
    throwQueryError(hol.error, "holidays")
    const lt = new Map((types.data ?? []).map((t) => [t.id, t]))
    return {
      requests: (req.data ?? []).map((r) => ({
        ...r,
        employee_name: directory.get(r.employee_id)?.full_name ?? "Unknown employee",
        leave_type_name: lt.get(r.leave_type_id)?.name ?? "Unknown",
        employee_code: directory.get(r.employee_id)?.employee_code ?? null,
      })),
      balances: (bal.data ?? []).map((b) => ({
        ...b,
        employee_name: directory.get(b.employee_id)?.full_name ?? "Unknown employee",
        leave_type_name: lt.get(b.leave_type_id)?.name ?? "Unknown",
        employee_code: directory.get(b.employee_id)?.employee_code ?? null,
      })),
      holidays: hol.data ?? [],
      leaveTypes: types.data ?? [],
      dataMode: "supabase",
    }
  }
  const byId = new Map(demoDirectory.map((p) => [p.id, p]))
  const nameOf = (id: string) => byId.get(id)?.full_name ?? "Unknown employee"
  const typeOf = (id: string) =>
    demoLeaveTypes.find((t) => t.id === id)?.name ?? "Unknown"
  return {
    requests: [...demoLeaveRequests]
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((r) => ({
        ...r,
        employee_name: nameOf(r.employee_id),
        leave_type_name: typeOf(r.leave_type_id),
        employee_code: byId.get(r.employee_id)?.employee_code ?? null,
      })),
    balances: demoLeaveBalances.map((b) => ({
      ...b,
      employee_name: nameOf(b.employee_id),
      leave_type_name: typeOf(b.leave_type_id),
      employee_code: byId.get(b.employee_id)?.employee_code ?? null,
    })),
    holidays: [...demoHolidays].sort((a, b) =>
      a.holiday_date.localeCompare(b.holiday_date),
    ),
    leaveTypes: demoLeaveTypes,
    dataMode: "demo",
  }
}

/* ------------------------------------------------------------------ */
/* HR tasks: audit trail + org integrity (HCM-T8/T9)                     */
/* ------------------------------------------------------------------ */

/** Hierarchy integrity computed the same way the recursive CTE does. */
function computeIntegrity(profiles: DirectoryProfile[]): OrgIntegrityReport {
  const byId = new Map(profiles.map((p) => [p.id, p]))
  let roots = 0
  let orphanManagerRefs = 0
  let inactiveManagers = 0
  for (const p of profiles) {
    const mgr = p.manager_id ? byId.get(p.manager_id) : undefined
    if (!p.manager_id || !mgr) {
      roots += 1
      if (p.manager_id) orphanManagerRefs += 1
    } else if (
      mgr.employment_status !== "active" &&
      p.employment_status !== "terminated"
    ) {
      inactiveManagers += 1
    }
  }
  // Detect circular reporting loops (flag each cycle once).
  const loopHeads = new Set<string>()
  for (const p of profiles) {
    const seen = new Set<string>()
    let cur: DirectoryProfile | undefined = p
    while (cur?.manager_id) {
      if (seen.has(cur.id)) {
        loopHeads.add(cur.id)
        break
      }
      seen.add(cur.id)
      cur = byId.get(cur.manager_id)
    }
  }
  return {
    totalEmployees: profiles.length,
    roots,
    circularLoops: loopHeads.size,
    orphanManagerRefs,
    inactiveManagersOfActiveStaff: inactiveManagers,
  }
}

export async function getHrTasks(): Promise<HrTasksData> {
  const supabase = await getLiveSupabaseClient()
  if (supabase) {
    const [directory, pending] = await Promise.all([
      directoryMap(supabase),
      supabase
        .from("leave_requests")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending"),
    ])
    throwQueryError(pending.error, "leave_requests pending count")
    return {
      integrity: computeIntegrity([...directory.values()]),
      pendingRequests: pending.count ?? 0,
      dataMode: "supabase",
    }
  }
  const integrity = computeIntegrity(demoDirectory)
  return {
    integrity,
    pendingRequests: demoLeaveRequests.filter((r) => r.status === "pending").length,
    dataMode: "demo",
  }
}

/* ------------------------------------------------------------------ */
/* Attendance regularisation approvals (attendance_adjustments)        */
/* ------------------------------------------------------------------ */

export interface AttendanceApprovalsData {
  rows: AttendanceAdjustmentRow[]
  dataMode: "supabase" | "demo"
}

export async function getAttendanceApprovals(): Promise<AttendanceApprovalsData> {
  const supabase = await getLiveSupabaseClient()
  if (supabase) {
    const [{ data: rows, error }, directory] = await Promise.all([
      supabase
        .from("attendance_adjustments")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(200),
      directoryMap(supabase),
    ])
    if (error) throw new Error(`attendance_adjustments: ${error.message}`)
    return {
      rows: (rows ?? []).map((r) => ({
        ...r,
        employee_name: directory.get(r.employee_id)?.full_name ?? "Unknown employee",
        department: directory.get(r.employee_id)?.department ?? null,
        employee_code: directory.get(r.employee_id)?.employee_code ?? null,
      })),
      dataMode: "supabase",
    }
  }
  const byId = new Map(demoDirectory.map((p) => [p.id, p]))
  return {
    rows: [...demoAttendanceAdjustments]
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((r) => ({
        ...r,
        employee_name: byId.get(r.employee_id)?.full_name ?? "Unknown employee",
        department: byId.get(r.employee_id)?.department ?? null,
        employee_code: byId.get(r.employee_id)?.employee_code ?? null,
      })),
    dataMode: "demo",
  }
}

/* ------------------------------------------------------------------ */
/* Dashboard analytics (interactive graphs + approvals inbox)          */
/* ------------------------------------------------------------------ */

export interface DashboardTrendPoint {
  date: string
  rate: number // attended % of non-leave records
}

export interface DashboardEvent {
  id: string
  kind: "leave" | "attendance"
  text: string
  time: string // ISO timestamp
  tone: "pending" | "approved" | "rejected" | "info"
}

export interface DashboardData {
  stats: DashboardStats
  userName: string | null
  employeeId: string | null
  trend: DashboardTrendPoint[]
  attendanceRows: AttendanceRow[]
  leaveRequests: LeaveRequestWithName[]
  leaveBalances: LeaveBalanceWithName[]
  attendanceRequests: AttendanceAdjustmentRow[]
  attendanceRate: number
  rateDelta: number
  newHiresThisYear: number
  deptMix: { label: string; value: number }[]
  statusMix: { label: string; value: number; color: string }[]
  pendingLeave: LeaveRequestWithName[]
  pendingAttendance: AttendanceAdjustmentRow[]
  upcomingHolidays: Holiday[]
  recentEvents: DashboardEvent[]
  /** Employee ids whose leave/attendance requests the viewer may decide (Task 8). */
  decidableIds: string[]
  /** Org-wide visibility (HR admin/super admin or Head/Chief title). */
  fullAccess: boolean
  viewerId: string | null
}

/** Attended = present / remote / late (planned on_leave excluded from base). */
const ATTENDED = new Set(["present", "remote", "late"])

function buildTrend(rows: { work_date: string; status: string | null }[]): DashboardTrendPoint[] {
  const byDate = new Map<string, { attended: number; base: number }>()
  for (const r of rows) {
    const s = r.status ?? "unknown"
    const bucket = byDate.get(r.work_date) ?? { attended: 0, base: 0 }
    if (s !== "on_leave") {
      bucket.base += 1
      if (ATTENDED.has(s)) bucket.attended += 1
    }
    byDate.set(r.work_date, bucket)
  }
  return [...byDate.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-10)
    .map(([date, { attended, base }]) => ({
      date,
      rate: base > 0 ? Math.round((attended / base) * 1000) / 10 : 0,
    }))
}

function fmtEventDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  })
}

export async function getDashboardData(): Promise<DashboardData> {
  const supabase = await getLiveSupabaseClient()
  if (supabase) {
    const scope = await getVisibilityScope()
    const [stats, directory, attendance, adjustments, requests, holidays, hires, sessionUser] = await Promise.all([
      getDashboardStats(),
      directoryMap(supabase),
      supabase
        .from("attendance_daily")
        .select("*")
        .order("work_date", { ascending: false })
        .limit(2000),
      getAttendanceApprovals(),
      getLeaveManagement(),
      supabase.from("holidays").select("*").order("holiday_date"),
      supabase.from("employees").select("id, first_name, hire_date"),
      getServerUser(),
    ])

    const profiles = [...directory.values()]
    const scopedProfiles = scope.fullAccess
      ? profiles
      : profiles.filter((p) => scope.allowedIds.has(p.id))
    throwQueryError(attendance.error, "attendance_daily")
    throwQueryError(holidays.error, "holidays")
    throwQueryError(hires.error, "employees")
    const attendanceRows: AttendanceRow[] = (attendance.data ?? []).map((r) => {
      const profile = directory.get(r.employee_id)
      return {
        ...r,
        employee_name: profile?.full_name ?? "Unknown employee",
        department: profile?.department ?? null,
        employee_code: profile?.employee_code ?? null,
      }
    })
    const trend = buildTrend(attendanceRows)
    const attendanceRate =
      trend.length > 0 ? trend[trend.length - 1].rate : 0
    const prevRate = trend.length > 1 ? trend[trend.length - 2].rate : attendanceRate

    // Department mix (scoped to the viewer's visible subtree)
    const deptCounts = new Map<string, number>()
    for (const p of scopedProfiles) {
      const key = p.department ?? "Unassigned"
      deptCounts.set(key, (deptCounts.get(key) ?? 0) + 1)
    }

    // Status mix across all visible attendance records
    const statusColors: Record<string, string> = {
      present: "#10b981",
      remote: "#0ea5e9",
      late: "#f59e0b",
      absent: "#f43f5e",
      on_leave: "#8b5cf6",
    }
    const statusCounts = new Map<string, number>()
    for (const r of attendanceRows) {
      const s = r.status ?? "unknown"
      statusCounts.set(s, (statusCounts.get(s) ?? 0) + 1)
    }

    const today = new Date().toISOString().slice(0, 10)
    const pendingLeave = requests.requests.filter((r) => r.status === "pending").slice(0, 8)
    const pendingAttendance = adjustments.rows.filter((r) => r.status === "pending").slice(0, 8)

    const events: DashboardEvent[] = [
      ...requests.requests.slice(0, 10).map((r) => ({
        id: `leave-${r.id}`,
        kind: "leave" as const,
        tone: (r.status === "approved" ? "approved" : r.status === "rejected" ? "rejected" : r.status === "pending" ? "pending" : "info") as DashboardEvent["tone"],
        text: `${r.employee_name} — ${r.leave_type_name}, ${fmtEventDate(r.start_date)} (${Number(r.days_requested)}d)`,
        time: (r.decided_at ?? r.created_at) as string,
      })),
      ...adjustments.rows.slice(0, 10).map((r) => ({
        id: `att-${r.id}`,
        kind: "attendance" as const,
        tone: (r.status === "approved" ? "approved" : r.status === "rejected" ? "rejected" : "pending") as DashboardEvent["tone"],
        text: `${r.employee_name} regularised ${fmtEventDate(r.work_date)} (${(r.current_status ?? "unknown").replace(/_/g, " ")} → ${r.requested_status.replace(/_/g, " ")})`,
        time: (r.decided_at ?? r.created_at) as string,
      })),
    ]
      .sort((a, b) => b.time.localeCompare(a.time))
      .slice(0, 6)

    const me = sessionUser?.email
      ? profiles.find((p) => p.work_email === sessionUser.email)
      : undefined
    const newHiresThisYear = (hires.data ?? []).filter(
      (e) => e.hire_date >= `${new Date().getFullYear()}-01-01`,
    ).length

    return {
      stats,
      userName: me ? me.full_name.split(" ")[0] : null,
      employeeId: me?.id ?? null,
      trend,
      attendanceRows,
      leaveRequests: requests.requests,
      leaveBalances: requests.balances,
      attendanceRequests: adjustments.rows,
      attendanceRate,
      rateDelta: Math.round((attendanceRate - prevRate) * 10) / 10,
      newHiresThisYear,
      deptMix: [...deptCounts.entries()]
        .map(([label, value]) => ({ label, value }))
        .sort((a, b) => b.value - a.value),
      statusMix: [...statusCounts.entries()]
        .filter(([s]) => statusColors[s])
        .sort((a, b) => b[1] - a[1])
        .map(([label, value]) => ({ label, value, color: statusColors[label] })),
      pendingLeave,
      pendingAttendance,
      upcomingHolidays: (holidays.data ?? [])
        .filter((h) => h.holiday_date >= today)
        .slice(0, 4),
      recentEvents: events,
      decidableIds: [...scope.decidableIds],
      fullAccess: scope.fullAccess,
      viewerId: scope.viewerId,
    }
  }

  // Demo mode — same derivations over the bundled fixture.
  const profiles = demoDirectory
  const scope = await getVisibilityScope()
  const scopedProfiles = scope.fullAccess
    ? profiles
    : profiles.filter((p) => scope.allowedIds.has(p.id))
  const byId = new Map(profiles.map((profile) => [profile.id, profile]))
  const nameOf = (id: string) => byId.get(id)?.full_name ?? "Unknown employee"
  const typeOf = (id: string) =>
    demoLeaveTypes.find((t) => t.id === id)?.name ?? "Unknown"
  const attendanceRows: AttendanceRow[] = demoAttendance.map((row) => ({
    ...row,
    employee_name: nameOf(row.employee_id),
    department: byId.get(row.employee_id)?.department ?? null,
    employee_code: byId.get(row.employee_id)?.employee_code ?? null,
  }))
  const leaveRequests: LeaveRequestWithName[] = demoLeaveRequests.map((row) => ({
    ...row,
    employee_name: nameOf(row.employee_id),
    leave_type_name: typeOf(row.leave_type_id),
    employee_code: byId.get(row.employee_id)?.employee_code ?? null,
  }))
  const leaveBalances: LeaveBalanceWithName[] = demoLeaveBalances.map((row) => ({
    ...row,
    employee_name: nameOf(row.employee_id),
    leave_type_name: typeOf(row.leave_type_id),
    employee_code: byId.get(row.employee_id)?.employee_code ?? null,
  }))
  const trend = buildTrend(attendanceRows)
  const attendanceRate = trend.length > 0 ? trend[trend.length - 1].rate : 0
  const prevRate = trend.length > 1 ? trend[trend.length - 2].rate : attendanceRate

  const deptCounts = new Map<string, number>()
  for (const p of scopedProfiles) {
    const key = p.department ?? "Unassigned"
    deptCounts.set(key, (deptCounts.get(key) ?? 0) + 1)
  }

  const statusColors: Record<string, string> = {
    present: "#10b981",
    remote: "#0ea5e9",
    late: "#f59e0b",
    absent: "#f43f5e",
    on_leave: "#8b5cf6",
  }
  const statusCounts = new Map<string, number>()
  for (const r of attendanceRows) {
    const s = r.status ?? "unknown"
    statusCounts.set(s, (statusCounts.get(s) ?? 0) + 1)
  }

  const pendingLeave = leaveRequests
    .filter((r) => r.status === "pending")
    .slice(0, 8)
  const attendanceRequests: AttendanceAdjustmentRow[] = demoAttendanceAdjustments.map((r) => ({
      ...r,
      employee_name: nameOf(r.employee_id),
      department: byId.get(r.employee_id)?.department ?? null,
      employee_code: byId.get(r.employee_id)?.employee_code ?? null,
    }))
  const pendingAttendance = attendanceRequests
    .filter((r) => r.status === "pending")
    .slice(0, 8)

  const events: DashboardEvent[] = [
    ...demoLeaveRequests.slice(0, 10).map((r) => ({
      id: `leave-${r.id}`,
      kind: "leave" as const,
      tone: (r.status === "approved" ? "approved" : r.status === "rejected" ? "rejected" : r.status === "pending" ? "pending" : "info") as DashboardEvent["tone"],
      text: `${nameOf(r.employee_id)} — ${typeOf(r.leave_type_id)}, ${fmtEventDate(r.start_date)} (${Number(r.days_requested)}d)`,
      time: (r.decided_at ?? r.created_at) as string,
    })),
    ...demoAttendanceAdjustments.slice(0, 10).map((r) => ({
      id: `att-${r.id}`,
      kind: "attendance" as const,
      tone: (r.status === "approved" ? "approved" : r.status === "rejected" ? "rejected" : "pending") as DashboardEvent["tone"],
      text: `${nameOf(r.employee_id)} regularised ${fmtEventDate(r.work_date)} (${(r.current_status ?? "unknown").replace(/_/g, " ")} → ${r.requested_status.replace(/_/g, " ")})`,
      time: (r.decided_at ?? r.created_at) as string,
    })),
  ]
    .sort((a, b) => b.time.localeCompare(a.time))
    .slice(0, 6)

  return {
    stats: {
      totalEmployees: scopedProfiles.length,
      activeEmployees: scopedProfiles.filter((p) => p.employment_status === "active").length,
      onLeaveEmployees: scopedProfiles.filter((p) => p.employment_status === "on_leave").length,
      departments: new Set(scopedProfiles.map((p) => p.department_id)).size,
      locations: new Set(scopedProfiles.map((p) => p.location)).size,
      pendingLeaveRequests: demoLeaveRequests.filter((r) => r.status === "pending").length,
      dataMode: "demo",
    },
    userName: "Noor Hassan",
    employeeId: profiles.find((profile) =>
      profile.work_email === "noor.shah@premiumbposolutions.com"
    )?.id ?? null,
    trend,
    attendanceRows,
    leaveRequests,
    leaveBalances,
    attendanceRequests,
    attendanceRate,
    rateDelta: Math.round((attendanceRate - prevRate) * 10) / 10,
    newHiresThisYear: demoEmployees.filter((e) => e.hire_date >= "2026-01-01").length,
    deptMix: [...deptCounts.entries()]
      .map(([label, value]) => ({ label, value }))
      .sort((a, b) => b.value - a.value),
    statusMix: [...statusCounts.entries()]
      .filter(([s]) => statusColors[s])
      .sort((a, b) => b[1] - a[1])
      .map(([label, value]) => ({ label, value, color: statusColors[label] })),
    pendingLeave,
    pendingAttendance,
    upcomingHolidays: [...demoHolidays]
      .sort((a, b) => a.holiday_date.localeCompare(b.holiday_date))
      .filter((h) => h.holiday_date >= "2026-12-12")
      .slice(0, 4),
    recentEvents: events,
    decidableIds: [...scope.decidableIds],
    fullAccess: scope.fullAccess,
    viewerId: scope.viewerId,
  }
}

/* ===========================================================================
   HCM-T15: Pagination helpers and MSS indexed query patterns.
   =========================================================================== */

export interface PaginatedResult<T> {
  data: T[]
  count: number
  page: number
  pageSize: number
  totalPages: number
  hasMore: boolean
}

export interface PaginationParams {
  page?: number
  pageSize?: number
}

export function paginate<T>(
  rows: T[],
  { page = 1, pageSize = 50 }: PaginationParams = {}
): PaginatedResult<T> {
  const total = rows.length
  const totalPages = Math.ceil(total / pageSize)
  const start = (page - 1) * pageSize
  const data = rows.slice(start, start + pageSize)
  return {
    data,
    count: total,
    page,
    pageSize,
    totalPages,
    hasMore: page < totalPages,
  }
}

/* ---------------------------------------------------------------------------
   Team Calendar queries (indexed via idx_attendance_daily_emp_date_status,
   idx_leave_requests_emp_date_status from migration 00030).
   -------------------------------------------------------------------------- */

export interface CalendarDay {
  date: string
  employee_id: string
  employee_name: string
  attendance_status: string | null
  leave_status: string | null
  is_holiday: boolean
  holiday_name: string | null
}

export async function getTeamCalendar(
  supabase: NonNullable<Awaited<ReturnType<typeof getLiveSupabaseClient>>>,
  scope: VisibilityScope,
  startDate: string,
  endDate: string,
): Promise<CalendarDay[]> {
  const allowed = scope.fullAccess
    ? undefined
    : [...scope.allowedIds]

  // Attendance rows in range, scoped by reporting line.
  const attendanceQuery = supabase
    .from("attendance_daily")
    .select("employee_id, work_date, status")
    .gte("work_date", startDate)
    .lte("work_date", endDate)
    .order("work_date", { ascending: true })
    .order("employee_id", { ascending: true })

  if (allowed) {
    attendanceQuery.in("employee_id", allowed)
  }

  const { data: attendance, error: attError } = await attendanceQuery

  if (attError) throw new Error(`attendance_daily: ${attError.message}`)

  // Leave requests overlapping the range, scoped by reporting line.
  const leaveQuery = supabase
    .from("leave_requests")
    .select("employee_id, start_date, end_date, status")
    .gte("end_date", startDate)
    .lte("start_date", endDate)
    .order("start_date", { ascending: true })

  if (allowed) {
    leaveQuery.in("employee_id", allowed)
  }

  const { data: leaveRequests, error: lrError } = await leaveQuery

  if (lrError) throw new Error(`leave_requests: ${lrError.message}`)

  // Holidays in range.
  const { data: holidays, error: hError } = await supabase
    .from("holidays")
    .select("holiday_date, name")
    .gte("holiday_date", startDate)
    .lte("holiday_date", endDate)
    .order("holiday_date", { ascending: true })

  if (hError) throw new Error(`holidays: ${hError.message}`)

  const holidayMap = new Map(
    (holidays ?? []).map((h) => [h.holiday_date, h.name])
  )

  // Directory for names.
  const directory = await directoryMap(supabase)

  // Build a set of (employee_id, date) -> attendance status.
  const attMap = new Map<string, string | null>()
  for (const r of attendance ?? []) {
    attMap.set(`${r.employee_id}|${r.work_date}`, r.status)
  }

  // Build leave status per (employee_id, date).
  const leaveMap = new Map<string, string | null>()
  for (const r of leaveRequests ?? []) {
    const start = new Date(r.start_date)
    const end = new Date(r.end_date)
    const cur = new Date(start)
    while (cur <= end) {
      const d = cur.toISOString().slice(0, 10)
      leaveMap.set(`${r.employee_id}|${d}`, r.status)
      cur.setDate(cur.getDate() + 1)
    }
  }

  // Generate calendar days for each employee in scope.
  const result: CalendarDay[] = []
  const start = new Date(startDate)
  const end = new Date(endDate)
  const cur = new Date(start)
  while (cur <= end) {
    const d = cur.toISOString().slice(0, 10)
    const isHoliday = holidayMap.has(d)
    const holidayName = holidayMap.get(d) ?? null

    for (const empId of allowed ?? []) {
      const profile = directory.get(empId)
      if (!profile) continue
      result.push({
        date: d,
        employee_id: empId,
        employee_name: profile.full_name,
        attendance_status: attMap.get(`${empId}|${d}`) ?? null,
        leave_status: leaveMap.get(`${empId}|${d}`) ?? null,
        is_holiday: isHoliday,
        holiday_name: holidayName,
      })
    }
    cur.setDate(cur.getDate() + 1)
  }

  return result.sort((a, b) => a.date.localeCompare(b.date) || a.employee_name.localeCompare(b.employee_name))
}

/* ---------------------------------------------------------------------------
   Holiday Calendar queries (indexed via idx_holidays_holiday_date from
   migration 00030).
   -------------------------------------------------------------------------- */

export async function getHolidayCalendar(
  supabase: NonNullable<Awaited<ReturnType<typeof getLiveSupabaseClient>>>,
  startDate: string,
  endDate: string
): Promise<Array<{ date: string; name: string; is_optional: boolean }>> {
  const { data, error } = await supabase
    .from("holidays")
    .select("holiday_date, name, is_optional")
    .gte("holiday_date", startDate)
    .lte("holiday_date", endDate)
    .order("holiday_date", { ascending: true })

  if (error) throw new Error(`holidays: ${error.message}`)

  return (data ?? []).map((h) => ({
    date: h.holiday_date,
    name: h.name,
    is_optional: h.is_optional,
  }))
}

/* ---------------------------------------------------------------------------
   Manager Approval Dashboard queries (indexed via
   idx_leave_requests_status_emp_created and
   idx_attendance_adjustments_status_emp_created from migration 00030).
   -------------------------------------------------------------------------- */

export interface PendingApproval {
  id: string
  employee_id: string
  employee_name: string
  employee_code: string
  type: "leave" | "attendance"
  title: string
  status: string
  created_at: string
  decided_by: string | null
  decided_at: string | null
}

export async function getPendingApprovals(
  supabase: NonNullable<Awaited<ReturnType<typeof getLiveSupabaseClient>>>,
  scope: VisibilityScope,
  params: PaginationParams = {}
): Promise<PaginatedResult<PendingApproval>> {
  const allowed = scope.fullAccess
    ? undefined
    : [...scope.allowedIds]

  // Leave requests pending decision.
  const { data: leaveRows, error: lrError } = await supabase
    .from("leave_requests")
    .select("id, employee_id, leave_type_id, start_date, end_date, status, created_at, decided_by, decided_at")
    .eq("status", "pending")
    .order("created_at", { ascending: true })

  if (lrError) throw new Error(`leave_requests: ${lrError.message}`)

  // Attendance adjustments pending decision.
  const { data: attRows, error: attError } = await supabase
    .from("attendance_adjustments")
    .select("id, employee_id, work_date, requested_status, status, created_at, decided_by, decided_at")
    .eq("status", "pending")
    .order("created_at", { ascending: true })

  if (attError) throw new Error(`attendance_adjustments: ${attError.message}`)

  // Directory for names/codes.
  const directory = await directoryMap(supabase)

  const items: PendingApproval[] = []

  for (const r of leaveRows ?? []) {
    if (allowed && !allowed.includes(r.employee_id)) continue
    const p = directory.get(r.employee_id)
    items.push({
      id: r.id,
      employee_id: r.employee_id,
      employee_name: p?.full_name ?? "Unknown employee",
      employee_code: p?.employee_code ?? "",
      type: "leave",
      title: `Leave: ${r.start_date} → ${r.end_date}`,
      status: r.status,
      created_at: r.created_at,
      decided_by: r.decided_by ?? null,
      decided_at: r.decided_at ?? null,
    })
  }

  for (const r of attRows ?? []) {
    if (allowed && !allowed.includes(r.employee_id)) continue
    const p = directory.get(r.employee_id)
    items.push({
      id: r.id,
      employee_id: r.employee_id,
      employee_name: p?.full_name ?? "Unknown employee",
      employee_code: p?.employee_code ?? "",
      type: "attendance",
      title: `Attendance: ${r.work_date}`,
      status: r.status,
      created_at: r.created_at,
      decided_by: r.decided_by ?? null,
      decided_at: r.decided_at ?? null,
    })
  }

  // Sort by created_at descending (newest first).
  items.sort((a, b) => b.created_at.localeCompare(a.created_at))

  return paginate(items, params)
}

/* ---------------------------------------------------------------------------
   Direct-report scoping helper.
   -------------------------------------------------------------------------- */

export async function getDirectReports(
  supabase: NonNullable<Awaited<ReturnType<typeof getLiveSupabaseClient>>>,
  managerId: string
): Promise<Array<{
  id: string
  employee_code: string
  full_name: string
  title: string
  department: string | null
  employment_status: string
}>> {
  const directory = await directoryMap(supabase)
  const reports = [...directory.values()].filter((p) => p.manager_id === managerId)
  return reports.map((p) => ({
    id: p.id,
    employee_code: p.employee_code,
    full_name: p.full_name,
    title: p.title,
    department: p.department,
    employment_status: p.employment_status,
  }))
}

/* ---------------------------------------------------------------------------
   Manager subtree scoping: all descendants (direct + indirect reports).
   -------------------------------------------------------------------------- */

export async function getManagerSubtree(
  supabase: NonNullable<Awaited<ReturnType<typeof getLiveSupabaseClient>>>,
  managerId: string
): Promise<string[]> {
  const directory = await directoryMap(supabase)
  const descendants = descendantsOf(managerId, [...directory.values()])
  return [...descendants]
}
