#!/usr/bin/env python3
"""
Local acceptance harness for the HCM Supabase migrations.

Boots an embedded Postgres (pgserver), applies the platform shim + all
versioned migrations + seed, then runs the Sprint 1 acceptance checks:

  A. Migrations + seed deploy cleanly (and seed re-run => 0 errors, 0 new rows)
  B. HCM-T4  RLS: standard employee sees 0 peer employee_confidential rows,
                  full rows on directory_profiles
  C. HCM-T8  validate_org_integrity(): 0 circular loops, 0 orphan nodes
  D. HCM-T9  audit trigger writes before/after diff; UPDATE audit_logs denied
  E. JWT hook (HCM-T2) injects user_role / employee_id / department_id claims
"""
import json
import pathlib
import sys

import pgserver
import psycopg2

ROOT = pathlib.Path(__file__).resolve().parent.parent
MIGRATIONS = ROOT / "supabase" / "migrations"
SHIM = ROOT / "supabase" / "local_shim.sql"
SEED = ROOT / "supabase" / "seed.sql"

NOOR = "aaaa0003-0000-4000-8000-000000000003"      # employee (no HR role)
NOOR_USER = "99999999-9999-4999-8999-999999999991"  # auth.users id for Noor
HR_SANA = "aaaa0005-0000-4000-8000-000000000005"    # hr_admin
HR_USER = "99999999-9999-4999-8999-999999999992"

results = []


def check(name, ok, detail=""):
    results.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + (f" — {detail}" if detail else ""))


