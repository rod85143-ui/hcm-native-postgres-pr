/**
 * Demo fixture data — mirrors native Postgres seed (HCM-T5).
 *
 * Used ONLY when native Postgres environment variables are not configured, so the
 * staging shell renders the Directory / Org Chart / ESS screens out of the box
 * with the exact same shapes as the generated types. When env vars are set,
 * `src/lib/data.ts` reads live Postgres instead.
 */
import type {
  AttendanceAdjustment,
  AttendanceDaily,
  AuditLog,
  Department,
  DirectoryProfile,
  Employee,
  EmployeeDocument,
  Holiday,
  LeaveBalance,
  LeaveRequest,
  LeaveType,
  Location,
} from "@/types/database.types"

// Deterministic fixture UUIDs (also used in native Postgres seed).
const LOC = {
  khi: "11111111-1111-4111-8111-111111111111",
}
const DEP = {
  exec: "33333333-3333-4333-8333-333333333333",
  rev: "44444444-4444-4444-8444-444444444444",
  ppl: "55555555-5555-4555-8555-555555555555",
  fin: "66666666-6666-4666-8666-666666666666",
}
const EMP = {
  khan: "aaaa0001-0000-4000-8000-000000000001",
  abdullah: "aaaa0002-0000-4000-8000-000000000002",
  noor: "aaaa0003-0000-4000-8000-000000000003",
  ayesha: "aaaa0004-0000-4000-8000-000000000004",
  sana: "aaaa0005-0000-4000-8000-000000000005",
  bilal: "aaaa0006-0000-4000-8000-000000000006",
  fatima: "aaaa0007-0000-4000-8000-000000000007",
  usman: "aaaa0008-0000-4000-8000-000000000008",
}
const LT = {
  al: "bbbb0001-0000-4000-8000-000000000001",
  sl: "bbbb0002-0000-4000-8000-000000000002",
  cl: "bbbb0003-0000-4000-8000-000000000003",
  ul: "bbbb0004-0000-4000-8000-000000000004",
}

