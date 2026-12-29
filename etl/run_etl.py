#!/usr/bin/env python3
"""HCM Sprint-1 ETL orchestrator (HCM-T6 + HCM-T7 + HCM-T8 + HCM-T10).

Pipeline:
  1. extract/profile_legacy  – written Exception Log of every dirty row
  2. transform/clean         – apply approved cleaning rules
  3. load/loaders            – idempotent UPSERTs in referential order
  4. validate/org_integrity  – recursive CTE checks on migrated hierarchy
  5. reconcile/report        – legacy vs staging parity report

Usage:
  HCM_DATABASE_URL=postgres://... python -m etl.run_etl --signoff-file approval.json
  python -m etl.run_etl --audit-only          # T6 exception log only
  python -m etl.run_etl --data-dir path/to/hr_spreadsheets

Full loads require a hash-matched approval file; see etl/README.md.

Re-running the full script immediately produces 0 errors and 0 duplicate
records (deterministic conflict keys).
"""
import argparse
import hashlib
import json
import pathlib
import sys
from datetime import datetime

import pandas as pd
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
)
from etl.validate.org_integrity import run_validation

SOURCE_FILES = (
    "master_roster.csv", "leave_balances.csv", "locations.csv",
    "departments.csv", "leave_types.csv", "holidays.csv",
)


def verify_signoff(signoff_path: pathlib.Path, data_dir: pathlib.Path) -> dict:
    """Require an explicit approval tied to the exact six source CSV files."""
    try:
        approval = json.loads(signoff_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(
            f"Missing or invalid ETL sign-off file: {signoff_path}"
        ) from error

    if not isinstance(approval, dict):
        raise ValueError("ETL sign-off must be a JSON object")
    required = ("status", "approved_by", "approved_at", "source_sha256")
    missing = [key for key in required if not approval.get(key)]
    if missing:
        raise ValueError(f"ETL sign-off is missing required fields: {', '.join(missing)}")
    if approval["status"] != "approved":
        raise ValueError("ETL sign-off status must be exactly 'approved'")
    if not isinstance(approval["approved_by"], str) or not approval["approved_by"].strip():
        raise ValueError("ETL sign-off approved_by must be a non-empty name")
    if not isinstance(approval["approved_at"], str):
        raise ValueError("ETL sign-off approved_at must be an ISO-8601 timestamp")
    if not isinstance(approval["source_sha256"], dict):
        raise ValueError("ETL sign-off source_sha256 must be a JSON object")
    try:
        datetime.fromisoformat(approval["approved_at"].replace("Z", "+00:00"))
    except ValueError as error:
        raise ValueError("ETL sign-off approved_at must be an ISO-8601 timestamp") from error

    supplied_hashes = approval["source_sha256"]
    expected_hashes = {}
    for name in SOURCE_FILES:
        path = data_dir / name
        if not path.is_file():
            raise ValueError(f"Cannot verify ETL sign-off; source missing: {path}")
        expected_hashes[name] = hashlib.sha256(path.read_bytes()).hexdigest()
    if supplied_hashes != expected_hashes:
        raise ValueError(
            "ETL sign-off hashes do not match the current source CSV files; "
            "obtain approval for this exact input set"
        )
    return approval


def main() -> int:
    parser = argparse.ArgumentParser(description="HCM legacy HR ETL pipeline")
    parser.add_argument(
        "--data-dir", type=pathlib.Path, default=DATA_DIR,
        help="Directory containing the legacy HR CSV exports",
    )
    parser.add_argument("--audit-only", action="store_true",
                        help="Write the exception log and exit (no DB load)")
    parser.add_argument(
        "--signoff-file", type=pathlib.Path,
        help="Required JSON approval file for loading; defaults to "
        "<data-dir>/etl_signoff.json",
    )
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
    roster_clean, roster_quarantine = clean_roster(roster)
    balances_clean, balance_quarantine = clean_leave_balances(balances)
    source_leave_types = set(leave_types["leave_type_code"].str.strip())
    unknown_type = ~balances_clean["leave_type_code"].isin(source_leave_types)
    unknown_type_rows = balances_clean[unknown_type].copy()
    if not unknown_type_rows.empty:
        unknown_type_rows["quarantine_reason"] = "unknown_leave_type"
        balance_quarantine = pd.concat(
            [balance_quarantine, unknown_type_rows], ignore_index=True
        )
    balances_clean = balances_clean[~unknown_type].copy()
    loadable_codes = set(roster_clean["employee_code"])
    missing_employee = ~balances_clean["employee_code"].isin(loadable_codes)
    missing_employee_rows = balances_clean[missing_employee].copy()
    if not missing_employee_rows.empty:
        missing_employee_rows["quarantine_reason"] = "employee_not_loaded"
        balance_quarantine = pd.concat(
            [balance_quarantine, missing_employee_rows], ignore_index=True
        )
    balances_reconcile = balances_clean[~missing_employee].copy()

    signoff_path = args.signoff_file or args.data_dir / "etl_signoff.json"
    try:
        approval = verify_signoff(signoff_path, args.data_dir)
    except ValueError as error:
        log_json(logger, "ERROR", stage="signoff", error=str(error))
        print(f"ETL load blocked: {error}", file=sys.stderr)
        return 2
    log_json(logger, "INFO", stage="signoff", approved_by=approval["approved_by"],
             approved_at=approval["approved_at"], file=str(signoff_path))

    roster_quarantine.to_csv(
        OUTPUT_DIR / "roster_quarantine.csv", index=False
    )
    balance_quarantine.to_csv(
        OUTPUT_DIR / "leave_balance_quarantine.csv", index=False
    )
    log_json(logger, "INFO", stage="transform",
             roster_rows=len(roster_clean), quarantined_roster_rows=len(roster_quarantine),
             balance_rows=len(balances_clean),
             quarantined_balance_rows=len(balance_quarantine),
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
        loader.load_leave_balances(
            balances_reconcile, employee_ids, leave_type_ids
        )

        loader.load_holidays(holidays)

        # Validate the proposed hierarchy inside the same transaction. Any
        # failure rolls back the complete load rather than committing bad links.
        org_ok, findings = run_validation(conn, logger)
        if not org_ok:
            raise RuntimeError(
                f"Org integrity validation failed before commit: {findings}"
            )
        conn.commit()
    except Exception as exc_:  # noqa: BLE001
        conn.rollback()
        log_json(logger, "ERROR", stage="load", error=str(exc_))
        raise
    finally:
        conn.close()

    # 4) RECONCILE raw source totals against staging (T10) -------------------
    conn = psycopg2.connect(database_url())
    parity, report = run_reconciliation(
        conn, roster, balances, roster_quarantine, balance_quarantine, logger
    )
    (OUTPUT_DIR / "reconciliation_report.md").write_text(report)
    conn.close()

    log_json(logger, "INFO", stage="done", org_validation="PASS",
             reconciliation="PASS" if parity else "FAIL")
    print("Org integrity: PASS (validated before commit)")
    print(f"Reconciliation: {'PASS' if parity else 'FAIL'}")
    print(f"Outputs: {OUTPUT_DIR}")
    return 0 if parity else 1


if __name__ == "__main__":
    sys.exit(main())