def main():
    db = pgserver.get_server("/tmp/hcm-pgdata", cleanup_mode=None)
    conn = psycopg2.connect(db.get_uri())
    conn.autocommit = True
    cur = conn.cursor()

    def run(sql):
        cur.execute(sql)

    def scalar(sql):
        run(sql)
        row = cur.fetchone()
        return row[0] if row else None

    # ---------------------------------------------------------------- A. apply
    try:
        run(open(SHIM).read())
        for m in sorted(MIGRATIONS.glob("*.sql")):
            run(open(m).read())
        check("A1: all migrations applied cleanly", True)
    except Exception as exc:  # noqa: BLE001
        check("A1: migrations failed", False, str(exc)[:400])
        return finish()

    run(open(SEED).read())
    before = scalar("select count(*) from public.employees")
    run(open(SEED).read())  # idempotency: seed again
    after = scalar("select count(*) from public.employees")
    check("A2: seed re-run produces 0 duplicates", before == after,
          f"employees {before} -> {after}")

    total = scalar("select count(*) from public.employees")
    roots = scalar("select count(*) from public.employees where manager_id is null")
    check("A3: fixture = 8 employees, exactly 1 root", total == 8 and roots == 1,
          f"total={total}, roots={roots}")

    # ------------------------------------------------------- B. RLS (HCM-T4)
    run(f"""
        insert into auth.users (id, email) values
          ('{NOOR_USER}', 'noor.shah@premiumbposolutions.com'),
          ('{HR_USER}',  'sana.malik@premiumbposolutions.com')
        on conflict (id) do nothing;
    """)
    run(f"""
        insert into public.user_roles (user_id, employee_id, role) values
          ('{NOOR_USER}', '{NOOR}', 'employee'),
          ('{HR_USER}', '{HR_SANA}', 'hr_admin')
        on conflict (user_id) do nothing;
    """)

    claims = json.dumps({
        "sub": NOOR_USER, "role": "authenticated", "user_role": "employee",
        "employee_id": NOOR,
        "department_id": "44444444-4444-4444-8444-444444444444",
    })
    run("reset role;")
    run("set role authenticated;")
    run(f"select set_config('request.jwt.claims', '{claims}', false);")

    conf_all = scalar("select count(*) from public.employee_confidential")
    dir_rows = scalar("select count(*) from public.directory_profiles")
    peer_leave = scalar(
        f"select count(*) from public.leave_requests where employee_id <> '{NOOR}'"
    )
    peer_att = scalar(
        f"select count(*) from public.attendance_daily where employee_id <> '{NOOR}'"
    )
    check("B1: standard employee sees 0 rows in employee_confidential",
          conf_all == 0, f"got {conf_all}")
    check("B2: standard employee sees full directory_profiles", dir_rows == 8,
          f"got {dir_rows}")
    check("B3: standard employee sees 0 peer leave_requests", peer_leave == 0,
          f"got {peer_leave}")
    check("B4: standard employee sees 0 peer attendance_daily", peer_att == 0,
          f"got {peer_att}")

    # HR admin sees confidential rows
    run("reset role;")
    run("set role authenticated;")
    hr_claims = json.dumps({"sub": HR_USER, "role": "authenticated",
                            "user_role": "hr_admin", "employee_id": HR_SANA})
    run(f"select set_config('request.jwt.claims', '{hr_claims}', false);")
    run(f"""
        insert into public.employee_confidential (employee_id, national_id, bank_iban, base_salary)
        values ('{NOOR}', '42201-1234567-1', 'PK36SCBL0000001123456702', 145000)
        on conflict (employee_id) do nothing;
    """)
    hr_view = scalar("select count(*) from public.employee_confidential")
    check("B5: hr_admin sees confidential rows", hr_view >= 1, f"got {hr_view}")

    # manager scope: Abdullah (Noor's manager) sees Noor's leave requests
    run("reset role;")
    run("set role authenticated;")
    mgr_claims = json.dumps({
        "sub": NOOR_USER, "role": "authenticated", "user_role": "manager",
        "employee_id": "aaaa0002-0000-4000-8000-000000000002",
    })
    run(f"select set_config('request.jwt.claims', '{mgr_claims}', false);")
    mgr_leave = scalar(
        f"select count(*) from public.leave_requests where employee_id = '{NOOR}'"
    )
    check("B6: manager sees direct reports' leave_requests", mgr_leave >= 1,
          f"got {mgr_leave}")

    run("reset role;")
    run("select set_config('request.jwt.claims', '{}', false);")

    # ------------------------------------------- C. org integrity (HCM-T8)
    issues = scalar("select count(*) from public.validate_org_integrity()")
    check("C1: validate_org_integrity() returns 0 findings", issues == 0,
          f"got {issues}")

    # inject a cycle to prove detection works, then repair
    run("""
      update public.employees set manager_id = 'aaaa0008-0000-4000-8000-000000000008'
       where id = 'aaaa0005-0000-4000-8000-000000000005';
      update public.employees set manager_id = 'aaaa0005-0000-4000-8000-000000000005'
       where id = 'aaaa0008-0000-4000-8000-000000000008';
    """)
    cycles = scalar(
        "select count(*) from public.validate_org_integrity() where check_name = 'circular_loop'"
    )
    check("C2: injected cycle IS detected", cycles >= 1, f"got {cycles}")
    run("""
      update public.employees set manager_id = 'aaaa0001-0000-4000-8000-000000000001'
       where id = 'aaaa0005-0000-4000-8000-000000000005';
      update public.employees set manager_id = 'aaaa0005-0000-4000-8000-000000000005'
       where id = 'aaaa0008-0000-4000-8000-000000000008';
    """)
    issues2 = scalar("select count(*) from public.validate_org_integrity()")
    check("C3: after repair, 0 findings", issues2 == 0, f"got {issues2}")

    # ------------------------------------------------- D. audit (HCM-T9)
    run("set role authenticated;")
    run(f"select set_config('request.jwt.claims', '{hr_claims}', false);")
    run("update public.employees set phone = '+92 300 9990003' where employee_code = 'EMP-0003';")
    run("reset role;")
    diff = scalar("""
      select (old_data->>'phone') || ' -> ' || (new_data->>'phone')
      from public.audit_logs
      where table_name = 'employees' and action = 'UPDATE'
      order by changed_at desc limit 1
    """)
    check("D1: audit trigger writes before/after diff",
          diff == "+92 300 1110003 -> +92 300 9990003", f"got {diff!r}")
    changed_by = scalar("""
      select changed_by::text from public.audit_logs
      where table_name = 'employees' and action = 'UPDATE'
      order by changed_at desc limit 1
    """)
    check("D2: audit row captures auth.uid()", changed_by == HR_USER,
          f"got {changed_by}")

    run("set role authenticated;")
    denied = False
    try:
        run("update public.audit_logs set action = 'DELETE';")
    except Exception:  # noqa: BLE001
        denied = True
    finally:
        run("reset role;")
    check("D3: UPDATE audit_logs denied (immutable)", denied)

    # self-update of protected columns by non-HR fails
    run("set role authenticated;")
    run(f"select set_config('request.jwt.claims', '{claims}', false);")
    denied2 = False
    try:
        run(f"update public.employees set title = 'CTO' where id = '{NOOR}';")
    except Exception:  # noqa: BLE001
        denied2 = True
    finally:
        run("reset role;")
    check("D4: non-HR cannot change protected employee columns", denied2)

    # ------------------------------------------------ E. JWT hook (HCM-T2)
    event = json.dumps({
        "user_id": NOOR_USER,
        "claims": {
            "sub": NOOR_USER,
            "role": "authenticated",
            "email": "noor.shah@premiumbposolutions.com",
            "app_metadata": {"provider": "azure"},
        },
    })
    run("set role supabase_auth_admin;")
    run(f"select (public.custom_access_token_hook('{event}') -> 'claims')::text")
    out = cur.fetchone()[0]
    run("reset role;")
    ok_claims = (
        '"user_role": "employee"' in out and f'"employee_id": "{NOOR}"' in out
    )
    check("E1: JWT hook injects user_role + employee_id", ok_claims, out[:160])

    non_sso_event = json.dumps({
        "user_id": NOOR_USER,
        "claims": {
            "sub": NOOR_USER,
            "role": "authenticated",
            "email": "noor.shah@premiumbposolutions.com",
            "app_metadata": {"provider": "email"},
        },
    })
    run(
        f"select (public.custom_access_token_hook('{non_sso_event}') -> 'claims')::text"
    )
    non_sso_claims = cur.fetchone()[0]
    check(
        "E2: non-Azure provider receives no mapped claims",
        '"employee_id"' not in non_sso_claims and '"user_role"' not in non_sso_claims,
        non_sso_claims[:160],
    )

    return finish()


def finish():
    failed = [r for r in results if not r[1]]
    print("\n" + "=" * 60)
    print(f"{len(results) - len(failed)}/{len(results)} acceptance checks passed")
    if failed:
        print("FAILED:", ", ".join(f[0] for f in failed))
        sys.exit(1)
    print("ALL CHECKS PASSED")


if __name__ == "__main__":
    main()
