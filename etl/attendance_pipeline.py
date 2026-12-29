"""HCM-T14: Attendance ingestion pipeline orchestrator.

Pipeline:
  1. Extract – parse biometric CSV export or web punch payload into raw punches
  2. Transform – normalize timestamps/employee IDs, deduplicate (<60s same emp+dir),
     pair punches into shifts, generate exception flags
  3. Load – idempotent UPSERT into attendance_raw_punches, attendance_daily,
     attendance_exceptions
  4. Reconcile – import + reconciliation reports

Usage:
    HCM_DATABASE_URL=postgres://... python -m etl.attendance_pipeline \
        --biometric-file exports/term_01_2026_12.csv \
        --data-dir etl/sample_legacy_data \
        --import-label biometric:TERM-01

    HCM_DATABASE_URL=postgres://... python -m etl.attendance_pipeline \
        --web-punch EMP-0003,2026-12-15T08:55:00Z,in \
        --source web

Re-running the same import is idempotent: natural-key UPSERTs produce 0 new rows.
"""

from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import pathlib
import sys
from decimal import Decimal

import pandas as pd
import psycopg2
from psycopg2.extras import RealDictCursor

from etl.config import (
    OUTPUT_DIR,
    database_url,
    get_run_logger,
    log_json,
    read_csv,
)
from etl.extract.biometric import (
    normalize_web_punch,
    parse_biometric_csv,
    parse_biometric_file,
)
from etl.load.attendance_loader import AttendanceLoader
from etl.transform.attendance_clean import (
    clean_raw_punches,
    pair_punches_into_daily,
)

# ---------------------------------------------------------------------------
# Shift policy (read from DB; fallback to defaults)
# ---------------------------------------------------------------------------

DEFAULT_SHIFT_START = "09:00"
DEFAULT_SHIFT_END = "17:30"
DEFAULT_GRACE_MINUTES = 15
DEFAULT_OT_THRESHOLD_HOURS = Decimal("9.00")

SQL_SHIFT_POLICY = """
    select shift_start, shift_end, grace_minutes, ot_threshold_hours
    from public.shift_definitions
    where department_id is null
    order by shift_name
    limit 1
"""

SQL_EMPLOYEE_MAP = """
    select employee_code, id from public.employees
"""

