# HCM Platform — Setup & Configuration Guide (Sprint 1)

Internal HCM platform for Premium BPO Solutions (`hcm.premiumbposolutions.com`).
Stack: **Supabase** (Postgres, Auth/SSO, Storage, RLS) + **Next.js 15** frontend + **Python ETL**.

> The frontend runs immediately in **demo mode** (bundled fixtures) with no
> configuration. Follow sections 1-4 to switch it to live staging Postgres.

---

## Repository layout

```
hcm-platform/
├── src/                        # Next.js app (light theme UI)
│   ├── app/                    # dashboard, /directory, /org-chart, /profile/[id],
│   │   └── api/documents/[id]/signed-url   # signed-URL endpoint
│   ├── lib/                    # data-access layer + Supabase clients
│   └── types/database.types.ts # Supabase TypeScript definitions (HCM-T5)
├── supabase/
│   ├── migrations/00001…00020  # versioned SQL (DDL, RLS, view, audit, indexes,
│   │                           #   org validation, storage, JWT hook,
│   │                           #   attendance approvals)
│   ├── seed.sql                # staging fixture (1 exec, 2 managers, 5 employees)
│   ├── seed_attendance.sql    # attendance_daily + leave requests + audit history (idempotent)
│   ├── seed_attendance_approvals.sql # regularisation demo requests (3 pending, 2 decided)
│   ├── seed_entra_test_users.sql # optional staging-only Ahsan/Ameed employee records
│   ├── demo_user_roles.sql    # maps Entra team + optional HR review accounts
│   └── local_shim.sql          # local test shim only (NOT for Supabase)
├── etl/                        # Python ETL (audit → clean → load → validate → reconcile)
│   └── sample_legacy_data/     # sample legacy HR exports (with dirty rows)
└── scripts/
    ├── validate_migrations.py   # local acceptance harness (real Postgres)
    └── run_etl_local.py        # boots local Postgres, runs ETL twice (idempotency)
```

---

## 1. Supabase projects (HCM-T1)

1. Create **two isolated projects** at <https://supabase.com/dashboard>:
   `premiumbpo-hcm-staging` and `premiumbpo-hcm-prod` (pick the region closest
   to your users, e.g. `ap-southeast-1`).
2. Connection pooling is enabled by default (Supavisor). Grab the **pooled**
   connection string for the ETL:
   *Project Settings → Database → Connection pooling → Connection string*
   (`...pooler.supabase.com:6543/postgres`).
3. Share keys securely (never commit them): use a team vault (1Password /
   Vault) — keys needed per environment:
   - `NEXT_PUBLIC_SUPABASE_URL` (Project URL)
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY` (anon/public key)
   - `SUPABASE_SERVICE_ROLE_KEY` (server-only API routes; never expose to the browser)
   - `HCM_DATABASE_URL` (pooled DB connection string, ETL only)

For local fixture-only development, set `HCM_DEMO_MODE=true` in `.env.local`.
This mode is honored only by `next dev`; it does not bypass authentication in
staging or production. Leave it unset or `false` for deployed environments.

### Deploy the schema

```bash
npm install -g supabase
supabase login                                    # or set SUPABASE_ACCESS_TOKEN

# Option A — Supabase CLI (recommended, keeps files versioned)
supabase link --project-ref <staging-ref>
supabase db push                                 # applies supabase/migrations/*.sql in order
psql "$HCM_DATABASE_URL" -f supabase/seed.sql    # staging fixture (HCM-T5)
psql "$HCM_DATABASE_URL" -f supabase/seed_attendance.sql  # attendance + requests + audit history
psql "$HCM_DATABASE_URL" -f supabase/seed_attendance_approvals.sql  # regularisation workflow demo rows

