/**
 * Data-access layer for the HCM platform.
 *
 * All queries run against native PostgreSQL via @/lib/db.
 * RLS session context (app.employee_id, app.user_role) is set by middleware.
 * Authenticated requests are scoped by RLS policies.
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
import { query, queryOne, execute, getClient, setSessionContext } from "@/lib/db"
import { getServerUser } from "@/lib/db"
import { getSessionEmployee } from "@/lib/session-employee"
import { isLocalDemoMode } from "@/lib/app-config"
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
  dataMode: "native" | "demo"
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
  dataMode: "native" | "demo"
}

const DIRECTORY_CACHE_TTL_MS = 300_000
let directoryCache: Map<string, DirectoryProfile> | null = null
let directoryCacheTs = 0

async function getCachedDirectory(): Promise<Map<string, DirectoryProfile>> {
  const now = Date.now()
  if (directoryCache && now - directoryCacheTs < DIRECTORY_CACHE_TTL_MS) {
    return directoryCache
  }
  const rows = await query<DirectoryProfileRow>("SELECT * FROM public.directory_profiles ORDER BY full_name")
  const profiles = rows.map(normalizeDirectoryProfile).filter((p): p is DirectoryProfile => p !== null)
  directoryCache = new Map<string, DirectoryProfile>(profiles.map((profile) => [profile.id, profile]))
  directoryCacheTs = now
  return directoryCache
}

async function directoryMap() {
  return getCachedDirectory()
}

function throwQueryError(error: { message: string } | null, context: string): void {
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

export interface VisibilityScope {
  viewerId: string | null
  viewerRole: string | null
  isHrAdmin: boolean
  fullAccess: boolean
  allowedIds: Set<string>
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
      profiles.find((p) => p.work_email === "noor.shah@premiumbposolutions.com") ?? null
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
  if (isHrAdmin) {
    const roleRows = await query<{ employee_id: string; role: string }>(
      `SELECT employee_id, role FROM public.user_roles WHERE role IN ('hr_admin', 'super_admin')`
    )
    const privileged = new Set(
      (roleRows ?? [])
        .map((r) => r.employee_id)
        .filter((id): id is string => Boolean(id)),
    )
    for (const p of profiles) {
      if (p.id !== viewerId && !privileged.has(p.id)) decidableIds.add(p.id)
    }
  }

  return { viewerId, viewerRole, isHrAdmin, fullAccess, allowedIds, decidableIds }
}

export async function getDirectory(): Promise<DirectoryProfile[]> {
  if (isLocalDemoMode()) {
    return [...demoDirectory].sort((a, b) => a.full_name.localeCompare(b.full_name))
  }
  const cache = await getCachedDirectory()
  return [...cache.values()].sort((a, b) => a.full_name.localeCompare(b.full_name))
}

export async function getOrgTree(): Promise<OrgNode[]> {
  const profiles = await getDirectory()
  return buildOrgTree(profiles)
}

export async function getEmployeeDetail(
  employeeId: string,
): Promise<EmployeeDetail | null> {
  if (isLocalDemoMode()) {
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
      department: demoDepartments.find((d) => d.id === employee.department_id) ?? null,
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
          leave_type_name: demoLeaveTypes.find((t) => t.id === b.leave_type_id)?.name ?? "Unknown",
        })),
      leaveRequests: demoLeaveRequests
        .filter((r) => r.employee_id === employeeId)
        .map((r) => ({
          ...r,
          leave_type_name: demoLeaveTypes.find((t) => t.id === r.leave_type_id)?.name ?? "Unknown",
        })),
      documents: demoDocuments.filter((d) => d.employee_id === employeeId),
      holidays: demoHolidays,
    }
  }

  const client = await getClient()
  try {
    await setSessionContext(client, null, null)

    const empRow = await queryOne<Employee>(
      `SELECT * FROM public.employees WHERE id = $1`,
      [employeeId]
    )
    if (!empRow) return null

    const [
      depts,
      locs,
      types,
      balances,
      requests,
      documents,
      holidays,
    ] = await Promise.all([
      client.query<Department>(`SELECT * FROM public.departments WHERE id = $1`, [empRow.department_id!]).then(r => r.rows),
      client.query<Location>(`SELECT * FROM public.locations WHERE id = $1`, [empRow.location_id!]).then(r => r.rows),
      client.query<LeaveType>(`SELECT * FROM public.leave_types ORDER BY code`),
      client.query<LeaveBalance>(`SELECT * FROM public.leave_balances WHERE employee_id = $1`, [employeeId]),
      client.query<LeaveRequest>(`SELECT * FROM public.leave_requests WHERE employee_id = $1 ORDER BY created_at DESC LIMIT 50`, [employeeId]),
      client.query<EmployeeDocument>(`SELECT * FROM public.employee_documents WHERE employee_id = $1 ORDER BY created_at DESC LIMIT 50`, [employeeId]),
      client.query<Holiday>(`SELECT * FROM public.holidays ORDER BY holiday_date`),
    ])

    const directory = await getDirectory()
    const manager = empRow.manager_id
      ? directory.find((d) => d.id === empRow.manager_id) ?? null
      : null
    const reports = directory.filter((d) => d.manager_id === employeeId)
    const scope = await getVisibilityScope()
    const managerCanView =
      scope.fullAccess || (manager ? scope.allowedIds.has(manager.id) : false)

    const lt = new Map(((types?.rows ?? []) as LeaveType[]).map((t) => [t.id, t]))

    return {
      employee: empRow,
      department: depts.find((d) => d.id === empRow.department_id) ?? null,
      location: locs.find((l) => l.id === empRow.location_id) ?? null,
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
      leaveBalances: (balances?.rows ?? []).map((b) => ({
        ...b,
        leave_type_name: lt.get(b.leave_type_id)?.name ?? "Unknown",
      })) as any,
      leaveRequests: (requests?.rows ?? []).map((r) => ({
        ...r,
        leave_type_name: lt.get(r.leave_type_id)?.name ?? "Unknown",
      })) as any,
      documents: (documents?.rows ?? []) as EmployeeDocument[],
      holidays: (holidays?.rows ?? []) as Holiday[],
    }
  } finally {
    client.release()
  }
}

export async function getDashboardStats(): Promise<DashboardStats> {
  if (isLocalDemoMode()) {
    const scope = await getVisibilityScope()
    const visibleDemo = scope.fullAccess
      ? demoDirectory
      : demoDirectory.filter((p) => scope.allowedIds.has(p.id))
    return {
      totalEmployees: visibleDemo.length,
      activeEmployees: visibleDemo.filter((p) => p.employment_status === "active").length,
      onLeaveEmployees: visibleDemo.filter((p) => p.employment_status === "on_leave").length,
      departments: new Set(visibleDemo.map((p) => p.department_id)).size,
      locations: demoLocations.length,
      pendingLeaveRequests: demoLeaveRequests.filter((r) => r.status === "pending").length,
      dataMode: "demo",
    }
  }

  const [directoryResult, pendingResult] = await Promise.all([
    query<DirectoryProfileRow>("SELECT * FROM public.directory_profiles"),
    queryOne<{ count: string }>(
      `SELECT count(*) AS count FROM public.leave_requests WHERE status = 'pending'`
    ),
  ])
  const scope = await getVisibilityScope()
  const allProfiles = directoryResult.map(normalizeDirectoryProfile).filter((p): p is DirectoryProfile => p !== null)
  const profiles = scope.fullAccess
    ? allProfiles
    : allProfiles.filter((p) => p.id != null && scope.allowedIds.has(p.id))
  return {
    totalEmployees: profiles.length,
    activeEmployees: profiles.filter((p) => p.employment_status === "active").length,
    onLeaveEmployees: profiles.filter((p) => p.employment_status === "on_leave").length,
    departments: new Set(profiles.map((p) => p.department_id)).size,
    locations: new Set(profiles.map((p) => p.location)).size,
    pendingLeaveRequests: parseInt(pendingResult?.count ?? "0", 10),
    dataMode: "native",
  }
}

export async function getLeaveTypes(): Promise<LeaveType[]> {
  if (isLocalDemoMode()) return demoLeaveTypes
  return query<LeaveType>("SELECT * FROM public.leave_types ORDER BY code")
}

export async function getAttendance(): Promise<AttendanceRow[]> {
  if (isLocalDemoMode()) {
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

  const [rows, directory] = await Promise.all([
    query<AttendanceDaily>(
      `SELECT * FROM public.attendance_daily ORDER BY work_date DESC LIMIT 600`
    ),
    directoryMap(),
  ])
  return rows.map((r) => {
    const p = directory.get(r.employee_id)
    return {
      ...r,
      employee_name: p?.full_name ?? "Unknown employee",
      department: p?.department ?? null,
      employee_code: p?.employee_code ?? null,
    }
  })
}

export interface LeaveManagementData {
  requests: LeaveRequestWithName[]
  balances: LeaveBalanceWithName[]
  holidays: Holiday[]
  leaveTypes: LeaveType[]
  dataMode: "native" | "demo"
}

export async function getLeaveManagement(): Promise<LeaveManagementData> {
  if (isLocalDemoMode()) {
    const byId = new Map(demoDirectory.map((p) => [p.id, p]))
    const nameOf = (id: string) => byId.get(id)?.full_name ?? "Unknown employee"
    const typeOf = (id: string) => demoLeaveTypes.find((t) => t.id === id)?.name ?? "Unknown"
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
      holidays: [...demoHolidays].sort((a, b) => a.holiday_date.localeCompare(b.holiday_date)),
      leaveTypes: demoLeaveTypes,
      dataMode: "demo",
    }
  }

  const [req, bal, types, hol, directory] = await Promise.all([
    query<LeaveRequest>(
      `SELECT * FROM public.leave_requests ORDER BY created_at DESC LIMIT 50`
    ),
    query<LeaveBalance>("SELECT * FROM public.leave_balances LIMIT 600"),
    query<LeaveType>("SELECT * FROM public.leave_types"),
    query<Holiday>("SELECT * FROM public.holidays ORDER BY holiday_date"),
    directoryMap(),
  ])
  const lt = new Map((types ?? []).map((t) => [t.id, t]))
  return {
    requests: (req ?? []).map((r) => ({
      ...r,
      employee_name: directory.get(r.employee_id)?.full_name ?? "Unknown employee",
      leave_type_name: lt.get(r.leave_type_id)?.name ?? "Unknown",
      employee_code: directory.get(r.employee_id)?.employee_code ?? null,
    })),
    balances: (bal ?? []).map((b) => ({
      ...b,
      employee_name: directory.get(b.employee_id)?.full_name ?? "Unknown employee",
      leave_type_name: lt.get(b.leave_type_id)?.name ?? "Unknown",
      employee_code: directory.get(b.employee_id)?.employee_code ?? null,
    })),
    holidays: hol ?? [],
    leaveTypes: types ?? [],
    dataMode: "native",
  }
}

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
  if (isLocalDemoMode()) {
    const integrity = computeIntegrity(demoDirectory)
    return {
      integrity,
      pendingRequests: demoLeaveRequests.filter((r) => r.status === "pending").length,
      dataMode: "demo",
    }
  }

  const [directory, pending] = await Promise.all([
    directoryMap(),
    queryOne<{ count: string }>(
      `SELECT count(*) AS count FROM public.leave_requests WHERE status = 'pending'`
    ),
  ])
  return {
    integrity: computeIntegrity([...directory.values()]),
    pendingRequests: parseInt(pending?.count ?? "0", 10),
    dataMode: "native",
  }
}

export interface AttendanceApprovalsData {
  rows: AttendanceAdjustmentRow[]
  dataMode: "native" | "demo"
}

export async function getAttendanceApprovals(): Promise<AttendanceApprovalsData> {
  if (isLocalDemoMode()) {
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

  const [rows, directory] = await Promise.all([
    query<AttendanceAdjustment>(
      `SELECT * FROM public.attendance_adjustments ORDER BY created_at DESC LIMIT 200`
    ),
    directoryMap(),
  ])
  return {
    rows: (rows ?? []).map((r) => ({
      ...r,
      employee_name: directory.get(r.employee_id)?.full_name ?? "Unknown employee",
      department: directory.get(r.employee_id)?.department ?? null,
      employee_code: directory.get(r.employee_id)?.employee_code ?? null,
    })),
    dataMode: "native",
  }
}

export interface DashboardTrendPoint {
  date: string
  rate: number
}

export interface DashboardEvent {
  id: string
  kind: "leave" | "attendance"
  text: string
  time: string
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
  decidableIds: string[]
  fullAccess: boolean
  viewerId: string | null
}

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
  if (isLocalDemoMode()) {
    const profiles = demoDirectory
    const scope = await getVisibilityScope()
    const scopedProfiles = scope.fullAccess
      ? profiles
      : profiles.filter((p) => scope.allowedIds.has(p.id))
    const byId = new Map(profiles.map((profile) => [profile.id, profile]))
    const nameOf = (id: string) => byId.get(id)?.full_name ?? "Unknown employee"
    const typeOf = (id: string) => demoLeaveTypes.find((t) => t.id === id)?.name ?? "Unknown"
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

    const pendingLeave = leaveRequests.filter((r) => r.status === "pending").slice(0, 8)
    const attendanceRequests: AttendanceAdjustmentRow[] = demoAttendanceAdjustments.map((r) => ({
      ...r,
      employee_name: nameOf(r.employee_id),
      department: byId.get(r.employee_id)?.department ?? null,
      employee_code: byId.get(r.employee_id)?.employee_code ?? null,
    }))
    const pendingAttendance = attendanceRequests.filter((r) => r.status === "pending").slice(0, 8)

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
        .map(([label, value]) => ({ label, value, color: statusColors[label] ?? "#6b7280" })),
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

  const scope = await getVisibilityScope()
  const [stats, directory, attendance, adjustments, requests, holidays, hires, sessionUser] = await Promise.all([
    getDashboardStats(),
    directoryMap(),
    query<AttendanceDaily>(
      `SELECT * FROM public.attendance_daily ORDER BY work_date DESC LIMIT 2000`
    ),
    getAttendanceApprovals(),
    getLeaveManagement(),
    query<Holiday>("SELECT * FROM public.holidays ORDER BY holiday_date"),
    query<{ id: string; first_name: string; hire_date: string }>(
      `SELECT id, first_name, hire_date FROM public.employees`
    ),
    getServerUser(),
  ])

  const profiles = [...directory.values()]
  const scopedProfiles = scope.fullAccess
    ? profiles
    : profiles.filter((p) => scope.allowedIds.has(p.id))
  const attendanceRows: AttendanceRow[] = attendance.map((r) => {
    const profile = directory.get(r.employee_id)
    return {
      ...r,
      employee_name: profile?.full_name ?? "Unknown employee",
      department: profile?.department ?? null,
      employee_code: profile?.employee_code ?? null,
    }
  })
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
  const newHiresThisYear = (hires ?? []).filter(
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
      .map(([label, value]) => ({ label, value, color: statusColors[label] ?? "#6b7280" })),
    pendingLeave,
    pendingAttendance,
    upcomingHolidays: (holidays ?? [])
      .filter((h) => h.holiday_date >= today)
      .slice(0, 4),
    recentEvents: events,
    decidableIds: [...scope.decidableIds],
    fullAccess: scope.fullAccess,
    viewerId: scope.viewerId,
  }
}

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
  scope: VisibilityScope,
  startDate: string,
  endDate: string,
): Promise<CalendarDay[]> {
  if (isLocalDemoMode()) return []

  const allowed = scope.fullAccess
    ? undefined
    : [...scope.allowedIds]

  const attendanceRows = await query<AttendanceDaily>(
    `SELECT employee_id, work_date, status FROM public.attendance_daily
     WHERE work_date >= $1 AND work_date <= $2
     ORDER BY work_date ASC, employee_id ASC`,
    [startDate, endDate]
  )

  const leaveRows = await query<LeaveRequest>(
    `SELECT employee_id, start_date, end_date, status FROM public.leave_requests
     WHERE end_date >= $1 AND start_date <= $2
     ORDER BY start_date ASC`,
    [startDate, endDate]
  )

  const holidays = await query<Holiday>(
    `SELECT holiday_date, name FROM public.holidays
     WHERE holiday_date >= $1 AND holiday_date <= $2
     ORDER BY holiday_date ASC`,
    [startDate, endDate]
  )

  const holidayMap = new Map((holidays ?? []).map((h) => [h.holiday_date, h.name]))

  const attMap = new Map<string, string | null>()
  for (const r of attendanceRows ?? []) {
    attMap.set(`${r.employee_id}|${r.work_date}`, r.status)
  }

  const leaveMap = new Map<string, string | null>()
  for (const r of leaveRows ?? []) {
    const start = new Date(r.start_date)
    const end = new Date(r.end_date)
    const cur = new Date(start)
    while (cur <= end) {
      const d = cur.toISOString().slice(0, 10)
      leaveMap.set(`${r.employee_id}|${d}`, r.status)
      cur.setDate(cur.getDate() + 1)
    }
  }

  const directory = await directoryMap()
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

export async function getHolidayCalendar(
  startDate: string,
  endDate: string,
): Promise<Array<{ date: string; name: string; is_optional: boolean }>> {
  if (isLocalDemoMode()) return []

  const rows = await query<Holiday>(
    `SELECT holiday_date, name, is_optional FROM public.holidays
     WHERE holiday_date >= $1 AND holiday_date <= $2
     ORDER BY holiday_date ASC`,
    [startDate, endDate]
  )
  return (rows ?? []).map((h) => ({
    date: h.holiday_date,
    name: h.name,
    is_optional: h.is_optional,
  }))
}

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
  scope: VisibilityScope,
  params: PaginationParams = {}
): Promise<PaginatedResult<PendingApproval>> {
  if (isLocalDemoMode()) {
    const items: PendingApproval[] = []
    for (const r of demoLeaveRequests) {
      if (r.status !== "pending") continue
      const p = demoDirectory.find((d) => d.id === r.employee_id)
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
    for (const r of demoAttendanceAdjustments) {
      if (r.status !== "pending") continue
      const p = demoDirectory.find((d) => d.id === r.employee_id)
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
    items.sort((a, b) => b.created_at.localeCompare(a.created_at))
    return paginate(items, params)
  }

  const allowed = scope.fullAccess
    ? undefined
    : [...scope.allowedIds]

  const leaveRows = await query<LeaveRequest>(
    `SELECT id, employee_id, leave_type_id, start_date, end_date, status, created_at, decided_by, decided_at
     FROM public.leave_requests
     WHERE status = 'pending'
     ORDER BY created_at ASC`
  )
  const attRows = await query<AttendanceAdjustment>(
    `SELECT id, employee_id, work_date, requested_status, status, created_at, decided_by, decided_at
     FROM public.attendance_adjustments
     WHERE status = 'pending'
     ORDER BY created_at ASC`
  )
  const directory = await directoryMap()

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

  items.sort((a, b) => b.created_at.localeCompare(a.created_at))
  return paginate(items, params)
}

export async function getDirectReports(
  managerId: string
): Promise<Array<{
  id: string
  employee_code: string
  full_name: string
  title: string
  department: string | null
  employment_status: string
}>> {
  if (isLocalDemoMode()) {
    const directory = demoDirectory
    const reports = [...directory].filter((p) => p.manager_id === managerId)
    return reports.map((p) => ({
      id: p.id,
      employee_code: p.employee_code,
      full_name: p.full_name,
      title: p.title,
      department: p.department,
      employment_status: p.employment_status,
    }))
  }

  const directory = await directoryMap()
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

export async function getManagerSubtree(
  managerId: string
): Promise<string[]> {
  if (isLocalDemoMode()) {
    const directory = demoDirectory
    const descendants = descendantsOf(managerId, directory)
    return [...descendants]
  }

  const directory = await directoryMap()
  const descendants = descendantsOf(managerId, [...directory.values()])
  return [...descendants]
}