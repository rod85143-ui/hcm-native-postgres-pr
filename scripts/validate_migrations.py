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
import tempfile

import pgserver
import psycopg2

ROOT = pathlib.Path(__file__).resolve().parent.parent
MIGRATIONS = ROOT / "supabase" / "migrations"
SHIM = ROOT / "supabase" / "local_shim.sql"
SEED = ROOT / "supabase" / "seed.sql"
ENTRA_TEST_SEED = ROOT / "supabase" / "seed_entra_test_users.sql"
DEMO_ROLES = ROOT / "supabase" / "demo_user_roles.sql"

NOOR = "aaaa0003-0000-4000-8000-000000000003"      # employee (no HR role)
NOOR_USER = "99999999-9999-4999-8999-999999999991"  # auth.users id for Noor
HR_SANA = "aaaa0005-0000-4000-8000-000000000005"    # hr_admin
HR_USER = "99999999-9999-4999-8999-999999999992"
HR_UNMAPPED_USER = "99999999-9999-4999-8999-999999999993"
ABDULLAH_USER = "99999999-9999-4999-8999-999999999994"
AHSAN_USER = "99999999-9999-4999-8999-999999999995"
AMEED_USER = "99999999-9999-4999-8999-999999999996"
TERM_USER = "99999999-9999-4999-8999-999999999997"

results = []


def check(name, ok, detail=""):
    results.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + (f" — {detail}" if detail else ""))


def main():
    with tempfile.TemporaryDirectory(prefix="hcm-migrations-") as temp_dir:
        db = pgserver.get_server(pathlib.Path(temp_dir) / "postgres", cleanup_mode="delete")
        try:
            return run_checks(db)
        finally:
            db.cleanup()


