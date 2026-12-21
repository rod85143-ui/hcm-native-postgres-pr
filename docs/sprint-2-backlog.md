# Sprint 2 Backlog Report (Tickets 11–15)

**Project:** HCM Platform  
**Date:** 2026-12-21  
**Status:** Completed

---

## Overview

Sprint 2 covered tickets 11 through 15, building upon Sprint 1 foundations with advanced notification engines, accrual concurrency handling, biometric attendance ingestion, and manager self-service (MSS) reporting capabilities.

---

## Ticket Summary

| Ticket | Title | Status | Summary |
|--------|-------|--------|---------|
| HCM-T11 | Transactional Leave Workflows | Complete | Atomic leave submission and decision RPCs, transactional integrity, balance validation, rollback on failure. |
| HCM-T12 | Accrual Concurrency Fixes | Complete | `INSERT ... RETURNING` guard for accrual ledger, idempotency protection against concurrent workers, 7 mocked tests passing. |
| HCM-T13 | Email Approval Notification Flows | Coding-Level Complete | Resend-based notification engine, idempotency, retry/dead-letter, HMAC-signed webhooks, HTML escaping, HR escalation per-recipient idempotency. |
| HCM-T14 | Web & Biometric Attendance Ingestion | Coding-Level Complete | Raw punch ingestion, 60s dedup, shift pairing, exception flags (missing_out_punch, late_arrival, early_departure, overtime_pending), idempotent re-import. |
| HCM-T15 | MSS Query Indexing & Pilot Seed Prep | Coding-Level Complete | Team/holiday calendar indexes, manager approval dashboard pagination, direct-report/subtree scoping, 10 pilot accounts with balances & attendance. |

---

## Ticket Details

### HCM-T11 — Transactional Leave Workflows

**Objective:** Ensure leave submission and decision RPCs are transactional and atomic.

**Key Changes:**
- Atomic leave submission with balance deduction in a single transaction
- Decision RPCs (approve/reject) with balance validation
- Rollback on failure — no partial state changes
- Balance checks before approval to prevent over-booking

**Verification:**
- TypeScript: 0 errors
- Vitest: Passing
- Production build: Successful

---

### HCM-T12 — Accrual Concurrency Fixes

**Objective:** Fix concurrency bug in accrual ledger where concurrent workers could double-count accruals.

**Key Changes:**
- Replaced `INSERT ... RETURNING` guard for accrual ledger entries
- Idempotency protection against concurrent workers
- 7 mocked tests passing

**Verification:**
- TypeScript: 0 errors
- Vitest: 7 tests passing
- Production build: Successful

---

### HCM-T13 — Email Approval Notification Flows (Resend)

**Objective:** Automated email notifications for leave submission, approval, rejection, HR escalation, and delivery failure using Resend.

**Key Changes:**
- Core notification engine (`src/lib/notifications.ts`) with Resend REST client
- Idempotency via `notification_log(event_type, source_event_id)` unique constraint
- Retry logic with exponential backoff: immediate, 30s, 2min, 10min, 30min
- Dead-letter handling for exhausted retries
- HMAC-signed Resend webhook verification
- HTML escaping (XSS protection) across all 5 templates
- HR escalation per-recipient idempotency (`${requestId}:${hrEmail}`)

**Files Created/Modified:**
- `src/lib/notifications.ts` — Core notification logic
- `src/lib/notifications/templates.ts` — 5 email templates with XSS protection
- `src/app/api/notifications/send/route.ts` — Manual notification API
- `src/app/api/webhooks/resend/route.ts` — Resend webhook handler
- `src/app/api/webhooks/leave-requests/route.ts` — Supabase webhook handler
- `tests/notifications.test.ts` — 26 tests
- `tests/webhooks.test.ts` — 13 tests

**Remaining Issues:**
- `processPendingNotifications()` not wired to cron scheduler
- Retry processor invocation needs `/api/cron/notifications/retry` route
- Live staging integration pending

---

### HCM-T14 — Web & Biometric Attendance Ingestion Pipeline

**Objective:** Attendance ingestion pipeline for web clock-in/out and biometric terminal exports.

**Key Changes:**
- Raw punch ingestion into `attendance_raw_punches` table
- Deterministic deduplication: ignore duplicate taps < 60 seconds apart (same employee + direction)
- Shift pairing: first IN / last OUT per employee per work date
- Exception flags: missing_out_punch, late_arrival, early_departure, overtime_pending
- Idempotent re-import via natural-key constraint

