# HCM Platform (hcm.premiumbposolutions.com)

Internal HCM platform for **Premium BPO Solutions**.
**Native PostgreSQL** (dbmate, RLS, Python worker) · **Next.js 15** · **Python ETL** · **Microsoft Entra ID SSO**.

> **Platform migration (Tickets 21–23):** Migrated from Supabase → Native PostgreSQL. All `@supabase/ssr` and `@supabase/supabase-js` dependencies removed. Auth now uses native `auth_users`/`auth_accounts`/`auth_sessions` tables with `entra_oid` linkage to Microsoft Entra ID. Payroll module added with `compensation_structures`, `payroll_runs`, `payslips`, and `payroll_adjustments`.

---

## Quick start (demo mode — zero config)

```bash
npm install && npm run dev     # http://localhost:3000 — renders fixture data
```

## Core navigation

| Page | Path | Description |
|------|------|-------------|
| ESS Dashboard | `/` | Attendance flags, leave balances, approvals inbox |
| Employee Directory | `/directory` | Searchable employee directory |
| Org Chart | `/org-chart` | Hierarchical reporting structure |
| Attendance | `/attendance` | Charts, regularisation approvals |
| Leave Management | `/leave` | Leave requests, approve/reject |
| HR Tasks | `/hr-tasks` | Integrity checks, audit trail, attendance adjustments |
| Employee Profile | `/profile/<id>` | Employee details, documents, leave history |
| Login / SSO | `/login` | Microsoft Entra ID or demo login |

---

## Database (Native PostgreSQL)

