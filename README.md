# HCM Platform (hcm.premiumbposolutions.com)

Internal HCM platform for **Premium BPO Solutions**.
**Supabase** (Postgres, Auth/SSO, Storage, RLS) · **Next.js 15** · **Python ETL**.

## Quick start (demo mode — zero config)

```bash
npm install && npm run dev     # http://localhost:3000 — renders fixture data
```

ESS Dashboard (attendance flags, leave balances + approvals inbox) → `/` ·
Employee Directory → `/directory` · Org Chart → `/org-chart` ·
Attendance (charts + regularisation approvals) → `/attendance` ·
Leave Management (approve / reject) → `/leave` ·
HR Tasks (integrity, audit trail, adjustments) → `/hr-tasks` ·
ESS Profile + Document Viewer → `/profile/<id>` · SSO / demo login → `/login`.

## Attendance & leave approval workflow

- Employees raise an attendance **regularisation request** (`/attendance` →
  Approvals → *Request regularisation*) or a leave request; managers / HR
  approve or reject inline (dashboard inbox, attendance, leave).
- Approving a regularisation updates `attendance_daily` and every decision is
  written to the immutable `audit_logs` by the `log_row_changes()` trigger.
- Tables/policies: `supabase/migrations/00010_attendance_approvals.sql` —
  RLS lets employees request for themselves, and the reporting line (never
  the requester) decide.

## Connect real Supabase / ETL / deploy

Read **[SETUP.md](./SETUP.md)** — step-by-step configuration for Supabase
projects, Microsoft Entra ID SSO, JWT role claims, storage buckets, the ETL
pipeline and Vercel. For a focused Entra sign-in walkthrough, see
**[ENTRA_CONFIG.md](./ENTRA_CONFIG.md)**.

## Ticket coverage

| Area | Where |
|---|---|
| T1 Environment & private storage | `supabase/migrations/00008_storage.sql`, SETUP §1 |
| T2 Corporate SSO & JWT claims | `supabase/migrations/00009_sso_jwt_hook.sql`, SETUP §2 |
| T3 Core HR & time/leave DDL | `supabase/migrations/00001…00002` |
| T4 RLS & directory view | `00003_rls_policies.sql`, `00004_directory_view.sql` |
| T5 Types & seed | `src/types/database.types.ts`, `supabase/seed.sql` |
| T6 Legacy audit & exception log | `etl/extract/profile_legacy.py` |
| T7 Idempotent ETL | `etl/` (`python -m etl.run_etl`) |
| T8 Org chart integrity & indexes | `00006_indexes.sql`, `00007_org_validation.sql` |
| T9 Immutable audit logs | `00005_audit_logs.sql` |
| T10 Reconciliation & ESS docs | `etl/reconcile/report.py`, `/profile/[id]` |
| Approvals (attendance + leave) | `00010_attendance_approvals.sql`, `/api/attendance-approvals*`, `/api/leave-requests/decide` |
| T11 Atomic leave engine & transactional RPCs | `supabase/migrations/00021…00023`, `supabase/migrations/00022_atomic_leave_engine.sql`, `supabase/migrations/00023_leave_engine_hardening.sql`, `/api/leave-requests`, `/api/leave-requests/cancel`, `src/lib/authorization.ts` |
| T12 Idempotent monthly leave accrual | `supabase/migrations/00026_leave_accrual_ledger.sql`, `etl/accrue/accrue_leave.py`, `tests/test_accrual_concurrency.py` |

## Verify everything

```bash
python scripts/validate_migrations.py   # migration, RLS, audit, and org checks
python scripts/run_etl_local.py        # fresh DB, local sample sign-off, ETL twice
npx tsc --noEmit && npm run lint       # frontend type & lint gates
python -m unittest tests.test_accrual_concurrency tests.test_etl_integrity  # T11/T12 unit tests
```

The local ETL harness uses an isolated database and temporary outputs. For a
real import, use a fresh, migration-only database; do not seed demo rows first.

## T11 — Atomic Leave Engine & Transactional RPCs

- **Migrations:** `00022_atomic_leave_engine.sql`, `00023_leave_engine_hardening.sql`
- **RPCs:** `submit_leave_request`, `approve_leave_request`, `reject_leave_request`, `cancel_leave_request`
- **API routes:** `POST /api/leave-requests`, `POST /api/leave-requests/decide`, `POST /api/leave-requests/cancel`
- **Hardening in 00023:** GiST exclusion constraint (`leave_requests_no_overlap`) prevents concurrent overlapping submissions; `calculate_working_days()` fixed to prevent double-subtraction of holidays falling on weekends; `approve_leave_request()` replaced silent `LEAST()` capping with explicit balance validation.

## T12 — Idempotent Monthly Leave Accrual Workflow

- **Migration:** `00026_leave_accrual_ledger.sql` — `leave_accrual_ledger` table with unique constraint on `(employee_id, leave_type_id, accrual_month)`, RLS, indexes.
- **Python:** `etl/accrue/accrue_leave.py` — monthly accrual engine with `INSERT ... RETURNING` idempotency, conditional balance updates, dry-run mode, reconciliation report.
- **Concurrency fix:** Ledger insert + balance update are transactional; balance is updated only when `INSERT ... RETURNING` produces a row, preventing duplicate credits under concurrent execution.
- **Tests:** `tests/test_accrual_concurrency.py` — 7 tests covering idempotency, concurrency, rollback, dry-run.
