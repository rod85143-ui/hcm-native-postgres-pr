#!/usr/bin/env python3
"""HCM Sprint-1 ETL orchestrator (HCM-T6 + HCM-T7 + HCM-T8 + HCM-T10).

Pipeline:
  1. extract/profile_legacy  – written Exception Log of every dirty row
  2. transform/clean         – apply approved cleaning rules
  3. load/loaders            – idempotent UPSERTs in referential order
  4. validate/org_integrity  – recursive CTE checks on migrated hierarchy
  5. reconcile/report        – legacy vs staging parity report

Usage:
  HCM_DATABASE_URL=postgres://... python -m etl.run_etl
  python -m etl.run_etl --audit-only          # T6 exception log only
  python -m etl.run_etl --data-dir path/to/hr_spreadsheets

Re-running the full script immediately produces 0 errors and 0 duplicate
records (deterministic conflict keys).
"""
import argparse
import pathlib
import sys

import psycopg2

from etl.config import (
    DATA_DIR,
    OUTPUT_DIR,
    database_url,
    get_run_logger,
    log_json,
    read_csv,
)
from etl.extract.profile_legacy import run_audit
from etl.load.loaders import Loader
from etl.reconcile.report import run_reconciliation
from etl.transform.clean import (
    clean_leave_balances,
    clean_roster,
    normalize_boolean,
    stable_employee_uuid,
)
from etl.validate.org_integrity import run_validation


def main() -> int:
    parser = argparse.ArgumentParser(description="HCM legacy HR ETL pipeline")
    parser.add_argument(
        "--data-dir", type=pathlib.Path, default=DATA_DIR,
        help="Directory containing the legacy HR CSV exports",
    )
    parser.add_argument("--audit-only", action="store_true",
                        help="Write the exception log and exit (no DB load)")
    args = parser.parse_args()

    logger = get_run_logger()
    log_json(logger, "INFO", stage="start", data_dir=str(args.data_dir),
             audit_only=args.audit_only)

    # 1) EXTRACT + AUDIT (T6) ----------------------------------------------
    roster = read_csv("master_roster.csv", args.data_dir)
    balances = read_csv("leave_balances.csv", args.data_dir)
    locations = read_csv("locations.csv", args.data_dir)
    departments = read_csv("departments.csv", args.data_dir)
    leave_types = read_csv("leave_types.csv", args.data_dir)
    holidays = read_csv("holidays.csv", args.data_dir)

    exc = run_audit(roster, balances, logger)
    exc_path = OUTPUT_DIR / "exception_log.csv"
    count = exc.to_csv(exc_path)
    exc.to_markdown(OUTPUT_DIR / "exception_log.md")
    log_json(logger, "INFO", stage="audit", exceptions=count, output=str(exc_path))

    if args.audit_only:
        print(f"Exception log written: {exc_path} ({count} exceptions)")
        return 0

    # 2) TRANSFORM (cleaning) -----------------------------------------------
    roster_clean, excluded = clean_roster(roster)
    balances_clean = clean_leave_balances(balances)
    # the approved source of truth = cleanable rows only: balances belonging
    # to excluded employees are not loaded, so they are not reconciled either
    loadable_codes = set(roster_clean["employee_code"])
    balances_reconcile = balances_clean[
        balances_clean["employee_code"].isin(loadable_codes)
    ]
    log_json(logger, "INFO", stage="transform",
             roster_rows=len(roster_clean), excluded_rows=len(excluded),
             balance_rows=len(balances_clean),
             balance_rows_loadable=len(balances_reconcile))

    # 3) LOAD (T7) — strict referential order --------------------------------
    conn = psycopg2.connect(database_url())
    conn.autocommit = False
    loader = Loader(conn, logger)
    try:
        loader.load_locations(locations)

        loader.cur.execute("select code, id from public.locations")
        location_ids = dict(loader.cur.fetchall())
        loader.load_departments(departments, location_ids)

        loader.cur.execute("select code, id from public.departments")
        dept_ids = dict(loader.cur.fetchall())
        loader.load_employees(roster_clean, dept_ids, location_ids)

        loader.cur.execute("select employee_code, id from public.employees")
        employee_ids = dict(loader.cur.fetchall())
        loader.load_employee_confidential(roster_clean, employee_ids)

        is_paid = dict(
            zip(
                leave_types["leave_type_code"].str.strip(),
                leave_types["is_paid"].str.strip().str.lower()
                .isin({"yes", "y", "true", "1"}),
            )
        )
        loader.load_leave_types(leave_types, is_paid)

        loader.cur.execute("select code, id from public.leave_types")
        leave_type_ids = dict(loader.cur.fetchall())
        loader.load_leave_balances(balances_clean, employee_ids, leave_type_ids)

        loader.load_holidays(holidays)

        conn.commit()
    except Exception as exc_:  # noqa: BLE001
        conn.rollback()
        log_json(logger, "ERROR", stage="load", error=str(exc_))
        raise
    finally:
        conn.close()

    # 4) VALIDATE org integrity (T8) ----------------------------------------
    conn = psycopg2.connect(database_url())
    ok, findings = run_validation(conn, logger)

    # 5) RECONCILE (T10) ------------------------------------------------------
    parity, report = run_reconciliation(conn, roster_clean, balances_reconcile, logger)
    (OUTPUT_DIR / "reconciliation_report.md").write_text(report)
    conn.close()

    log_json(logger, "INFO", stage="done", org_validation="PASS" if ok else "FAIL",
             reconciliation="PASS" if parity else "FAIL")
    print(f"Org integrity: {'PASS' if ok else 'FAIL'}")
    print(f"Reconciliation: {'PASS' if parity else 'FAIL'}")
    print(f"Outputs: {OUTPUT_DIR}")
    return 0 if (ok and parity) else 1


if __name__ == "__main__":
    sys.exit(main())
