#!/usr/bin/env python3
"""End-to-end local run of the Sprint-1 ETL (HCM-T7 acceptance).

Boots a fresh embedded Postgres, applies the platform shim + migrations (NO
seed — the ETL is the loader), then:

  1. Runs the full ETL pipeline against etl/sample_legacy_data
  2. Runs it AGAIN immediately — must produce 0 errors and 0 duplicate records
  3. Prints the exception log and reconciliation report locations
"""
import os
import pathlib
import shutil
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

DATA_DIR = "/tmp/hcm-etl-pgdata"


def main() -> int:
    shutil.rmtree(DATA_DIR, ignore_errors=True)
    import pgserver
    import psycopg2

    db = pgserver.get_server(DATA_DIR, cleanup_mode=None)
    uri = db.get_uri()

    conn = psycopg2.connect(uri)
    conn.autocommit = True
    cur = conn.cursor()
    cur.execute(open(ROOT / "supabase" / "local_shim.sql").read())
    for m in sorted((ROOT / "supabase" / "migrations").glob("*.sql")):
        cur.execute(open(m).read())
    conn.close()
    print("migrations applied")

    env = {**os.environ, "HCM_DATABASE_URL": uri}

    print("\n=== ETL RUN 1 ===")
    r1 = subprocess.run(
        [sys.executable, "-m", "etl.run_etl"], cwd=ROOT, env=env,
        capture_output=True, text=True,
    )
    print(r1.stdout[-2000:] or r1.stderr[-2000:])
    if r1.returncode != 0:
        print("ETL run 1 FAILED")
        return 1

    conn = psycopg2.connect(uri)
    cur = conn.cursor()
    cur.execute("select count(*), count(distinct employee_code) from public.employees")
    total1, distinct1 = cur.fetchone()
    conn.close()

    print("\n=== ETL RUN 2 (idempotency) ===")
    r2 = subprocess.run(
        [sys.executable, "-m", "etl.run_etl"], cwd=ROOT, env=env,
        capture_output=True, text=True,
    )
    print(r2.stdout[-2000:] or r2.stderr[-2000:])
    if r2.returncode != 0:
        print("ETL run 2 FAILED (re-run must be 0-error)")
        return 1

    conn = psycopg2.connect(uri)
    cur = conn.cursor()
    cur.execute("select count(*), count(distinct employee_code) from public.employees")
    total2, distinct2 = cur.fetchone()
    cur.execute("select count(*) from public.audit_logs")
    audits = cur.fetchone()[0]
    cur.execute(
        "select count(*) from public.validate_org_integrity() "
        "where check_name in ('circular_loop', 'orphan_manager')"
    )
    hard_findings = cur.fetchone()[0]
    cur.execute("select count(*) from public.validate_org_integrity()")
    all_findings = cur.fetchone()[0]
    cur.execute(
        "select count(*) from public.employees where employment_status <> 'terminated'"
    )
    active = cur.fetchone()[0]
    conn.close()

    print("\n=== SUMMARY ===")
    print(f"run 1: {total1} employees loaded, {distinct1} distinct codes")
    print(f"run 2: {total2} employees, {distinct2} distinct codes "
          f"(deltas: {total2 - total1} rows)")
    print(f"audit_log rows written by triggers: {audits}")
    print(f"org integrity: {hard_findings} loops/orphans "
          f"({all_findings - hard_findings} warnings, e.g. multiple_roots "
          f"pending HR reassignment)")
    print(f"active staff: {active}")

    ok = (
        total1 == total2
        and distinct1 == total2
        and hard_findings == 0
        and r2.returncode == 0
    )
    print("\nIDEMPOTENCY + INTEGRITY: " + ("PASS" if ok else "FAIL"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