export const demoLocations: Location[] = [
  { id: LOC.khi, code: "KHI-HQ", name: "Karachi Head Office", city: "Karachi", country: "Pakistan", is_active: true, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
]

export const demoDepartments: Department[] = [
  { id: DEP.exec, code: "EXEC", name: "Executive", parent_id: null, location_id: LOC.khi, head_employee_id: EMP.khan, is_active: true, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
  { id: DEP.rev, code: "REVOPS", name: "AI & Revenue Operations", parent_id: DEP.exec, location_id: LOC.khi, head_employee_id: EMP.abdullah, is_active: true, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
  { id: DEP.ppl, code: "PPL", name: "People & Culture", parent_id: DEP.exec, location_id: LOC.khi, head_employee_id: EMP.sana, is_active: true, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
  { id: DEP.fin, code: "FIN", name: "Finance", parent_id: DEP.exec, location_id: LOC.khi, head_employee_id: EMP.fatima, is_active: true, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
]

export const demoEmployees: Employee[] = [
  {
    id: EMP.khan, employee_code: "EMP-0001", first_name: "Ahmed", last_name: "Raza Khan",
    work_email: "ahmed.khan@premiumbposolutions.com", personal_email: null, phone: "+92 300 1110001",
    title: "Chief Executive Officer", department_id: DEP.exec, manager_id: null, location_id: LOC.khi,
    employment_status: "active", hire_date: "2019-01-15", termination_date: null,
    date_of_birth: "1978-04-02", avatar_url: null,
    created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z",
  },
  {
    id: EMP.abdullah, employee_code: "EMP-0002", first_name: "Muhammad", last_name: "Abdullah",
    work_email: "muhammad.abdullah@premiumbposolutions.com", personal_email: null, phone: "+92 300 1110002",
    title: "Head of AI & Revenue Operations", department_id: DEP.rev, manager_id: EMP.khan, location_id: LOC.khi,
    employment_status: "active", hire_date: "2020-03-01", termination_date: null,
    date_of_birth: "1986-09-12", avatar_url: null,
    created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z",
  },
  {
    id: EMP.noor, employee_code: "EMP-0003", first_name: "Noor Hassan", last_name: "Shah",
    work_email: "noor.shah@premiumbposolutions.com", personal_email: null, phone: "+92 300 1110003",
    title: "Data & Analytics Engineer", department_id: DEP.rev, manager_id: EMP.abdullah, location_id: LOC.khi,
    employment_status: "active", hire_date: "2024-06-10", termination_date: null,
    date_of_birth: "1995-02-20", avatar_url: null,
    created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z",
  },
  {
    id: EMP.ayesha, employee_code: "EMP-0004", first_name: "Ayesha", last_name: "Siddiqui",
    work_email: "ayesha.siddiqui@premiumbposolutions.com", personal_email: null, phone: "+92 300 1110004",
    title: "AI Solutions Architect", department_id: DEP.rev, manager_id: EMP.abdullah, location_id: LOC.khi,
    employment_status: "active", hire_date: "2023-02-01", termination_date: null,
    date_of_birth: "1991-11-08", avatar_url: null,
    created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z",
  },
  {
    id: EMP.sana, employee_code: "EMP-0005", first_name: "Sana", last_name: "Malik",
    work_email: "sana.malik@premiumbposolutions.com", personal_email: null, phone: "+92 300 1110005",
    title: "Head of People & Culture", department_id: DEP.ppl, manager_id: EMP.khan, location_id: LOC.khi,
    employment_status: "active", hire_date: "2021-08-16", termination_date: null,
    date_of_birth: "1988-07-25", avatar_url: null,
    created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z",
  },
  {
    id: EMP.bilal, employee_code: "EMP-0006", first_name: "Bilal", last_name: "Ahmed",
    work_email: "bilal.ahmed@premiumbposolutions.com", personal_email: null, phone: "+92 300 1110006",
    title: "HR Business Partner", department_id: DEP.ppl, manager_id: EMP.sana, location_id: LOC.khi,
    employment_status: "active", hire_date: "2024-01-08", termination_date: null,
    date_of_birth: "1993-05-14", avatar_url: null,
    created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z",
  },
  {
    id: EMP.fatima, employee_code: "EMP-0007", first_name: "Fatima", last_name: "Khan",
    work_email: "fatima.khan@premiumbposolutions.com", personal_email: null, phone: "+92 300 1110007",
    title: "Payroll & Finance Specialist", department_id: DEP.fin, manager_id: EMP.sana, location_id: LOC.khi,
    employment_status: "active", hire_date: "2022-10-03", termination_date: null,
    date_of_birth: "1994-12-01", avatar_url: null,
    created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z",
  },
  {
    id: EMP.usman, employee_code: "EMP-0008", first_name: "Usman", last_name: "Tariq",
    work_email: "usman.tariq@premiumbposolutions.com", personal_email: null, phone: "+92 300 1110008",
    title: "Quality Assurance Analyst", department_id: DEP.ppl, manager_id: EMP.sana, location_id: LOC.khi,
    employment_status: "on_leave", hire_date: "2023-09-18", termination_date: null,
    date_of_birth: "1996-03-30", avatar_url: null,
    created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z",
  },
]

export const demoLeaveTypes: LeaveType[] = [
  { id: LT.al, code: "AL", name: "Annual Leave", is_paid: true, accrual_rate_days_per_month: 1.75, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
  { id: LT.sl, code: "SL", name: "Sick Leave", is_paid: true, accrual_rate_days_per_month: 1.0, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
  { id: LT.cl, code: "CL", name: "Casual Leave", is_paid: true, accrual_rate_days_per_month: 0.75, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
  { id: LT.ul, code: "UL", name: "Unpaid Leave", is_paid: false, accrual_rate_days_per_month: 0, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
]

export const demoLeaveBalances: LeaveBalance[] = [
  { id: "cccc0001-0000-4000-8000-000000000001", employee_id: EMP.noor, leave_type_id: LT.al, year: 2026, entitled_days: 21, carried_over_days: 3, used_days: 6, pending_days: 0, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
  { id: "cccc0002-0000-4000-8000-000000000002", employee_id: EMP.noor, leave_type_id: LT.sl, year: 2026, entitled_days: 12, carried_over_days: 0, used_days: 2, pending_days: 0, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
  { id: "cccc0003-0000-4000-8000-000000000003", employee_id: EMP.ayesha, leave_type_id: LT.al, year: 2026, entitled_days: 21, carried_over_days: 5, used_days: 4, pending_days: 0, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
  { id: "cccc0004-0000-4000-8000-000000000004", employee_id: EMP.usman, leave_type_id: LT.al, year: 2026, entitled_days: 21, carried_over_days: 0, used_days: 3, pending_days: 0, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
  { id: "cccc0005-0000-4000-8000-000000000005", employee_id: EMP.bilal, leave_type_id: LT.cl, year: 2026, entitled_days: 10, carried_over_days: 0, used_days: 5, pending_days: 0, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
]

export const demoLeaveRequests: LeaveRequest[] = [
  { id: "dddd0001-0000-4000-8000-000000000001", employee_id: EMP.noor, leave_type_id: LT.al, start_date: "2026-11-16", end_date: "2026-11-18", days_requested: 3, status: "approved", reason: "Family travel", decided_by: EMP.abdullah, decided_at: "2026-11-10T10:00:00Z", created_at: "2026-11-09T08:30:00Z", updated_at: "2026-11-10T10:00:00Z" },
  { id: "dddd0002-0000-4000-8000-000000000002", employee_id: EMP.ayesha, leave_type_id: LT.al, start_date: "2026-12-20", end_date: "2026-12-24", days_requested: 5, status: "approved", reason: "Year-end vacation", decided_by: EMP.abdullah, decided_at: "2026-12-01T09:00:00Z", created_at: "2026-11-28T14:00:00Z", updated_at: "2026-12-01T09:00:00Z" },
  { id: "dddd0003-0000-4000-8000-000000000003", employee_id: EMP.bilal, leave_type_id: LT.cl, start_date: "2026-12-15", end_date: "2026-12-15", days_requested: 1, status: "pending", reason: "Personal errand", decided_by: null, decided_at: null, created_at: "2026-12-08T11:00:00Z", updated_at: "2026-12-08T11:00:00Z" },
]

export const demoHolidays: Holiday[] = [
  { id: "eeee0001-0000-4000-8000-000000000001", name: "Kashmir Solidarity Day", holiday_date: "2026-02-05", is_optional: false, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
  { id: "eeee0002-0000-4000-8000-000000000002", name: "Pakistan Day", holiday_date: "2026-03-23", is_optional: false, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
  { id: "eeee0003-0000-4000-8000-000000000003", name: "Independence Day", holiday_date: "2026-08-14", is_optional: false, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
  { id: "eeee0004-0000-4000-8000-000000000004", name: "Iqbal Day", holiday_date: "2026-11-09", is_optional: false, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
  { id: "eeee0005-0000-4000-8000-000000000005", name: "Quaid-e-Azam Day / Christmas Day", holiday_date: "2026-12-25", is_optional: false, created_at: "2026-11-01T09:00:00Z", updated_at: "2026-11-01T09:00:00Z" },
]

export const demoDocuments: EmployeeDocument[] = [
  { id: "ffff0001-0000-4000-8000-000000000001", employee_id: EMP.noor, document_type: "contract", file_name: "Employment_Contract_2024.pdf", storage_path: `${EMP.noor}/contract-2024.pdf`, mime_type: "application/pdf", size_bytes: 284_512, uploaded_by: EMP.sana, created_at: "2026-06-15T10:00:00Z", updated_at: "2026-06-15T10:00:00Z" },
  { id: "ffff0002-0000-4000-8000-000000000002", employee_id: EMP.noor, document_type: "id_card", file_name: "CNIC_Scan.pdf", storage_path: `${EMP.noor}/cnic.pdf`, mime_type: "application/pdf", size_bytes: 96_204, uploaded_by: EMP.sana, created_at: "2026-06-15T10:05:00Z", updated_at: "2026-06-15T10:05:00Z" },
  { id: "ffff0003-0000-4000-8000-000000000003", employee_id: EMP.abdullah, document_type: "contract", file_name: "Employment_Contract_2020.pdf", storage_path: `${EMP.abdullah}/contract-2020.pdf`, mime_type: "application/pdf", size_bytes: 301_004, uploaded_by: EMP.sana, created_at: "2026-05-02T09:00:00Z", updated_at: "2026-05-02T09:00:00Z" },
  { id: "ffff0004-0000-4000-8000-000000000004", employee_id: EMP.ayesha, document_type: "certificate", file_name: "AWS_Solutions_Architect.pdf", storage_path: `${EMP.ayesha}/aws-cert.pdf`, mime_type: "application/pdf", size_bytes: 158_720, uploaded_by: EMP.sana, created_at: "2026-07-11T13:30:00Z", updated_at: "2026-07-11T13:30:00Z" },
  { id: "ffff0005-0000-4000-8000-000000000005", employee_id: EMP.usman, document_type: "payslip", file_name: "Payslip_Nov_2026.pdf", storage_path: `${EMP.usman}/payslip-2026-11.pdf`, mime_type: "application/pdf", size_bytes: 88_410, uploaded_by: EMP.fatima, created_at: "2026-12-01T08:00:00Z", updated_at: "2026-12-01T08:00:00Z" },
]

/** Directory view rows (what the SQL view directory_profiles would return). */
export const demoDirectoryProfiles: DirectoryProfile[] = demoEmployees.map((e) => {
  const dept = demoDepartments.find((d) => d.id === e.department_id)
  const loc = demoLocations.find((l) => l.id === e.location_id)
  const mgr = demoEmployees.find((m) => m.id === e.manager_id)
  return {
    id: e.id,
    employee_code: e.employee_code,
    full_name: `${e.first_name} ${e.last_name}`,
    title: e.title,
    department: dept?.name ?? null,
    department_id: e.department_id,
    location: loc ? `${loc.city} (${loc.code})` : null,
    manager_name: mgr ? `${mgr.first_name} ${mgr.last_name}` : null,
    manager_id: e.manager_id,
    work_email: e.work_email,
    avatar_url: e.avatar_url,
    employment_status: e.employment_status,
  }
})

/* ------------------------------------------------------------------ */
/* Attendance demo fixture (mirrors native Postgres seed_attendance.sql)      */
/* ------------------------------------------------------------------ */

// Deterministic string hash → stable "random" attendance pattern.
function hashStr(s: string): number {
  let h = 7
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return h
}

const ATTENDANCE_DAYS = [
  "2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30",
  "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06",
  "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13",
  "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20",
  "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27",
  "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04",
  "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11",
  "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18",
]

export const demoAttendance: AttendanceDaily[] = demoEmployees.flatMap((e) =>
  ATTENDANCE_DAYS.map((day) => {
    const h = hashStr(`${e.employee_code}|${day}`)
    let status = "present"
    if (e.employment_status === "on_leave") status = "on_leave"
    else if (h % 100 >= 93) status = "absent"
    else if (h % 100 >= 86) status = "remote"
    else if (h % 100 >= 74) status = "late"
    const pad = (n: number) => String(n).padStart(2, "0")
    const firstIn =
      status === "late" ? `09:${pad(15 + (h % 45))}` :
      status === "remote" ? `09:${pad(h % 30)}` :
      status === "present" ? `08:${pad(48 + (h % 12))}` : null
    const lastOut =
      status === "late" ? `18:${pad(10 + (h % 45))}` :
      status === "remote" ? `17:${pad(30 + (h % 25))}` :
      status === "present" ? `${17 + (h % 2)}:${pad(h % 60)}` : null
    const minutes =
      status === "late" ? 400 + (h % 45) :
      status === "remote" ? 440 + (h % 60) :
      status === "present" ? 455 + (h % 90) : null
    return {
      id: `att-${e.employee_code}-${day}`,
      employee_id: e.id,
      work_date: day,
      first_in: firstIn,
      last_out: lastOut,
      minutes_worked: minutes,
      status,
      created_at: "2026-12-11T23:00:00Z",
      updated_at: "2026-12-11T23:00:00Z",
    }
  }),
)

/* ------------------------------------------------------------------ */
/* Attendance regularisation demo fixture                              */
/* (mirrors native Postgres seed_attendance_approvals.sql)                    */
/* ------------------------------------------------------------------ */

export const demoAttendanceAdjustments: AttendanceAdjustment[] = [
  {
    id: "f1000000-0000-4000-8000-000000000001",
    employee_id: EMP.bilal,
    work_date: "2026-12-09",
    current_status: "absent",
    requested_status: "present",
    requested_first_in: "09:05",
    requested_last_out: "18:10",
    requested_minutes_worked: 540,
    reason: "Client workshop at the bank site — badge forgotten at the office desk.",
    status: "pending",
    decided_by: null,
    decided_at: null,
    created_at: "2026-12-10T09:12:00Z",
    updated_at: "2026-12-10T09:12:00Z",
  },
  {
    id: "f1000000-0000-4000-8000-000000000002",
    employee_id: EMP.ayesha,
    work_date: "2026-12-08",
    current_status: "absent",
    requested_status: "remote",
    requested_first_in: "09:00",
    requested_last_out: "17:45",
    requested_minutes_worked: 525,
    reason: "Device outage at the Karachi office; worked remotely that day.",
    status: "pending",
    decided_by: null,
    decided_at: null,
    created_at: "2026-12-09T08:40:00Z",
    updated_at: "2026-12-09T08:40:00Z",
  },
  {
    id: "f1000000-0000-4000-8000-000000000003",
    employee_id: EMP.noor,
    work_date: "2026-12-07",
    current_status: "absent",
    requested_status: "late",
    requested_first_in: "11:30",
    requested_last_out: "19:15",
    requested_minutes_worked: 465,
    reason: "Morning medical appointment; resumed work from the office at 11:30.",
    status: "pending",
    decided_by: null,
    decided_at: null,
    created_at: "2026-12-08T10:02:00Z",
    updated_at: "2026-12-08T10:02:00Z",
  },
  {
    id: "f1000000-0000-4000-8000-000000000004",
    employee_id: EMP.fatima,
    work_date: "2026-12-03",
    current_status: "late",
    requested_status: "present",
    requested_first_in: "08:55",
    requested_last_out: "17:35",
    requested_minutes_worked: 520,
    reason: "Lift outage in the building — arrived 15 minutes late with proof.",
    status: "approved",
    decided_by: EMP.sana,
    decided_at: "2026-12-04T11:20:00Z",
    created_at: "2026-12-03T18:05:00Z",
    updated_at: "2026-12-04T11:20:00Z",
  },
  {
    id: "f1000000-0000-4000-8000-000000000005",
    employee_id: EMP.usman,
    work_date: "2026-12-01",
    current_status: "absent",
    requested_status: "present",
    requested_first_in: "09:00",
    requested_last_out: "18:00",
    requested_minutes_worked: 540,
    reason: "Missed punch; no supporting evidence provided.",
    status: "rejected",
    decided_by: EMP.sana,
    decided_at: "2026-12-02T09:45:00Z",
    created_at: "2026-12-01T20:30:00Z",
    updated_at: "2026-12-02T09:45:00Z",
  },
]

/* ------------------------------------------------------------------ */
/* Audit-log demo fixture (mirrors audit_logs written by triggers)     */
/* ------------------------------------------------------------------ */

export const demoAuditLogs: AuditLog[] = [
  {
    id: "a1000000-0000-4000-8000-000000000001",
    table_name: "leave_balances",
    record_id: "cccc0004-0000-4000-8000-000000000004",
    action: "UPDATE",
    old_data: { id: "cccc0004-0000-4000-8000-000000000004", employee_id: EMP.usman, leave_type_id: LT.al, year: 2026, entitled_days: 21, carried_over_days: 0, used_days: 3, pending_days: 0 },
    new_data: { id: "cccc0004-0000-4000-8000-000000000004", employee_id: EMP.usman, leave_type_id: LT.al, year: 2026, entitled_days: 21, carried_over_days: 0, used_days: 4, pending_days: 0 },
    changed_by: null,
    changed_at: "2026-12-09T10:24:00Z",
  },
  {
    id: "a1000000-0000-4000-8000-000000000002",
    table_name: "employees",
    record_id: EMP.usman,
    action: "INSERT",
    old_data: null,
    new_data: { id: EMP.usman, employee_code: "EMP-0008", first_name: "Usman", last_name: "Tariq", work_email: "usman.tariq@premiumbposolutions.com", employment_status: "on_leave" },
    changed_by: null,
    changed_at: "2026-11-01T09:00:00Z",
  },
  {
    id: "a1000000-0000-4000-8000-000000000003",
    table_name: "user_roles",
    record_id: "a2000000-0000-4000-8000-000000000003",
    action: "INSERT",
    old_data: null,
    new_data: { user_id: "u-demo-hr", employee_id: EMP.sana, role: "hr_admin" },
    changed_by: null,
    changed_at: "2026-11-01T09:05:00Z",
  },
  {
    id: "a1000000-0000-4000-8000-000000000004",
    table_name: "leave_balances",
    record_id: "cccc0003-0000-4000-8000-000000000003",
    action: "UPDATE",
    old_data: { id: "cccc0003-0000-4000-8000-000000000003", employee_id: EMP.ayesha, leave_type_id: LT.al, year: 2026, entitled_days: 21, carried_over_days: 6, used_days: 4, pending_days: 0 },
    new_data: { id: "cccc0003-0000-4000-8000-000000000003", employee_id: EMP.ayesha, leave_type_id: LT.al, year: 2026, entitled_days: 21, carried_over_days: 5, used_days: 4, pending_days: 0 },
    changed_by: "u-demo-hr",
    changed_at: "2026-12-10T14:03:00Z",
  },
]