SQL_EXISTING_PUNCH_COUNT = """
    select count(*) from public.attendance_raw_punches
    where employee_id = %s
      and punch_timestamp = %s
      and direction = %s
      and source = %s
"""


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _sha256_file(path: pathlib.Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _load_shift_policy(cur) -> dict:
    cur.execute(SQL_SHIFT_POLICY)
    row = cur.fetchone()
    if row:
        return {
            "shift_start": row["shift_start"],
            "shift_end": row["shift_end"],
            "grace_minutes": row["grace_minutes"],
            "ot_threshold_hours": row["ot_threshold_hours"],
        }
    return {
        "shift_start": DEFAULT_SHIFT_START,
        "shift_end": DEFAULT_SHIFT_END,
        "grace_minutes": DEFAULT_GRACE_MINUTES,
        "ot_threshold_hours": DEFAULT_OT_THRESHOLD_HOURS,
    }


# ---------------------------------------------------------------------------
# Pipeline
# ---------------------------------------------------------------------------

def run_attendance_ingestion(
    biometric_file: pathlib.Path | None = None,
    web_punch: str | None = None,
    source: str | None = None,
    data_dir: pathlib.Path | None = None,
    import_label: str | None = None,
    dry_run: bool = False,
) -> int:
    """Run the attendance ingestion pipeline.

    Returns 0 on success, non-zero on failure.
    """
    logger = get_run_logger()
    log_json(logger, "INFO", stage="attendance_pipeline_start",
             biometric_file=str(biometric_file) if biometric_file else None,
             web_punch=web_punch, dry_run=dry_run)

    stats = {
        "raw_extracted": 0,
        "raw_loaded": 0,
        "raw_skipped_unknown": 0,
        "raw_quarantined": 0,
        "daily_records": 0,
        "exceptions": 0,
        "failed": 0,
        "failed_details": [],
    }

    # --- 1) EXTRACT --------------------------------------------------------
    raw_punches = pd.DataFrame()

    if biometric_file:
        try:
            raw_punches = parse_biometric_file(biometric_file, source_label=import_label)
            stats["raw_extracted"] = len(raw_punches)
            log_json(logger, "INFO", stage="attendance_extract",
                     source="biometric_file", file=str(biometric_file),
                     rows=len(raw_punches))
        except Exception as exc:  # noqa: BLE001
            log_json(logger, "ERROR", stage="attendance_extract",
                     source="biometric_file", error=str(exc))
            stats["failed"] += 1
            stats["failed_details"].append(f"biometric_extract: {exc}")
            return 1

    elif web_punch:
        try:
            parts = [p.strip() for p in web_punch.split(",")]
            if len(parts) < 3:
                raise ValueError(
                    "--web-punch must be: employee_code,punch_timestamp,direction[,source]"
                )
            emp_code, ts, direction = parts[0], parts[1], parts[2]
            punch_source = parts[3] if len(parts) > 3 else "web"
            raw_punches = normalize_web_punch(
                employee_code=emp_code,
                punch_timestamp=ts,
                direction=direction,
                source=punch_source,
            )
            stats["raw_extracted"] = len(raw_punches)
            log_json(logger, "INFO", stage="attendance_extract",
                     source="web_punch", employee_code=emp_code)
        except Exception as exc:  # noqa: BLE001
            log_json(logger, "ERROR", stage="attendance_extract",
                     source="web_punch", error=str(exc))
            stats["failed"] += 1
            stats["failed_details"].append(f"web_punch: {exc}")
            return 1

    else:
        log_json(logger, "ERROR", stage="attendance_extract",
                 error="no input source specified (--biometric-file or --web-punch)")
        stats["failed"] += 1
        return 1

    if raw_punches.empty:
        log_json(logger, "INFO", stage="attendance_pipeline_done",
                 message="no punches to process")
        _write_import_report(stats, dry_run)
        print("No punches to process.")
        return 0

    # --- 2) LOAD / TRANSFORM ----------------------------------------------
    conn = psycopg2.connect(database_url())
    conn.autocommit = False
    cur = conn.cursor(cursor_factory=RealDictCursor)
    loader = AttendanceLoader(conn, logger)

    try:
        # Load employee code -> id mapping (single query, build both maps)
        cur.execute(SQL_EMPLOYEE_MAP)
        employee_rows = cur.fetchall()
        employee_code_to_id = {
            row["employee_code"]: str(row["id"]) for row in employee_rows
        }
        employee_id_to_code = {
            str(row["id"]): row["employee_code"] for row in employee_rows
        }

        shift_policy = _load_shift_policy(cur)

        # --- Transform: clean raw punches ----------------------------------
        clean_punches, quarantine = clean_raw_punches(
            raw_punches, employee_code_to_id
        )
        stats["raw_quarantined"] = len(quarantine)

        # --- Load raw punches ----------------------------------------------
        punch_id_map: dict[tuple[str, str, str, str], str] = {}
        if not dry_run:
            skipped, punch_id_map = loader.load_raw_punches(
                clean_punches, employee_code_to_id
            )
            stats["raw_skipped_unknown"] = skipped
        stats["raw_loaded"] = len(clean_punches) - stats["raw_skipped_unknown"]

        # --- Pair into daily records ---------------------------------------
        daily_records = pair_punches_into_daily(
            clean_punches,
            employee_id_to_code,
            shift_policy=shift_policy,
            punch_id_map=punch_id_map,
        )
        stats["daily_records"] = len(daily_records)

        # --- Load daily records --------------------------------------------
        if not dry_run and daily_records:
            loader.upsert_attendance_daily(daily_records)

        # --- Generate and load exceptions ----------------------------------
        exception_records = []
        for rec in daily_records:
            for flag, desc in zip(
                rec.get("exception_flags", []),
                rec.get("exception_descriptions", []),
            ):
                exception_records.append({
                    "employee_id": rec["employee_id"],
                    "work_date": rec["work_date"],
                    "exception_flag": flag,
                    "description": desc,
                    "severity": "high" if flag == "missing_out_punch" else "medium",
                    "source_punch_ids": rec.get("source_punch_ids", []),
                })
        stats["exceptions"] = len(exception_records)

        if not dry_run and exception_records:
            loader.upsert_attendance_exceptions(exception_records)

        conn.commit()

    except Exception as exc:  # noqa: BLE001
        conn.rollback()
        stats["failed"] += 1
        stats["failed_details"].append(str(exc))
        log_json(logger, "ERROR", stage="attendance_pipeline", error=str(exc))
        raise
    finally:
        cur.close()
        conn.close()

    # --- 4) REPORTS --------------------------------------------------------
    _write_import_report(stats, dry_run)
    _write_reconciliation_report(
        stats, raw_punches, clean_punches, quarantine, daily_records,
        exception_records if not dry_run else [],
    )

    log_json(
        logger, "INFO", stage="attendance_pipeline_done",
        raw_extracted=stats["raw_extracted"], raw_loaded=stats["raw_loaded"],
        raw_quarantined=stats["raw_quarantined"],
        daily_records=stats["daily_records"], exceptions=stats["exceptions"],
        failed=stats["failed"],
    )
    print(f"Attendance ingestion complete. "
          f"Loaded={stats['raw_loaded']}, Daily={stats['daily_records']}, "
          f"Exceptions={stats['exceptions']}, Failed={stats['failed']}")
    return 0 if stats["failed"] == 0 else 1


# ---------------------------------------------------------------------------
# Reports
# ---------------------------------------------------------------------------

def _write_import_report(stats: dict, dry_run: bool):
    mode = "DRY RUN" if dry_run else "LIVE"
    lines = [
        f"# Attendance Import Report (HCM-T14)",
        f"Mode: {mode}",
        f"Generated: {datetime.datetime.now(datetime.timezone.utc).isoformat()}",
        "",
        "## Summary",
        f"- Raw punches extracted: {stats['raw_extracted']}",
        f"- Raw punches loaded: {stats['raw_loaded']}",
        f"- Raw punches quarantined: {stats['raw_quarantined']}",
        f"- Unknown employees skipped: {stats['raw_skipped_unknown']}",
        f"- Daily records produced: {stats['daily_records']}",
        f"- Exceptions generated: {stats['exceptions']}",
        f"- Failed: {stats['failed']}",
        "",
    ]
    if stats["failed_details"]:
        lines.append("## Failures")
        for detail in stats["failed_details"]:
            lines.append(f"- {detail}")
        lines.append("")
    lines.append("")
    lines.append("---")
    lines.append(
        "Run by HCM-T14 attendance ingestion pipeline. "
        "Idempotent: re-running the same import produces 0 new rows."
    )
    report_path = OUTPUT_DIR / "attendance_import_report.md"
    report_path.write_text("\n".join(lines), encoding="utf-8")


def _write_reconciliation_report(
    stats: dict,
    raw_punches: pd.DataFrame,
    clean_punches: pd.DataFrame,
    quarantine: pd.DataFrame,
    daily_records: list[dict],
    exception_records: list[dict],
):
    lines = [
        "# Attendance Reconciliation Report (HCM-T14)",
        f"Generated: {datetime.datetime.now(datetime.timezone.utc).isoformat()}",
        "",
        "## Source vs Staging",
        "",
        "| Metric | Raw Source | Cleaned | Staging (DB) | Result |",
        "|---|---:|---:|---:|---|",
        f"| Raw punches | {len(raw_punches)} | {len(clean_punches)} | — | — |",
        f"| Quarantined punches | {len(quarantine)} | — | — | — |",
        f"| Daily records | — | {len(daily_records)} | — | — |",
        f"| Exceptions | — | {len(exception_records)} | — | — |",
        "",
        "## Quarantined Punches",
        "",
    ]
    if not quarantine.empty:
        lines.append(
            "| Source Row | Employee Code | Timestamp | Direction | Reason |"
        )
        lines.append("|---:|---|---|---|---|")
        for _, row in quarantine.iterrows():
            lines.append(
                f"| {row.get('_source_row', '')} | "
                f"{row.get('employee_code', '')} | "
                f"{row.get('punch_timestamp', '')} | "
                f"{row.get('direction', '')} | "
                f"{row.get('quarantine_reason', '')} |"
            )
    else:
        lines.append("- None")

    lines += [
        "",
        "## Daily Records by Exception Type",
        "",
    ]
    from collections import Counter
    flag_counter: Counter[str] = Counter()
    for rec in daily_records:
        for flag in rec.get("exception_flags", []):
            flag_counter[flag] += 1
    if flag_counter:
        lines.append("| Exception Flag | Count |")
        lines.append("|---|---:|")
        for flag, count in flag_counter.most_common():
            lines.append(f"| {flag} | {count} |")
    else:
        lines.append("- No exceptions detected")

    lines += [
        "",
        "---",
        "Run by HCM-T14 attendance ingestion pipeline.",
    ]
    report_path = OUTPUT_DIR / "attendance_reconciliation_report.md"
    report_path.write_text("\n".join(lines), encoding="utf-8")


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def main() -> int:
    parser = argparse.ArgumentParser(
        description="HCM-T14: Web & Biometric Attendance Ingestion Pipeline",
    )
    parser.add_argument(
        "--biometric-file", type=pathlib.Path,
        help="Path to biometric terminal CSV export",
    )
    parser.add_argument(
        "--web-punch", type=str,
        help="Single web punch: employee_code,punch_timestamp,direction[,source]",
    )
    parser.add_argument(
        "--source", type=str, default=None,
        help="Source label for the import (default: biometric:<filename> or web)",
    )
    parser.add_argument(
        "--data-dir", type=pathlib.Path,
        help="Directory containing master_roster.csv (for employee mapping)",
    )
    parser.add_argument(
        "--import-label", type=str, default=None,
        help="Import label used as the source value for biometric punches",
    )
    parser.add_argument(
        "--dry-run", action="store_true",
        help="Parse and validate without writing to the database",
    )
    args = parser.parse_args()

    return run_attendance_ingestion(
        biometric_file=args.biometric_file,
        web_punch=args.web_punch,
        source=args.source,
        data_dir=args.data_dir,
        import_label=args.import_label,
        dry_run=args.dry_run,
    )


if __name__ == "__main__":
    sys.exit(main())
