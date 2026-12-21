# Sprint 1 Backlog Report (Tickets 1–10)

**Project:** HCM Platform  
**Date:** 2026-12-21  
**Status:** Completed

---

## Overview

Sprint 1 covered tickets 1 through 10, establishing the foundational HCM platform infrastructure including core HR data models, authentication, leave management, attendance tracking, and basic reporting capabilities.

---

## Ticket Summary

| Ticket | Title | Status | Summary |
|--------|-------|--------|---------|
| HCM-T1 | Core HR Schema & Database Setup | Complete | Core HR tables (employees, departments, locations, user_roles, leave_types, leave_policies, leave_balances) with RLS policies and audit triggers. |
| HCM-T2 | Employee Directory & Org Chart | Complete | Employee directory pages, org chart visualization, manager-reporting relationships, department hierarchy. |
| HCM-T3 | Leave Types & Policies Configuration | Complete | Leave type definitions, accrual policies, entitlement rules, carryover limits, policy assignment by department. |
| HCM-T4 | Authentication & Session Management | Complete | Supabase Auth integration, JWT role resolution, session employee lookup, RLS enforcement, protected column guards. |
| HCM-T5 | Seed Data & Staging Fixtures | Complete | Deterministic seed data (employees, departments, leave types, balances, requests) for local/demo mode. |
| HCM-T6 | Leave Request Submission & Approval Workflow | Complete | Leave request CRUD, submit/approve/reject RPCs, balance deduction, audit trail. |
| HCM-T7 | Leave Balance Management | Complete | Leave balance calculations, accrual tracking, used/pending/entitled days, balance validation. |
| HCM-T8 | Performance Indexes & UI Optimization | Complete | Database indexes for employees, leave_requests, leave_balances, attendance, documents, audit_logs. |
| HCM-T9 | Audit Trail & Change Logging | Complete | `log_row_changes()` trigger, audit_logs table, change before/after snapshots, RLS on audit data. |
| HCM-T10 | Basic Reporting & Dashboard | Complete | ESS dashboard, attendance flag summary, leave summary, pending approvals, upcoming holidays. |

---

## Key Deliverables

### Database Schema
- **Core tables:** employees, departments, locations, leave_types, leave_policies, leave_balances, user_roles
- **RLS policies:** Row-level security on all core tables with role-based access (employee, manager, hr_admin, super_admin)
- **Audit triggers:** `log_row_changes()` trigger, audit_logs table, change before/after snapshots, RLS on audit data

### Application Features
- Employee directory with search and filtering (department, status, location)
- Org chart visualization with manager-reporting relationships
- Leave request submission with validation and manager approval workflow
- Leave balance tracking with accrual and carryover
- Basic ESS dashboard with attendance and leave summaries

### Security
- Supabase Auth integration with JWT role resolution
- Protected employee columns (salary, national ID, etc.) guarded by trigger
- Service-role key used for server-side operations only
- No `NEXT_PUBLIC_` secret exposure

---

## Known Limitations

- Seed data is deterministic but limited to 8 employees
- No biometric attendance integration (deferred to HCM-T14)
- No email notifications (deferred to HCM-T13)
- No MSS calendar views (deferred to HCM-T15)
- No production deployment pipeline configured

---

## Migration Files

| Migration | Description |
|-----------|-------------|
| 00001 | Core HR DDL (enums, locations, departments, employees, confidential, documents, user_roles) |
| 00002 | Time & leave tables (leave_requests, leave_balances, attendance) |
| 00003 | RLS policies |
| 00004–00005 | Additional core HR refinements |
| 00006 | Performance indexes (HCM-T8) |
| 00007–00009 | Intermediate migrations |
| 00010 | Attendance approvals |

---

## Next Steps (Sprint 2)

- HCM-T11: Transactional leave workflows
- HCM-T12: Accrual concurrency fixes
- HCM-T13: Email approval notification flows (Resend)
- HCM-T14: Web & biometric attendance ingestion
- HCM-T15: MSS query indexing & pilot seed prep

---

## Verification Status

- TypeScript: 0 errors
- Vitest: Passing
- ESLint: Pre-existing warnings only
- Production build: Successful

---