All schema is managed by **[dbmate](https://github.com/amacneil/dbmate)** in `db/migrations/`. Migrations are onward-only (no down blocks).

| Migration | Ticket | Description |
|-----------|--------|-------------|
| `20261228232025_init_schema.sql` | T21 | Core HCM schema (employees, departments, locations, leave, attendance, audit, etc.) |
| `20261228232729_queue_outbox.sql` | T21 | `job_queue` + `outbox_events` tables for async workers |
| `20261229000001_auth_schema.sql` | T22 | `auth_users`, `auth_accounts`, `auth_sessions` (Better Auth compatible) + `entra_oid` column + case-insensitive email index |
| `20261229000002_drop_staging_auth_tables.sql` | T22 | Drops Sprint 1-2 staging auth tables |
| `20261229000003_payroll_schema.sql` | T23 | `compensation_structures`, `tax_brackets`, `overtime_rules`, `employee_bank_accounts`, `payroll_runs`, `payslips`, `payroll_adjustments` |

### Row Level Security (RLS)

All tables enforce RLS via `app.current_employee_id()`, `app.current_user_role()`, and `app.current_user_id()` session settings, set per-request by the Next.js middleware (`src/proxy.ts`) inside a transaction:

```sql
SET LOCAL app.employee_id = '<uuid>';
SET LOCAL app.user_role   = '<hr_admin|employee|...>';
SET LOCAL app.user_id     = '<uuid>';
```

### Database Roles

| Role | Capabilities |
|------|-------------|
| `hcm_migrator` | Owns schema; full DDL + DML |
| `hcm_app` | LOGIN NOBYPASSRLS; DML on app tables (RLS enforced) |
| `hcm_worker` | LOGIN NOBYPASSRLS; queue/outbox tables only |
| `hcm_readonly` | LOGIN NOBYPASSRLS; SELECT only (Metabase reporting) |

---

## Auth (Microsoft Entra ID SSO)

**Ticket 22** — Native auth foundation ready for Entra ID:

- `auth_users` / `auth_accounts` / `auth_sessions` — Better Auth v5 compatible tables
- `entra_oid` column on `employees` — immutable Microsoft Entra Object ID
- `LOWER(work_email)` unique index — prevents `Ali@Company.com` vs `ali@company.com` duplicates
- `/auth/callback` — matches by `entra_oid` first, falls back to case-insensitive email; enforces `employment_status = 'active'`
- `scripts/sync_entra_users.py` — reads HR CSV/JSON (email + Object ID), normalizes, matches, assigns `entra_oid`, logs unmatched emails

### Connect Entra ID

1. Register app in **Azure Portal → Entra ID → App registrations**
2. Set Redirect URI: `https://your-domain.com/auth/callback` (or `http://localhost:3000/auth/callback` for dev)
3. Add optional claims to ID token: `email`, `upn`, `preferred_username`, `oid`
4. Set environment variables in `.env.local`:
   ```env
   ENTRA_CLIENT_ID=<your-client-id>
   ENTRA_CLIENT_SECRET=<your-client-secret>
   ENTRA_TENANT_ID=<your-tenant-id>
   ENTRA_ISSUER=https://login.microsoftonline.com/<tenant-id>/v2.0
   ```
5. Onboard users:
   ```bash
   python scripts/sync_entra_users.py --input hr_entra_users.csv --apply --log unmatched.log
   ```

---

## Payroll Module (Ticket 23)

Native PostgreSQL payroll with Row Level Security and immutability guarantees:

### Tables

| Table | Description |
|-------|-------------|
| `compensation_structures` | Non-overlapping salary periods per employee (GiST exclusion constraint) |
| `tax_brackets` | Progressive tax slabs |
| `overtime_rules` | Overtime pay rules by role/grade |
| `employee_bank_accounts` | Employee bank details for salary disbursement |
| `payroll_runs` | Payroll processing runs (`in_review`, `locked`, `disbursed`) |
| `payslips` | Individual payslips linked to a payroll run (`draft`, `confirmed`, `paid`, `voided`) |
| `payroll_adjustments` | One-off bonuses or deductions |

### Key constraints

- **`compensation_structures`**: GiST exclusion prevents overlapping `daterange` per employee
- **`payroll_runs.status`**: CHECK constraint — `in_review`, `locked`, `disbursed`
- **`payslips`**: Unique `(payroll_run_id, employee_id, status)`; immutability trigger blocks edits when parent run is `locked`/`disbursed`
- All money columns use `NUMERIC(12, 2)` — never floating-point

---

## Ticket coverage

| Area | Ticket | Where |
|------|--------|-------|
| Environment & private storage | T1 | `supabase/migrations/00008_storage.sql`, SETUP §1 |
| Corporate SSO & JWT claims | T2 | `supabase/migrations/00009_sso_jwt_hook.sql`, SETUP §2 |
| Core HR & time/leave DDL | T3 | `supabase/migrations/00001…00002` |
| RLS & directory view | T4 | `00003_rls_policies.sql`, `00004_directory_view.sql` |
| Types & seed | T5 | `src/types/database.types.ts`, `supabase/seed.sql` |
| Legacy audit & exception log | T6 | `etl/extract/profile_legacy.py` |
| Idempotent ETL | T7 | `etl/` (`python -m etl.run_etl`) |
| Org chart integrity & indexes | T8 | `00006_indexes.sql`, `00007_org_validation.sql` |
| Immutable audit logs | T9 | `00005_audit_logs.sql` |
| Reconciliation & ESS docs | T10 | `etl/reconcile/report.py`, `/profile/[id]` |
| Approvals (attendance + leave) | T10 | `00010_attendance_approvals.sql`, `/api/attendance-approvals*`, `/api/leave-requests/decide` |
| Atomic leave engine & RPCs | T11 | `supabase/migrations/00021…00023`, `/api/leave-requests*`, `src/lib/authorization.ts` |
| Idempotent monthly leave accrual | T12 | `supabase/migrations/00026_leave_accrual_ledger.sql`, `etl/accrue/accrue_leave.py` |
| Native PostgreSQL migration | T21 | `db/migrations/` (dbmate), `src/lib/db.ts`, `scripts/worker.py`, RLS policies, `hcm_*` roles |
| Entra ID native auth | T22 | `db/migrations/20261229000001_auth_schema.sql`, `scripts/sync_entra_users.py`, `src/app/auth/callback/route.ts`, `src/proxy.ts` |
| Native Payroll module | T23 | `db/migrations/20261229000003_payroll_schema.sql` |

---

## Verify everything

```bash
# TypeScript & lint gates
npx tsc --noEmit && npm run lint

# Native PostgreSQL migration validation (dbmate up + RLS under hcm_app)
python scripts/validate_migrations.py

# ETL twice for idempotency
python scripts/run_etl_local.py

# Unit tests
python -m unittest tests.test_accrual_concurrency tests.test_etl_integrity
```

The local ETL harness uses an isolated database and temporary outputs. For a real import, use a fresh, migration-only database; do not seed demo rows first.

---

## T11 — Atomic Leave Engine & Transactional RPCs

- **Migrations:** `supabase/migrations/00022_atomic_leave_engine.sql`, `00023_leave_engine_hardening.sql`
- **RPCs:** `submit_leave_request`, `approve_leave_request`, `reject_leave_request`, `cancel_leave_request`
- **API routes:** `POST /api/leave-requests`, `POST /api/leave-requests/decide`, `POST /api/leave-requests/cancel`
- **Hardening:** GiST exclusion constraint prevents concurrent overlapping submissions; balance validation prevents double-subtraction

---

## T12 — Idempotent Monthly Leave Accrual Workflow

- **Migration:** `supabase/migrations/00026_leave_accrual_ledger.sql` — `leave_accrual_ledger` table with unique constraint on `(employee_id, leave_type_id, accrual_month)`, RLS, indexes.
- **Python:** `etl/accrue/accrue_leave.py` — monthly accrual engine with `INSERT ... RETURNING` idempotency, conditional balance updates, dry-run mode, reconciliation report.
- **Concurrency:** Ledger insert + balance update are transactional; balance updates only when `INSERT ... RETURNING` produces a row, preventing duplicate credits under concurrent execution.