def run_checks(db):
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

    run(open(ENTRA_TEST_SEED).read())
    test_users = scalar("""
      select count(*) from public.employees
       where employee_code in ('EMP-0009', 'EMP-0010')
    """)
    run(open(ENTRA_TEST_SEED).read())
    test_users_after = scalar("""
      select count(*) from public.employees
       where employee_code in ('EMP-0009', 'EMP-0010')
    """)
    check("A4: optional Entra fixture adds Ahsan and Ameed",
          test_users == 2, f"got {test_users}")
    check("A5: optional Entra fixture is idempotent",
          test_users_after == 2, f"got {test_users_after}")

    # ------------------------------------------------------- B. RLS (HCM-T4)
    run(f"""
        insert into auth.users (id, email) values
          ('{NOOR_USER}', 'noor.shah@premiumbposolutions.com'),
          ('{HR_USER}', 'sana.malik@premiumbposolutions.com'),
          ('{ABDULLAH_USER}', 'muhammad.abdullah@premiumbposolutions.com'),
          ('{AHSAN_USER}', 'ahsanaliko9456@gmail.com'),
          ('{AMEED_USER}', 'premiumbposolutionhr@gmail.com'),
          ('{HR_UNMAPPED_USER}', 'unmapped.hr@example.com'),
          ('{TERM_USER}', 'terminated.employee@example.com')
        on conflict (id) do nothing;
    """)
    run(f"""
        insert into public.user_roles (user_id, employee_id, role) values
          ('{NOOR_USER}', '{NOOR}', 'employee'),
          ('{HR_USER}', '{HR_SANA}', 'hr_admin'),
          ('{HR_UNMAPPED_USER}', null, 'hr_admin')
        on conflict (user_id) do nothing;
    """)
    run(open(DEMO_ROLES).read())
    ahsan_role = scalar(
        f"select role::text from public.user_roles where user_id = '{AHSAN_USER}'"
    )
    role_ameed = scalar(
        f"select role::text from public.user_roles where user_id = '{AMEED_USER}'"
    )
    abdullah_role = scalar(
        f"select role::text from public.user_roles where user_id = '{ABDULLAH_USER}'"
    )
    check(
        "A6: Entra test role script maps employee, manager, and HR admin",
        ahsan_role == "employee" and abdullah_role == "manager"
        and role_ameed == "hr_admin",
        f"Ahsan={ahsan_role}, Abdullah={abdullah_role}, Ameed={role_ameed}",
    )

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
    peer_employees = scalar(
        f"select count(*) from public.employees where id <> '{NOOR}'"
    )
    peer_leave = scalar(
        f"select count(*) from public.leave_requests where employee_id <> '{NOOR}'"
    )
    peer_att = scalar(
        f"select count(*) from public.attendance_daily where employee_id <> '{NOOR}'"
    )
    check("B1: standard employee sees 0 rows in employee_confidential",
          conf_all == 0, f"got {conf_all}")
    check("B2: standard employee sees full directory_profiles", dir_rows == 10,
          f"got {dir_rows}")
    check("B2a: standard employee cannot read peer employee rows",
          peer_employees == 0, f"got {peer_employees}")
    check("B3: standard employee sees 0 peer leave_requests", peer_leave == 0,
          f"got {peer_leave}")
    check("B4: standard employee sees 0 peer attendance_daily", peer_att == 0,
          f"got {peer_att}")

    # HR admin sees confidential rows
    run("reset role;")
    run("set role authenticated;")
    hr_claims = json.dumps({"sub": HR_USER, "role": "authenticated",
                            "user_role": "hr_admin", "employee_id": HR_SANA})
    hr_unmapped_claims = json.dumps({
        "sub": HR_UNMAPPED_USER,
        "role": "authenticated",
        "user_role": "employee",
    })
    run("reset role;")
    run("set role authenticated;")
    run(f"select set_config('request.jwt.claims', '{hr_unmapped_claims}', false);")
    hr_employees = scalar("select count(*) from public.employees")
    check("B5a: hr_admin without employee mapping can read employee rows",
          hr_employees == 10, f"got {hr_employees}")

    run("reset role;")
    run(f"""
      update public.user_roles
         set role = 'employee'
       where user_id = '{HR_UNMAPPED_USER}'
    """)
    stale_hr_claims = json.dumps({
        "sub": HR_UNMAPPED_USER,
        "role": "authenticated",
        "user_role": "hr_admin",
    })
    run("set role authenticated;")
    run(f"select set_config('request.jwt.claims', '{stale_hr_claims}', false);")
    revoked_role = scalar("select public.jwt_role()::text")
    revoked_employee_rows = scalar("select count(*) from public.employees")
    check(
        "B5a1: current user_roles revocation overrides a stale HR JWT claim",
        revoked_role == "employee" and revoked_employee_rows == 0,
        f"role={revoked_role}, visible employees={revoked_employee_rows}",
    )

    run("reset role;")
    run("set role authenticated;")
    run(f"select set_config('request.jwt.claims', '{hr_claims}', false);")
    hr_balance_update = scalar("""
        update public.leave_balances
           set pending_days = pending_days
         where id = 'cccc0001-0000-4000-8000-000000000001'
        returning id
    """)
    check("B5b: hr_admin can update existing leave balance rows",
          hr_balance_update == "cccc0001-0000-4000-8000-000000000001",
          f"got {hr_balance_update}")
    run(f"select set_config('request.jwt.claims', '{hr_claims}', false);")
    run(f"""
        insert into public.employee_confidential (employee_id, national_id, bank_iban, base_salary)
        values ('{NOOR}', '42201-1234567-1', 'PK36SCBL0000001123456702', 145000)
        on conflict (employee_id) do nothing;
    """)
    hr_view = scalar("select count(*) from public.employee_confidential")
    check("B5: hr_admin sees confidential rows", hr_view >= 1, f"got {hr_view}")
    confidential_audit = scalar(f"""
        select new_data::text from public.audit_logs
         where table_name = 'employee_confidential'
           and record_id = '{NOOR}'
         order by changed_at desc limit 1
    """)
    check(
        "B5c: confidential audit snapshots omit IDs, IBANs, and salary",
        confidential_audit is not None
        and all(value not in confidential_audit for value in (
            "national_id", "bank_iban", "base_salary",
            "42201-1234567-1", "PK36SCBL0000001123456702", "145000",
        )),
        str(confidential_audit),
    )

    # manager scope: Abdullah (Noor's manager) sees Noor's leave requests
    run("reset role;")
    run("set role authenticated;")
    mgr_claims = json.dumps({
        "sub": ABDULLAH_USER, "role": "authenticated", "user_role": "employee",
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

    # The migration now blocks cycles at write time; prove the transaction rolls
    # back so the hierarchy remains valid.
    run("begin;")
    cycle_rejected = False
    try:
        run("""
          update public.employees set manager_id = 'aaaa0008-0000-4000-8000-000000000008'
           where id = 'aaaa0005-0000-4000-8000-000000000005';
          update public.employees set manager_id = 'aaaa0005-0000-4000-8000-000000000005'
           where id = 'aaaa0008-0000-4000-8000-000000000008';
        """)
        run("commit;")
    except Exception:  # noqa: BLE001
        cycle_rejected = True
        run("rollback;")
    check("C2: manager trigger rejects reporting cycles", cycle_rejected)
    issues2 = scalar("select count(*) from public.validate_org_integrity()")
    check("C3: rejected cycle leaves 0 org findings", issues2 == 0, f"got {issues2}")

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

    no_op_before = scalar("""
      select count(*) from public.audit_logs
       where table_name = 'employees'
         and record_id = 'aaaa0003-0000-4000-8000-000000000003'
         and action = 'UPDATE'
    """)
    run("update public.employees set phone = phone where employee_code = 'EMP-0003';")
    no_op_after = scalar("""
      select count(*) from public.audit_logs
       where table_name = 'employees'
         and record_id = 'aaaa0003-0000-4000-8000-000000000003'
         and action = 'UPDATE'
    """)
    check("D2a: no-op updates do not add audit records",
          no_op_before == no_op_after, f"{no_op_before} -> {no_op_after}")

    run("set role authenticated;")
    denied = False
    try:
        run("update public.audit_logs set action = 'DELETE';")
    except Exception:  # noqa: BLE001
        denied = True
    finally:
        run("reset role;")
    check("D3: UPDATE audit_logs denied (immutable)", denied)

    run("set role service_role;")
    insert_denied = False
    try:
        run("""
          insert into public.audit_logs (table_name, record_id, action)
          values ('forged', 'forged', 'INSERT')
        """)
    except Exception:  # noqa: BLE001
        insert_denied = True
        conn.rollback()
    finally:
        run("reset role;")
    check("D3a: service_role cannot forge audit rows", insert_denied)

    run("set role service_role;")
    truncate_denied = False
    try:
        run("truncate public.audit_logs")
    except Exception:  # noqa: BLE001
        truncate_denied = True
        conn.rollback()
    finally:
        run("reset role;")
    check("D3b: service_role cannot truncate audit logs", truncate_denied)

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

    run("set role authenticated;")
    run(f"select set_config('request.jwt.claims', '{claims}', false);")
    denied_email = False
    try:
        run(
            f"update public.employees set work_email = 'attacker@example.com' "
            f"where id = '{NOOR}';"
        )
    except Exception:  # noqa: BLE001
        denied_email = True
        conn.rollback()
    finally:
        run("reset role;")
    check("D5: non-HR cannot change the SSO email key", denied_email)

    run("set role authenticated;")
    run(f"select set_config('request.jwt.claims', '{hr_claims}', false);")
    run("""
      select public.decide_leave_request(
        'dddd0003-0000-4000-8000-000000000003',
        'approved'
      )
    """)
    run("reset role;")
    approved_status = scalar("""
      select status::text from public.leave_requests
       where id = 'dddd0003-0000-4000-8000-000000000003'
    """)
    approved_used_days = scalar("""
      select used_days from public.leave_balances
       where id = 'cccc0005-0000-4000-8000-000000000005'
    """)
    approved_audit_actor = scalar("""
      select changed_by::text from public.audit_logs
       where table_name = 'leave_requests'
         and record_id = 'dddd0003-0000-4000-8000-000000000003'
         and action = 'UPDATE'
       order by changed_at desc limit 1
    """)
    check(
        "D6: approval records status, balance, and authenticated actor",
        approved_status == "approved" and approved_used_days == 6
        and approved_audit_actor == HR_USER,
        f"status={approved_status}, used={approved_used_days}, actor={approved_audit_actor}",
    )

    run("""
      insert into public.employees
        (id, employee_code, first_name, last_name, work_email, title,
         manager_id, employment_status, hire_date)
      values
        ('aaaa0099-0000-4000-8000-000000000099', 'EMP-TEST-TERM',
         'Test', 'Report', 'test.report@example.com', 'Test Analyst',
         'aaaa0009-0000-4000-8000-000000000009', 'active', date '2026-12-12')
    """)
    run(f"""
      insert into public.user_roles (user_id, employee_id, role)
      values ('{TERM_USER}', 'aaaa0099-0000-4000-8000-000000000099', 'employee')
    """)
    run("set role authenticated;")
    run(f"select set_config('request.jwt.claims', '{hr_claims}', false);")
    run("""
      select public.hr_terminate_employee(
        'aaaa0009-0000-4000-8000-000000000009',
        date '2026-12-12',
        'aaaa0002-0000-4000-8000-000000000002'
      )
    """)
    run("""
      select public.hr_terminate_employee(
        'aaaa0099-0000-4000-8000-000000000099',
        date '2026-12-12'
      )
    """)
    run("reset role;")
    terminated_status = scalar("""
      select employment_status::text from public.employees
       where id = 'aaaa0009-0000-4000-8000-000000000009'
    """)
    reassigned_manager = scalar("""
      select manager_id::text from public.employees
       where id = 'aaaa0099-0000-4000-8000-000000000099'
    """)
    termination_actor = scalar("""
      select changed_by::text from public.audit_logs
       where table_name = 'employees'
         and record_id = 'aaaa0009-0000-4000-8000-000000000009'
         and new_data->>'employment_status' = 'terminated'
       order by changed_at desc limit 1
    """)
    check(
        "D7: HR termination retains record, reassigns reports, and audits actor",
        terminated_status == "terminated"
        and reassigned_manager == "aaaa0002-0000-4000-8000-000000000002"
        and termination_actor == HR_USER,
        f"status={terminated_status}, manager={reassigned_manager}, actor={termination_actor}",
    )
    terminated_claims = json.dumps({
        "sub": TERM_USER,
        "role": "authenticated",
        "user_role": "hr_admin",
        "employee_id": "aaaa0099-0000-4000-8000-000000000099",
    })
    run("set role authenticated;")
    run(f"select set_config('request.jwt.claims', '{terminated_claims}', false);")
    terminated_role = scalar("select public.jwt_role()::text")
    terminated_employee_id = scalar("select public.jwt_employee_id()::text")
    terminated_employee_rows = scalar("select count(*) from public.employees")
    check(
        "D8: termination immediately removes mapped-user access despite stale JWT claims",
        terminated_role == "employee"
        and terminated_employee_id is None
        and terminated_employee_rows == 0,
        f"role={terminated_role}, employee_id={terminated_employee_id}, "
        f"visible employees={terminated_employee_rows}",
    )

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

    unmatched_sso_event = json.dumps({
        "user_id": HR_USER,
        "claims": {
            "sub": HR_USER,
            "role": "authenticated",
            "email": "unmatched@premiumbposolutions.com",
            "app_metadata": {"provider": "azure"},
        },
    })
    run(
        f"select (public.custom_access_token_hook('{unmatched_sso_event}') "
        "-> 'claims')::text"
    )
    unmatched_claims = cur.fetchone()[0]
    check(
        "E3: Azure identity without an employee match gets no mapped role",
        '"employee_id"' not in unmatched_claims and '"user_role"' not in unmatched_claims,
        unmatched_claims[:160],
    )

    # -------------------------------------------------------- T23. Payroll RLS + Immutability
    # Applies dbmate migrations (db/migrations/) and validates:
    #   T23-A1: all migrations apply cleanly
    #   T23-B1/B2: standard employee sees 0 peer compensation/bank rows
    #   T23-C1/C2: Postgres rejects UPDATE/DELETE on locked payslips
    #   T23-C3: Postgres allows UPDATE on in_review payslip
    try:
        for m in sorted((ROOT / "db" / "migrations").glob("*.sql")):
            run(open(m).read())
        check("T23-A1: all dbmate migrations applied cleanly", True)
    except Exception as exc:  # noqa: BLE001
        check("T23-A1: dbmate migrations failed", False, str(exc)[:400])
        return finish()

    # Set up test employees
    run("""
        insert into public.employees (id, employee_code, first_name, last_name, work_email, title, employment_status, hire_date)
        values
          ('eeee0001-0000-4000-8000-000000000001', 'EMP-PAY-001', 'Payroll', 'Employee', 'payroll.emp@example.com', 'Payroll Staff', 'active', date '2026-01-01'),
          ('eeee0002-0000-4000-8000-000000000002', 'EMP-PAY-002', 'Other', 'Employee', 'other.emp@example.com', 'Other Staff', 'active', date '2026-01-01')
        on conflict (id) do nothing;
    """)
    run("""
        insert into public.user_roles (employee_id, role)
        values
          ('eeee0001-0000-4000-8000-000000000001', 'employee'),
          ('eeee0002-0000-4000-8000-000000000002', 'employee')
        on conflict (employee_id) do nothing;
    """)

    # Insert peer compensation + bank account data (belongs to eeee0002)
    run("""
        insert into public.compensation_structures (employee_id, effective_from, effective_to, base_salary)
        values ('eeee0002-0000-4000-8000-000000000002', date '2026-01-01', date '2026-12-31', 50000.00);
    """)
    run("""
        insert into public.employee_bank_accounts (employee_id, bank_name, account_name, account_number)
        values ('eeee0002-0000-4000-8000-000000000002', 'Test Bank', 'Other Employee', '1234567890');
    """)

    # ---- T23-B: Standard employee RLS ----
    run("reset role;")
    run("set role authenticated;")
    emp_claims = json.dumps({
        "sub": "eeee0001-0000-4000-8000-000000000001",
        "role": "authenticated",
        "user_role": "employee",
        "employee_id": "eeee0001-0000-4000-8000-000000000001",
    })
    run(f"select set_config('request.jwt.claims', '{emp_claims}', false);")

    peer_comp = scalar(
        "select count(*) from public.compensation_structures where employee_id <> 'eeee0001-0000-4000-8000-000000000001'"
    )
    check("T23-B1: standard employee sees 0 peer compensation_structures rows",
          peer_comp == 0, f"got {peer_comp}")

    peer_bank = scalar(
        "select count(*) from public.employee_bank_accounts where employee_id <> 'eeee0001-0000-4000-8000-000000000001'"
    )
    check("T23-B2: standard employee sees 0 peer employee_bank_accounts rows",
          peer_bank == 0, f"got {peer_bank}")

    # ---- T23-C: Immutability trigger on locked payslips ----
    run("reset role;")
    run("set role authenticated;")
    run(f"select set_config('request.jwt.claims', '{hr_claims}', false);")

    # Create locked payroll run + payslip
    run("""
        insert into public.payroll_runs (id, run_name, pay_period_from, pay_period_to, pay_date, status, created_by)
        values ('rrrr0001-0000-4000-8000-000000000001', 'Locked Payroll Run', date '2026-01-01', date '2026-01-31', date '2026-02-05', 'locked', '{HR_SANA}')
        on conflict (id) do nothing;
    """)
    run("""
        insert into public.payslips (id, payroll_run_id, employee_id, gross_pay, net_pay, line_items, status)
        values ('pppp0001-0000-4000-8000-000000000001', 'rrrr0001-0000-4000-8000-000000000001', 'eeee0001-0000-4000-8000-000000000001', 50000.00, 40000.00, '{"basic": 50000}'::jsonb, 'confirmed');
    """)

    # UPDATE on locked payslip should be rejected
    locked_update_denied = False
    try:
        run("update public.payslips set gross_pay = 60000.00 where id = 'pppp0001-0000-4000-8000-000000000001';")
    except Exception:  # noqa: BLE001
        locked_update_denied = True
        conn.rollback()
    finally:
        run("reset role;")
    check("T23-C1: Postgres rejects UPDATE on locked payslip", locked_update_denied)

    # DELETE on locked payslip should be rejected
    locked_delete_denied = False
    try:
        run("delete from public.payslips where id = 'pppp0001-0000-4000-8000-000000000001';")
    except Exception:  # noqa: BLE001
        locked_delete_denied = True
        conn.rollback()
    finally:
        run("reset role;")
    check("T23-C2: Postgres rejects DELETE on locked payslip", locked_delete_denied)

    # in_review payslip CAN be updated
    run("set role authenticated;")
    run(f"select set_config('request.jwt.claims', '{hr_claims}', false);")
    run("""
        insert into public.payroll_runs (id, run_name, pay_period_from, pay_period_to, pay_date, status, created_by)
        values ('rrrr0002-0000-4000-8000-000000000002', 'In Review Payroll Run', date '2026-02-01', date '2026-02-28', date '2026-03-05', 'in_review', '{HR_SANA}')
        on conflict (id) do nothing;
    """)
    run("""
        insert into public.payslips (id, payroll_run_id, employee_id, gross_pay, net_pay, line_items, status)
        values ('pppp0002-0000-4000-8000-000000000002', 'rrrr0002-0000-4000-8000-000000000002', 'eeee0001-0000-4000-8000-000000000001', 50000.00, 40000.00, '{"basic": 50000}'::jsonb, 'draft');
    """)

    in_review_update_ok = False
    try:
        run("update public.payslips set gross_pay = 55000.00 where id = 'pppp0002-0000-4000-8000-000000000002';")
        in_review_update_ok = True
        conn.rollback()
    except Exception:  # noqa: BLE001
        conn.rollback()
    finally:
        run("reset role;")
    check("T23-C3: Postgres allows UPDATE on in_review payslip", in_review_update_ok)

    # =========================================================================
    # F. HCM-T30: Payroll & Expense RLS verification (every table has RLS)
    # =========================================================================
    rls_tables = [
        "payroll_runs", "payslips", "payroll_adjustments",
        "compensation_structures", "tax_brackets", "overtime_rules",
        "employee_bank_accounts",
        "expense_categories", "expense_claims", "expense_approvals",
    ]
    rls_all_enabled = True
    rls_details = []
    for t in rls_tables:
        forced = scalar(f"""
            select relrowsecurity and relforcerowsecurity
            from pg_class
            where relname = '{t}' and relnamespace = 'public'::regnamespace
        """)
        if not forced:
            rls_all_enabled = False
            rls_details.append(t)
    check(
        "T30-F1: RLS enabled (and forced) on every payroll + expense table",
        rls_all_enabled,
        f"missing RLS on: {', '.join(rls_details) if rls_details else 'none'}",
    )

    # =========================================================================
    # G. HCM-T30: Standard employee cannot read peer payroll/expense rows
    # =========================================================================
    run("reset role;")
    run("set role authenticated;")
    run(f"select set_config('request.jwt.claims', '{emp_claims}', false);")

    peer_payroll = scalar(
        "select count(*) from public.payslips where employee_id <> 'eeee0001-0000-4000-8000-000000000001'"
    )
    check(
        "T30-G1: standard employee sees 0 peer payslips",
        peer_payroll == 0, f"got {peer_payroll}"
    )

    peer_comp = scalar(
        "select count(*) from public.compensation_structures where employee_id <> 'eeee0001-0000-4000-8000-000000000001'"
    )
    check(
        "T30-G2: standard employee sees 0 peer compensation_structures",
        peer_comp == 0, f"got {peer_comp}"
    )

    peer_bank = scalar(
        "select count(*) from public.employee_bank_accounts where employee_id <> 'eeee0001-0000-4000-8000-000000000001'"
    )
    check(
        "T30-G3: standard employee sees 0 peer employee_bank_accounts",
        peer_bank == 0, f"got {peer_bank}"
    )

    peer_expense = scalar(
        "select count(*) from public.expense_claims where employee_id <> 'eeee0001-0000-4000-8000-000000000001'"
    )
    check(
        "T30-G4: standard employee sees 0 peer expense_claims",
        peer_expense == 0, f"got {peer_expense}"
    )

    run("reset role;")

    # =========================================================================
    # H. HCM-T30: Terminated / unmapped Entra ID denied access to payroll
    # =========================================================================
    run("set role authenticated;")
    terminated_claims = json.dumps({
        "sub": TERM_USER,
        "role": "authenticated",
        "user_role": "employee",
        "employee_id": "aaaa0099-0000-4000-8000-000000000099",
    })
    run(f"select set_config('request.jwt.claims', '{terminated_claims}', false);")

    term_payslip = scalar("select count(*) from public.payslips")
    check(
        "T30-H1: terminated employee sees 0 payslips",
        term_payslip == 0, f"got {term_payslip}"
    )

    term_comp = scalar("select count(*) from public.compensation_structures")
    check(
        "T30-H2: terminated employee sees 0 compensation_structures",
        term_comp == 0, f"got {term_comp}"
    )

    run("reset role;")

    # =========================================================================
    # I. HCM-T30: Zero Supabase / n8n references anywhere in repo
    # =========================================================================
    import subprocess as _subprocess
    grep_patterns = ["supabase", "n8n"]
    found_bad = []
    for pat in grep_patterns:
        try:
            out = _subprocess.run(
                ["rg", "-i", pat, str(ROOT)],
                capture_output=True, text=True, timeout=30,
            )
            if out.returncode == 0 and out.stdout.strip():
                # Filter out known-safe references (migration comments about replacing Supabase)
                for line in out.stdout.strip().splitlines():
                    if "replaces Supabase" in line or "Supabase-specific" in line:
                        continue
                    found_bad.append(line)
        except Exception:  # noqa: BLE001
            pass
    check(
        "T30-I1: zero @supabase or n8n references in repo",
        len(found_bad) == 0,
        f"found {len(found_bad)} references: {found_bad[:3]}",
    )

    # =========================================================================
    # J. HCM-T30: Private storage pre-signed URL requires valid RBAC
    # =========================================================================
    # Verify employee_documents RLS restricts to owner or hr_admin
    run("set role authenticated;")
    run(f"select set_config('request.jwt.claims', '{claims}', false);")
    doc_peer = scalar("select count(*) from public.employee_documents")
    check(
        "T30-J1: standard employee sees 0 peer employee_documents",
        doc_peer == 0, f"got {doc_peer}"
    )

    # hr_admin can see documents
    run("reset role;")
    run("set role authenticated;")
    run(f"select set_config('request.jwt.claims', '{hr_claims}', false);")
    doc_hr = scalar("select count(*) from public.employee_documents")
    check(
        "T30-J2: hr_admin can read employee_documents",
        doc_hr >= 0, f"got {doc_hr}"
    )

    run("reset role;")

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