# Option B — Dashboard SQL Editor
#   paste each file from supabase/migrations/ in numeric order, then seed.sql,
#   seed_attendance.sql and seed_attendance_approvals.sql (idempotent — safe to re-run)
```

Migration `00008_storage.sql` automatically creates the private
`employee-documents` bucket (**public = false**, 50 MB cap, PDF/PNG/JPG only)
with Storage RLS policies: reads limited to the file owner
(first path folder = the caller's `employee_id`) and `hr_admin`.

Keep the seeded UI demo database separate from the ETL target. For a full ETL
load, use a fresh database with migrations applied but no `seed.sql` or
attendance seed files; seeded demo employees and balances would distort raw
source reconciliation.

**Verify (T1 acceptance):** upload an object under
`<employee_id>/<filename>` in the private bucket and open it through the app's
short-lived signed URL. Then request the object URL without its token and record
the actual HTTP status returned by this Supabase project. Unauthorized private
object responses may be 400, 403, or 404 depending on the Storage endpoint;
retain the observed status rather than assuming 403.

---

## 2. Corporate SSO + JWT role claims (HCM-T2)

### Microsoft Entra ID (OIDC)

1. **Entra admin center** → *App registrations* → *New registration*
   - Name: `HCM Platform`
   - Supported account types: single tenant
   - Redirect URI (web): `https://<staging-ref>.supabase.co/auth/v1/callback`
2. Note the **Application (client) ID**, and create a **client secret**
   (Certificates & secrets). Share the secret only via the team vault.
3. **Supabase Dashboard → Authentication → Providers → Azure (Microsoft)**:
   - Client ID / Client Secret from step 2
   - Azure Tenant URL: `https://login.microsoftonline.com/<tenant-id>/v2.0`
4. **Authentication → URL Configuration**:
   - Site URL: `https://hcm-staging.vercel.app` (your Vercel domain)
   - Redirect URLs: add `https://hcm-staging.vercel.app/auth/callback` and
     `http://localhost:3000/auth/callback`

### Post-login role mapping + custom JWT claims

Migrations `00012_harden_sso_jwt_hook.sql` and
`00018_harden_sso_claim_mapping.sql` harden
`public.custom_access_token_hook` (originally installed by migration 00009):

- only maps Azure-provider logins, using the verified email in
  `claims.email`, to an `employees` row,
- resolves the role from `user_roles`,
- injects `user_role`, `employee_id`, `department_id` into Azure access tokens.

Migration `00020_current_user_role_authorization.sql` makes the current
`user_roles` mapping authoritative for RLS instead of trusting potentially
stale JWT role/employee claims. It also removes access for terminated mapped
employees and restricts the directory view to mapped active employees and
explicitly privileged roles.

Activate it in **Authentication → Hooks → Customize Access Token (JWT) claims**
→ select `custom_access_token_hook` (or `supabase/config.toml`:

```toml
[auth.hook.custom_access_token]
enabled = true
uri = "pg-functions://postgres/public/custom_access_token_hook"
```

### Map Entra test accounts

The app's `/auth/callback` verifies the Azure provider and employee email,
creates a default `employee` mapping on first SSO login, then refreshes the
session so the JWT hook can include the mapping. After applying `seed.sql` to a
staging test project, optionally run `supabase/seed_entra_test_users.sql` to
add Ahsan Ali and Ameed Qureshi. This is a staging-only fixture; do not apply it
to production or the ETL target.

Noor, Abdullah, Ahsan, and Ameed must each complete one Entra sign-in so their
Supabase Auth users are created. Then run `supabase/demo_user_roles.sql` to
assign Noor/Ahsan employee roles, Abdullah manager role, and Ameed the
`hr_admin` testing role. `hr_admin` can access confidential HR data. Sign out
and back in after running the script so Ameed receives the updated role claim.
Sana remains an optional HR review account.

```bash
psql "$HCM_DATABASE_URL" -f supabase/demo_user_roles.sql
```

**Verify (T2 acceptance):** sign in with each configured Entra test account.
Inspect the session's decoded claims locally (do not paste live tokens into a
third-party decoder); confirm `user_role`, `employee_id`, and `department_id`.

### 2b. Optional HR review account (password sign-in)

The login page also has a **“Sign in with demo account”** form for a separate
password-based HR review account. The team accounts Noor and Abdullah should
use Corporate SSO for acceptance testing. Create Sana's review account once:

1. Dashboard → **Authentication → Users → Add user**
   * `sana.malik@premiumbposolutions.com` — HR admin scope
2. Dashboard → **SQL Editor** → run `supabase/demo_user_roles.sql` after the
   corresponding auth users exist.

Sign in as **Noor** and **Abdullah** through Entra to verify employee/manager
scope. Use **Sana** only for the separate HR review view.

---

## 3. Frontend (Next.js)

```bash
cd hcm-platform
npm install
cp .env.example .env.local    # fill URL, anon key, and server-only service role key
npm run dev                  # http://localhost:3000
```

- **Local demo mode**: explicitly set `HCM_DEMO_MODE=true` in `.env.local`.
  This fixture mode is honored only by `next dev`; it is never enabled by
  missing configuration or by an unauthenticated visitor in staging/production.
- **Live mode**: set the Supabase URL and anon key, then sign in at `/login`.
  Internal routes require a verified Supabase session and table access remains
  scoped by the database's RLS policies.
- **Screens**: ESS Dashboard (attendance flags, leave/request summaries,
  approvals inbox), Directory, Org Chart,
  **Attendance** (`/attendance` — trend + status-mix charts, daily punch
  records, and the **regularisation approval workflow**: employees request a
  correction, managers/HR approve or reject it — approving updates
  `attendance_daily` and writes an audited diff), **Leave Management**
  (`/leave` — requests with inline approve/reject, balances, holidays),
  **HR Tasks** (`/hr-tasks` — hierarchy integrity checks and audited balance
  adjustments), **Activity Log** (`/activity-log` — HR-only audit history),
  **Add Employee** (`/employees/new`), **Terminate Employee**
  (`/employees/terminate`), and the ESS **Profile**. Employee creation and
  termination are HR-admin-only; termination retains the employee record and
  requires atomic direct-report reassignment when needed. The database audit
  trigger records both operations.
- Approval endpoints (live mode, all writes RLS-scoped):
  - `POST /api/attendance-approvals` — raise a regularisation request (self)
  - `POST /api/attendance-approvals/decide` — approve/reject (manager/HR;
    approval applies the correction to `attendance_daily`)
  - `POST /api/leave-requests/decide` — approve/reject leave (manager/HR;
    approval moves the days from pending to used on the balance)
- The ESS **Document Viewer** fetches `GET /api/documents/<id>/signed-url`,
  which calls `storage.createSignedUrl('employee-documents', path)` (5-minute
  expiry). Store `storage_path` relative to the bucket, e.g.
  `<employee_id>/contract.pdf`. Owner/HR isolation is enforced by Storage RLS.

### Regenerate TypeScript types after schema changes (HCM-T5)

```bash
npx supabase gen types typescript \
  --project-id <staging-ref> --schema public \
  > src/types/database.types.ts
```

---

## 4. Python ETL (HCM-T6 / T7 / T10)

Run full loads against a fresh, migration-only database. Do not apply `seed.sql`
or the attendance seed files to the ETL target before loading.

```bash
cd hcm-platform
pip install -r etl/requirements.txt      # pandas, psycopg2-binary, python-dotenv

export HCM_DATABASE_URL="postgresql://postgres.<ref>:<pwd>@<region>.pooler.supabase.com:6543/postgres"
export HCM_LEGACY_DATA_DIR=./etl/sample_legacy_data   # real HR exports go here

python -m etl.run_etl --audit-only   # T6: write exception_log.md/.csv, load nothing
# Full load requires an approved etl_signoff.json tied to hashes of all six CSVs.
python -m etl.run_etl --signoff-file ./etl_signoff.json
```

See [`etl/README.md`](etl/README.md) for the required approval JSON format and
hash generation steps. Invalid-email employees and invalid source dates/balances
are reported in quarantine outputs; no database connection is opened if
approval is missing or does not match the current source files.

Sample dataset: 31 roster rows — 10 original (with the planted dirty rows for
the exception log) plus **20 clean hires (EMP-0011…EMP-0030)** across AI &
Revenue Operations, People & Culture, and Finance. After a full ETL load in a
seed-free database, the directory shows the imported employees; quarantined
rows are listed separately for HR review.

