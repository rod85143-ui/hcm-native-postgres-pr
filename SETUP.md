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
│   └── types/database.types.ts # generated-style TS definitions (HCM-T5)
├── supabase/
│   ├── migrations/00001…00010  # versioned SQL (DDL, RLS, view, audit, indexes,
│   │                           #   org validation, storage, JWT hook,
│   │                           #   attendance approvals)
│   ├── seed.sql                # staging fixture (1 exec, 2 managers, 5 employees)
│   ├── seed_attendance.sql    # attendance_daily + leave requests + audit history (idempotent)
│   ├── seed_attendance_approvals.sql # regularisation demo requests (3 pending, 2 decided)
│   ├── demo_user_roles.sql    # maps the two demo login accounts → roles
│   └── local_shim.sql          # local test shim only (NOT for Supabase)
├── etl/                        # Python ETL (audit → clean → load → validate → reconcile)
│   └── sample_legacy_data/     # sample legacy HR exports (with dirty rows)
└── scripts/
    ├── validate_migrations.py   # 17-check local acceptance harness (real Postgres)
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
   - `HCM_DATABASE_URL` (pooled DB connection string, ETL only)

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
(path prefix = the caller's `employee_id`) and `hr_admin`.

**Verify (T1 acceptance):** upload a file via Dashboard → Storage (or the app),
generate a signed URL — it downloads. Strip the `?token=…` query and request
the object URL directly → Supabase returns **403**.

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
   - Redirect URLs: add your Vercel domain + `http://localhost:3000/**`

### Post-login role mapping + custom JWT claims

Migration `00012_harden_sso_jwt_hook.sql` hardens
`public.custom_access_token_hook` (originally installed by migration 00009):

- only maps Azure-provider logins, using the verified email in
  `claims.email`, to an `employees` row,
- resolves the role from `user_roles`,
- injects `user_role`, `employee_id`, `department_id` into Azure access tokens.

Activate it in **Authentication → Hooks → Customize Access Token (JWT) claims**
→ select `custom_access_token_hook` (or `supabase/config.toml`:

```toml
[auth.hook.custom_access_token]
enabled = true
uri = "pg-functions://postgres/public/custom_access_token_hook"
```

### Wire the two demo accounts

For each SSO-enabled colleague, insert a `user_roles` row once their auth user
exists (first SSO login creates it):

```sql
-- find the auth user created by the first SSO login
select u.id, u.email from auth.users u where u.email like '%@premiumbposolutions.com';

-- map it to an employee + role
insert into public.user_roles (user_id, employee_id, role)
values ('<auth-user-id>', '<employee-uuid>', 'hr_admin')   -- or 'employee' / 'manager'
on conflict (user_id) do update set role = excluded.role;
```

**Verify (T2 acceptance):** log in with both team accounts on staging; decode
the JWT at <https://jwt.io> — it shows `user_role`, `employee_id`,
`department_id`.

### 2b. Demo review accounts (password sign-in, no SSO required)

For the sprint review you don't need Entra wiring — the login page has a
**“Sign in with demo account”** form (email + password, regular Supabase
Auth). Create the two review users once:

1. Dashboard → **Authentication → Users → Add user**
   * `noor.shah@premiumbposolutions.com` — employee scope (create & confirm)
   * `sana.malik@premiumbposolutions.com` — HR admin scope
2. Dashboard → **SQL Editor** → run `supabase/demo_user_roles.sql`
   (maps Sana → `hr_admin`, Noor → `employee` in `user_roles`; the JWT hook
   picks the roles up on next login).

Sign in as **Noor** to show an employee's RLS scope (own attendance, own
leave), then as **Sana** to show the full HR view (all employees, audit
trail, balance adjustments that write audited diffs).

---

## 3. Frontend (Next.js)

```bash
cd hcm-platform
npm install
cp .env.example .env.local    # fill NEXT_PUBLIC_SUPABASE_URL / ANON_KEY
npm run dev                  # http://localhost:3000
```

- **Demo mode**: with no env vars (or not signed in) the UI renders the bundled
  fixture (1 executive, 2 managers, 5 employees) — same shapes as the
  generated types, so screens assemble with no schema errors (HCM-T5
  acceptance).
- **Live mode**: signed-in users read from `directory_profiles` / tables
  under their RLS scope (all read policies are `to authenticated`, so the
  top-bar pill shows “Demo data” until you sign in at `/login`).
- **Screens**: Dashboard (interactive graphs: attendance trend vs the 90%
  target, headcount by department; approvals inbox), Directory, Org Chart,
  **Attendance** (`/attendance` — trend + status-mix charts, daily punch
  records, and the **regularisation approval workflow**: employees request a
  correction, managers/HR approve or reject it — approving updates
  `attendance_daily` and writes an audited diff), **Leave Management**
  (`/leave` — requests with inline approve/reject, balances, holidays),
  **HR Tasks** (`/hr-tasks` — hierarchy integrity checks, immutable audit
  trail, audited balance adjustments), and the ESS **Profile**.
- Approval endpoints (live mode, all writes RLS-scoped):
  - `POST /api/attendance-approvals` — raise a regularisation request (self)
  - `POST /api/attendance-approvals/decide` — approve/reject (manager/HR;
    approval applies the correction to `attendance_daily`)
  - `POST /api/leave-requests/decide` — approve/reject leave (manager/HR;
    approval moves the days from pending to used on the balance)
- The ESS **Document Viewer** fetches `GET /api/documents/<id>/signed-url`,
  which calls `storage.createSignedUrl('employee-documents', path)` (1 h
  expiry). Owner/HR isolation is enforced by Storage RLS.

### Regenerate TypeScript types after schema changes (HCM-T5)

```bash
npx supabase gen types typescript \
  --project-id <staging-ref> --schema public \
  > src/types/database.types.ts
```

---

## 4. Python ETL (HCM-T6 / T7 / T10)

```bash
cd hcm-platform
pip install -r etl/requirements.txt      # pandas, psycopg2-binary, python-dotenv

export HCM_DATABASE_URL="postgresql://postgres.<ref>:<pwd>@<region>.pooler.supabase.com:6543/postgres"
export HCM_LEGACY_DATA_DIR=./etl/sample_legacy_data   # real HR exports go here

python -m etl.run_etl --audit-only   # T6: write exception_log.md/.csv, load nothing
python -m etl.run_etl               # full pipeline: audit → clean → load → validate → reconcile
```

Sample dataset: 31 roster rows — 10 original (with the planted dirty rows for
the exception log) plus **20 clean hires (EMP-0011…EMP-0030)** across AI &
Revenue Operations, People & Culture, and Finance. After `seed.sql` + ETL the
staging directory shows ~30 employees.

Pipeline order (HCM-T7): `locations → departments → employees →
employee_confidential → leave_balances → holidays` — all deterministic
`INSERT … ON CONFLICT` UPSERTs keyed on `employee_code` / natural keys, so an
immediate re-run produces **0 errors and 0 duplicate records**.

Outputs land in `etl/outputs/`:

| File | Purpose |
|---|---|
| `exception_log.md` / `.csv` | T6 written exception log (dirty row, value, proposed rule) |
| `etl_run_*.log` | structured JSON-lines execution log |
| `reconciliation_report.md` | T10 legacy-vs-staging parity (headcount, departments, balances) |

Cleaning rules (each corresponds to an exception-log entry):
duplicate employee codes → keep ISO-date canonical row; non-corporate emails →
row excluded pending HR confirmation; orphan manager refs → loaded with
`manager_id NULL` + flagged; mixed date formats → ISO-normalized (day-first);
negative balances → clamped to 0; over-subscribed `used_days` → clamped to
entitlement+carryover.

---

## 5. Deploy to Vercel

1. Push the repo to the shared Git remote.
2. Vercel → *Add New Project* → import repo (root: `hcm-platform`,
   framework auto-detected).
3. Environment variables (Production + Preview):
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   (staging values for the Preview environment, prod project keys for Production).
4. Add `https://<your-vercel-domain>` to Supabase *Authentication → URL
   Configuration → Redirect URLs*.
5. Custom domain `hcm.premiumbposolutions.com`: Vercel → Project → Domains →
   add, then point the CNAME at `cname.vercel-dns.com` at your DNS provider.

---

## 6. Acceptance verification (run locally against real Postgres)

```bash
pip install pgserver psycopg2-binary    # embedded Postgres for the harness
python scripts/validate_migrations.py   # 17/17 checks must pass
python scripts/run_etl_local.py         # ETL twice → idempotency PASS
```

Ticket → check mapping:

| Ticket | Verified by |
|---|---|
| HCM-T1 storage | A-series + Storage section above (signed URL OK / direct 403) |
| HCM-T2 SSO/JWT | `custom_access_token_hook` test E1; jwt.io decode |
| HCM-T3 DDL | A1 — all migrations apply cleanly with FKs, enums, timestamps |
| HCM-T4 RLS | B1–B6 — employee sees 0 peer `employee_confidential`, full directory |
| HCM-T5 types/seed | demo mode UI + `tsc --noEmit`; regenerate against staging |
| HCM-T6 audit | `etl/outputs/exception_log.md` (10 planted dirty rows caught) |
| HCM-T7 ETL | run 2 → 0 errors, 0 duplicates |
| HCM-T8 org chart | C1–C3 — 0 circular loops, 0 orphans; indexes in `00006` |
| HCM-T9 audit logs | D1–D3 — JSONB before/after diff with `auth.uid()`; UPDATE denied |
| HCM-T10 reconciliation | `reconciliation_report.md` — 100% numeric parity |

---

## 7. Common issues

| Symptom | Fix |
|---|---|
| App shows “Demo data” pill | `NEXT_PUBLIC_SUPABASE_URL` / `ANON_KEY` missing in `.env.local` (restart dev server after edit) |
| Directory empty with “Live Postgres” pill | user is not authenticated (`/login`) or no employees seeded — run `seed.sql` / ETL |
| Signed URL returns 403 | file path must be `employee-documents/<employee_id>/...`; check Storage RLS + `employee_id` claim in the JWT |
| ETL `permission denied` | you used the direct (5432) URL with a role that lacks table grants — use the pooled URL / postgres role |
| `supabase db push` says project has drift | run `supabase db diff` first; migrations were authored to apply to a fresh project |
