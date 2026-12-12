# Microsoft Entra ID sign-in setup

This guide connects the HCM Platform to Supabase Auth using Microsoft Entra
ID and deploys the connection to Vercel. It uses Ahsan Ali
(`ahsanaliko9456@gmail.com`) as the example staging employee.

The sign-in path is:

1. The user chooses **Sign in with Corporate SSO (Microsoft Entra ID)** in the
   HCM app.
2. Supabase Auth redirects the user to Microsoft Entra ID.
3. Entra returns the user to Supabase, which returns an OAuth code to the HCM
   app's `/auth/callback` route.
4. The callback validates the Azure provider and verified email, finds the
   matching active employee, and creates or verifies the user's `user_roles`
   mapping.
5. The app reads Supabase Postgres using the signed-in user's session and RLS.
 
## Important: use staging for test accounts

The example seed and role scripts in this guide are for **staging only**.
Do not run them against production or an ETL target.

Before starting, identify:

- The Supabase **staging project** and its project reference.
- The Vercel deployment URL and whether it is a Preview or Production
  deployment.
- The Entra tenant that contains the HCM app registration.
- An Entra account for Ahsan. If he is outside the tenant, he must be invited
  as a guest and permitted to use the app.

The email returned by Entra must match the employee's `work_email` in Supabase.
For Ahsan, the expected email is `ahsanaliko9456@gmail.com`.

## 1. Prepare the Supabase staging database

Apply the project migrations to the staging project before enabling sign-in.
From the project directory, the CLI path is:

```powershell
supabase login
supabase link --project-ref <staging-project-ref>
supabase db push
```

Apply the base seed and the optional test employee seed after the migrations:

```powershell
psql "$env:HCM_DATABASE_URL" -f supabase/seed.sql
psql "$env:HCM_DATABASE_URL" -f supabase/seed_entra_test_users.sql
```

Alternatively, run the migration files in numeric order and then those seed
files in the Supabase SQL Editor. The test employee seed creates staging rows
for Ahsan and Ameed; it expects the base seed's department and location rows
to exist first.

Every SSO callback requires `SUPABASE_SERVICE_ROLE_KEY` to look up the
employee and verify or initialize the role mapping. Sign-in fails if that key
is missing. Keep this key server-side only.

## 2. Register the HCM app in Microsoft Entra ID

1. Open **Microsoft Entra admin center → Identity → Applications → App
   registrations → New registration**.
2. Name the app, for example `HCM Platform`.
3. Select **Accounts in this organizational directory only (Single tenant)**,
   consistent with the project's configuration.
4. Under **Redirect URI**, choose **Web** and enter the Supabase provider
   callback:

   ```text
   https://<staging-project-ref>.supabase.co/auth/v1/callback
   ```

   This is the **Entra-to-Supabase** callback. It is different from the
   **Supabase-to-HCM** callback configured in the next section.
5. Register the app. Copy its **Application (client) ID** and **Directory
   (tenant) ID**.
6. Under **Certificates & secrets**, create a client secret. Store the secret
   in your team's approved secret vault. Do not commit it or paste it into
   chat, source code, or a public issue.
7. If the Enterprise Application has **Assignment required?** enabled, assign
   Ahsan (or his guest account) to the application. For an external Gmail
   identity in a single-tenant setup, invite it into the tenant as a guest
   first.

## 3. Configure the Azure provider in Supabase

In the staging Supabase project:

1. Open **Authentication → Sign In / Providers → Azure (Microsoft)**.
2. Enable the provider.
3. Enter:
   - **Client ID**: the Entra Application (client) ID.
   - **Client Secret**: the secret created above.
   - **Azure Tenant URL**:

     ```text
     https://login.microsoftonline.com/<tenant-id>/v2.0
     ```

4. Save the provider settings.

The app requests the `email` scope. The callback only accepts an authenticated
Azure-provider session with a verified email that matches an active employee
record.

## 4. Configure Supabase redirect URLs

In **Supabase → Authentication → URL Configuration**:

1. Set **Site URL** to the Vercel app's canonical domain, for example:

   ```text
   https://<your-vercel-domain>
   ```

2. Add the HCM application callback to **Redirect URLs**:

   ```text
   https://<your-vercel-domain>/auth/callback
   ```

3. Optionally add the local development callback:

   ```text
   http://localhost:3000/auth/callback
   ```

Use the exact deployed hostname and HTTPS. Do not confuse this application
callback with the Entra redirect URI from step 2.

## 5. Enable the custom access-token hook

After applying the migrations, open **Supabase → Authentication → Hooks →
Customize Access Token (JWT) claims** and select
`public.custom_access_token_hook`.

This hook adds the mapped employee and role claims used by RLS. The related
SQL setup is in migrations `00009`, `00012`, and `00018`. Confirm that the
latest hardening migration has been applied before enabling the hook.

Do not paste access tokens into online JWT decoders. If you need to inspect
claims, decode them locally and never share the token.

## 6. Set Vercel environment variables

In **Vercel → Project → Settings → Environment Variables**, add the values
from the **same staging Supabase project**:

| Variable | Purpose | Exposure |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL | Public |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase browser/server client key; RLS still applies | Public |
| `SUPABASE_SERVICE_ROLE_KEY` | Trusted server-side SSO role setup and approved workflows | **Secret; server-only** |