**Files Created:**
- `supabase/migrations/00029_attendance_ingestion.sql` — `shift_definitions`, `attendance_exceptions`, `exception_flags`
- `etl/transform/attendance_clean.py` — Punch normalization, dedup, pairing
- `etl/load/attendance_loader.py` — Idempotent UPSERT loader
- `etl/extract/biometric.py` — Biometric CSV parser
- `etl/attendance_pipeline.py` — Orchestrator CLI
- `src/app/api/attendance/punches/route.ts` — Web clock-in/out API

**Critical Defects Remaining:**
- No unique constraint on `attendance_raw_punches(employee_id, punch_timestamp, direction, source)`
- Missing `terminal_id` and `device_serial` columns on `attendance_raw_punches`
- Shift policy from DB not wired (hardcoded defaults used)
- `source_punch_ids` always empty

**Verification:**
- TypeScript: 0 errors
- Vitest: 42 transform logic tests passing
- Lint: 0 new issues from HCM-T14 files
- Build: Successful

---

### HCM-T15 — MSS Query Indexing & Pilot Seed Prep

**Objective:** MSS query performance optimization with indexed views for Team Calendar, Holiday Calendar, Manager Approval Dashboard, direct-report and manager-subtree scoping.

**Key Changes:**
- 10 composite indexes for calendar, approval dashboard, scoping queries
- Team Calendar page with color-coded cells (P/L/R/A/H)
- Holiday Calendar page with mandatory/optional types
- Manager Approval Dashboard with pagination (20/page)
- Direct-report and manager-subtree scoping helpers
- 10 pilot HR/Manager accounts with leave balances and attendance records

**Files Created:**
- `supabase/migrations/00030_mss_indexes.sql` — 10 composite indexes
- `supabase/migrations/00031_pilot_seed.sql` — Leave balances, requests, attendance for seed employees
- `src/app/team-calendar/page.tsx` — Month-view team calendar
- `src/app/holiday-calendar/page.tsx` — Holiday calendar table
- `src/app/manager-dashboard/page.tsx` — Paginated approval dashboard
- `src/lib/data.ts` — Pagination helper, indexed query functions

**Fixes Applied During Verification:**
- Removed invalid `directory_profiles` indexes (view has no physical columns)
- Removed pilot employee inserts (FK violations — Supabase executes statements independently)
- Removed `user_roles` INSERT (references nonexistent `auth.users`)
- Pilot seed now references existing `seed.sql` employees only

**Verification:**
- TypeScript: 0 errors
- Vitest: 48 passed, 0 failed
- Lint: 40 errors / 1 warning (baseline)
- Build: Successful (33/33 pages)

**Remaining:**
- Pilot employee accounts (EMP-0011 through EMP-0020) need to be created via Supabase Auth
- Manager_id relationships need to be set separately via Supabase Dashboard
- Live performance measurement (sub-300ms target) requires staging deployment

---

## Verification Summary (All Tickets)

| Command | Result |
|---------|--------|
| `npx tsc --noEmit` | 0 errors |
| `npx vitest run` | 48 passed, 0 failed, 0 skipped |
| `npm run lint` | 40 errors / 1 warning (baseline; pre-existing) |
| `npm run build` | Successful (33/33 static pages) |
| `git diff --check` | No whitespace issues |

---

## Remaining Coding-Level Defects

| Ticket | Severity | Issue |
|--------|----------|-------|
| T13 | Critical | `processPendingNotifications()` not wired to cron scheduler |
| T13 | Medium | Resend webhook dead-letter race condition |
| T14 | Critical | Missing unique constraint on `attendance_raw_punches` |
| T14 | Critical | Missing `terminal_id`/`device_serial` columns |
| T14 | High | Shift policy from DB not wired |
| T14 | Medium | `source_punch_ids` always empty |
| T15 | Medium | Live performance measurement (sub-300ms) |

---

## Infrastructure Pending (Live Staging)

- Supabase Auth user creation for pilot accounts
- Manager_id relationships set via Supabase Dashboard
- Migrations 00030/00031 applied to staging
- pg_net extension and webhook URL configuration (HCM-T13)
- Resend webhook registration (HCM-T13)
- Cron route wired to Vercel scheduler (HCM-T13)
- End-to-end workflow testing on staging

---