Pipeline order (HCM-T7): `locations → departments → employees →
employee_confidential → leave_balances → holidays` — all deterministic
`INSERT … ON CONFLICT` UPSERTs keyed on `employee_code` / natural keys, so an
immediate re-run produces no row or audit deltas. T10 may still flag raw-source
mismatches caused by quarantined rows; review those exceptions before accepting
the reconciliation.

Outputs land in `etl/outputs/`:

| File | Purpose |
|---|---|
| `exception_log.md` / `.csv` | T6 written exception log (dirty row, value, proposed rule) |
| `etl_run_*.log` | structured JSON-lines execution log |
| `reconciliation_report.md` | T10 legacy-vs-staging parity (headcount, departments, balances) |

Cleaning rules (each corresponds to an exception-log entry):
duplicate employee codes → choose a row with an actually parsed hire date
(latest parsed date wins); invalid corporate emails and unparseable hire dates →
quarantine pending HR confirmation; orphan manager refs → `manager_id NULL` +
flagged; mixed/ambiguous dates → day-first parse with ambiguous values flagged;
invalid opening balances → exclude and report without clamping.

---

## 5. Deploy to Vercel

1. Push the repo to the shared Git remote.
2. Vercel → *Add New Project* → import repo (root: `hcm-platform`,
   framework auto-detected).
3. Environment variables (Production + Preview):
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   (staging values for Preview, prod project keys for Production), and
   `SUPABASE_SERVICE_ROLE_KEY` (server-only; use the matching project's key in
   each environment).
4. Add `https://<your-vercel-domain>` to Supabase *Authentication → URL
   Configuration → Redirect URLs*.
5. Custom domain `hcm.premiumbposolutions.com`: Vercel → Project → Domains →
   add, then point the CNAME at `cname.vercel-dns.com` at your DNS provider.

---

## 6. Acceptance verification (run locally against real Postgres)

```bash
pip install pgserver psycopg2-binary    # embedded Postgres for the harness
python scripts/validate_migrations.py   # all acceptance checks must pass
python scripts/run_etl_local.py         # ETL twice → idempotency PASS
```

Ticket → check mapping:

| Ticket | Verified by |
|---|---|
| HCM-T1 storage | A-series + Storage section above; retain actual direct-request status |
| HCM-T2 SSO/JWT | `custom_access_token_hook` tests; inspect decoded claims locally |
| HCM-T3 DDL | A1 — all migrations apply cleanly with FKs, enums, timestamps |
| HCM-T4 RLS | B1–B6 — employee sees 0 peer `employee_confidential`, full directory |
| HCM-T5 types/seed | demo mode UI + `tsc --noEmit`; regenerate against staging |
| HCM-T6 audit | `etl/outputs/exception_log.md` (10 planted dirty rows caught) |
| HCM-T7 ETL | run 2 → no row/audit deltas; T10 mismatch review is separate |
| HCM-T8 org chart | C1–C3 — 0 circular loops, 0 orphans; indexes in `00006` |
| HCM-T9 audit logs | D1–D6 — JSONB diff, sensitive fields masked, atomic approval, writes denied |
| HCM-T10 reconciliation | `reconciliation_report.md` — raw-source reconciliation with exclusions/clamps listed |

---

## 7. Common issues

| Symptom | Fix |
|---|---|
| App shows “Demo data” pill | Demo mode is intentionally local-only; set `HCM_DEMO_MODE=true` in `.env.local` and restart `next dev`. Deployed environments must never enable demo mode. |
| Directory empty with “Live Postgres” pill | user is not authenticated (`/login`) or no employees seeded — run `seed.sql` / ETL |
| Signed URL fails | use a bucket-relative path `<employee_id>/...`; check the user's active `user_roles` mapping and Storage RLS |
| ETL `permission denied` | you used the direct (5432) URL with a role that lacks table grants — use the pooled URL / postgres role |
| `supabase db push` says project has drift | run `supabase db diff` first; migrations were authored to apply to a fresh project |