Set them for the environment serving the app:

- **Preview** for a Vercel preview deployment.
- **Production** for the production deployment.

If both environments should connect to staging, set the staging values in both.
If Production should use a separate production database, use that project's
values there instead. Never add `NEXT_PUBLIC_` to the service-role key.

Save the variables and redeploy. Vercel does not apply changed environment
variables to an already-built deployment. A local `.env.local` file affects
only local development.

For the local app, copy `.env.example` to `.env.local` and fill in the same
variables with the appropriate project values.

## 7. First sign-in for Ahsan

1. Confirm `supabase/seed_entra_test_users.sql` has been run in staging and
   Ahsan's employee row is active.
2. Open the **deployed Vercel app**, not the Supabase dashboard, and choose
   **Sign in with Corporate SSO (Microsoft Entra ID)**.
3. Choose or enter `ahsanaliko9456@gmail.com` in Microsoft's sign-in flow.
   Complete any tenant invitation, MFA, or consent steps required by your
   organization.
4. Entra should return to Supabase, then the app's `/auth/callback`. The app
   verifies the provider/email, matches the employee, initializes the default
   `employee` role, refreshes the session, and redirects to the dashboard.

If the callback reports that no active employee matches the verified email,
check the Entra account's email and the `employees.work_email` value. They
must match. If it reports that Supabase is not configured or role
initialization failed, check the Vercel environment variables—especially the
server-only service-role key—and redeploy.

## 8. Assign and verify test roles

The first successful callback creates an `employee` mapping for Ahsan. To
ensure all listed test users have their intended roles, run
`supabase/demo_user_roles.sql` in the **staging** Supabase SQL Editor **after
those users have completed their first Entra sign-in**.

That script upserts role mappings for multiple test accounts:

- Ahsan Ali: `employee`
- Noor Hassan Shah: `employee`
- Muhammad Abdullah: `manager`
- Ameed Qureshi: `hr_admin`
- Sana Malik: `hr_admin` (optional review account)

Because it changes multiple accounts, run it only in the intended staging
project. Sign out and back in after running it so the user's session receives
the updated role claim.

Verify Ahsan's mapping in the SQL Editor:

```sql
select
  u.email,
  e.employee_code,
  e.employment_status,
  ur.role,
  ur.employee_id
from auth.users u
join public.user_roles ur on ur.user_id = u.id
join public.employees e on e.id = ur.employee_id
where lower(u.email) = lower('ahsanaliko9456@gmail.com');
```

Expect one row, an active employee, and role `employee`.

## 9. Confirm the dashboard is using live data

After signing in:

1. Open the dashboard and `/attendance`.
2. Confirm the **Demo data** banner is gone. The app falls back to fixtures
   when Supabase environment variables are missing or there is no active
   Supabase user session.
3. Remember that RLS limits Ahsan to data his `employee` role may access.
   Ahsan should not see HR-only links or company-wide records.
4. A live dashboard can still have empty widgets if there are no database
   rows visible to Ahsan. For example, attendance history requires rows in
   `attendance_daily` for his employee ID.

To test an attendance correction, submit a regularisation request from an
employee session, then sign in as an authorized manager or HR approver and
approve it. Verify the request in `attendance_adjustments`, the resulting
record in `attendance_daily`, and the audit entry in `audit_logs`. Applying
an approved correction requires the Vercel `SUPABASE_SERVICE_ROLE_KEY`.
Test with staging data only.

## Troubleshooting

| Symptom | Check |
|---|---|
| **Demo data** banner remains | Confirm Vercel URL and anon key match the target project, the correct Preview/Production environment is configured, the new deployment is active, and the user completed Entra sign-in in this app. |
| Sign-in button is disabled | The browser app does not have both public Supabase environment variables; check Vercel settings and redeploy. |
| Entra reports redirect URI mismatch | The Entra app registration must contain the Supabase `/auth/v1/callback` URI exactly. |
| Supabase reports redirect URL not allowed | Add the Vercel `/auth/callback` URL under Supabase Authentication URL Configuration. |
| Callback says no active employee matches | Check that the employee seed exists, is active, and its `work_email` exactly matches the verified Entra email. |
| Callback says service-role key is required | Add `SUPABASE_SERVICE_ROLE_KEY` to the Vercel environment and redeploy. Keep it server-only. |
| Banner is gone but dashboard is empty | The app is likely live; check that employee data exists and that the user's `user_roles` mapping and RLS scope are correct. |
| Ahsan cannot see HR modules or approve company-wide requests | This is expected for his `employee` role. Use the designated HR or manager account for those tasks. |

## Related project files

- [SETUP.md](./SETUP.md) — Supabase, SSO, Vercel, and database setup.
- [supabase/seed_entra_test_users.sql](./supabase/seed_entra_test_users.sql) —
  staging-only test employee records.
- [supabase/demo_user_roles.sql](./supabase/demo_user_roles.sql) — test role
  mappings; run only after the Auth users exist.
- [src/app/auth/callback/route.ts](./src/app/auth/callback/route.ts) — OAuth
  code exchange and employee/role mapping.
