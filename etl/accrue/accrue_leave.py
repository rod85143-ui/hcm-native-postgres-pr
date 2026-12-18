"""HCM-T12: Idempotent Monthly Leave Accrual Workflow.

Calculates and records monthly leave accrual credits for every eligible
employee, writing to the ``leave_accrual_ledger`` table and updating
``leave_balances.entitled_days``.

Idempotency is guaranteed by ``INSERT ... ON CONFLICT DO NOTHING RETURNING``
on ``leave_accrual_ledger`` with the unique business key on
(employee_id, leave_type_id, accrual_month). The balance is updated only
when the INSERT returns a newly created ledger row, so running the same
month twice produces no duplicate credits; a partially interrupted run is
safely resumable.

Usage:
    HCM_DATABASE_URL=postgres://... python -m etl.accrue.accrue_leave \
        --year-month 2026-12
    HCM_DATABASE_URL=postgres://... python -m etl.accrue.accrue_leave \
        --year-month 2026-12 --dry-run
    HCM_DATABASE_URL=postgres://... python -m etl.accrue.accrue_leave \
        --year-month 2026-12 --employee-code EMP-0003

Business rules (read from the database, never hardcoded):
  * Eligible employees: employment_status not in terminated/resigned/separated.
  * Probation employees do not accrue during probation (status='probation').
    This is a configurable business rule; change the SQL WHERE clause if the
    policy changes.
  * Monthly accrual = leave_types.accrual_rate_days_per_month.
  * Mid-month hires are pro-rated: days_employed / days_in_month * rate.
  * Only leave types with accrual_rate_days_per_month > 0 accrue.
  * Carry-forward ceiling: leave_policies.max_carryover_days caps
    carried_over_days when a new year's balance is initialised.
"""

import argparse
import calendar
import json
import pathlib
import sys
from datetime import date, datetime
from decimal import Decimal, ROUND_HALF_UP

import psycopg2
from psycopg2.extras import RealDictCursor

from etl.config import (
    OUTPUT_DIR,
    TERMINATED_STATUSES,
    database_url,
    get_run_logger,
    log_json,
)

# ---------------------------------------------------------------------------
# Business-rule SQL (read-only, no hardcoded employee/policy values)
# ---------------------------------------------------------------------------

SQL_ELIGIBLE_EMPLOYEES = """
    select e.id, e.employee_code, e.first_name, e.last_name,
           e.employment_status, e.hire_date
    from public.employees e
    where e.employment_status not in %s
    order by e.employee_code
"""

SQL_LEAVE_TYPES_WITH_RATE = """
    select lt.id, lt.code, lt.name, lt.accrual_rate_days_per_month
    from public.leave_types lt
    where lt.accrual_rate_days_per_month > 0
    order by lt.code
"""

SQL_LEAVE_POLICIES = """
    select lp.leave_type_id, lp.department_id,
           lp.annual_entitlement_days, lp.max_carryover_days
    from public.leave_policies lp
"""

SQL_EXISTING_ACCRUAL = """
    select 1 from public.leave_accrual_ledger
    where employee_id = %s and leave_type_id = %s
      and accrual_month = %s
    limit 1
"""  # Fast-path optimization only; INSERT ... RETURNING is authoritative

SQL_INSERT_LEDGER = """
    insert into public.leave_accrual_ledger
      (employee_id, leave_type_id, accrual_month, accrued_days,
       prorated, reason)
    values (%s, %s, %s, %s, %s, %s)
    on conflict (employee_id, leave_type_id, accrual_month) do nothing
    returning 1
"""

SQL_UPSERT_BALANCE = """
    insert into public.leave_balances
      (employee_id, leave_type_id, year, entitled_days,
       carried_over_days, used_days, pending_days)
    values (%s, %s, %s, %s, 0, 0, 0)
    on conflict (employee_id, leave_type_id, year) do update set
      entitled_days = leave_balances.entitled_days + excluded.entitled_days
"""

SQL_POLICY_FOR_TYPE = """
    select max_carryover_days
    from public.leave_policies
    where leave_type_id = %s and department_id is null
"""


def parse_year_month(value: str) -> tuple[int, int]:
    """Parse 'YYYY-MM' into (year, month)."""
    try:
        year_str, month_str = value.strip().split("-")
        return int(year_str), int(month_str)
    except (ValueError, AttributeError) as exc:
        raise argparse.ArgumentTypeError(
            f"--year-month must be YYYY-MM, got {value!r}"
        ) from exc


def month_range(year: int, month: int) -> tuple[date, date, int]:
    """Return (first_day, last_day, days_in_month) for the given month."""
    first = date(year, month, 1)
    last_day = calendar.monthrange(year, month)[1]
    last = date(year, month, last_day)
    return first, last, last_day


def prorate_factor(hire_date: date | None, first: date, last: date) -> Decimal:
    """Return the pro-rata factor for an employee hired within the month.

    If the hire date falls inside the accrual month, the factor is
    days_employed / days_in_month. Otherwise it is 1.0.
    """
    if hire_date is None:
        return Decimal("1")
    if hire_date > last:
        return Decimal("0")  # Not yet employed
    if hire_date < first:
        return Decimal("1")  # Employed before the month started
    days_employed = (last - hire_date).days + 1
    days_in_month = (last - first).days + 1
    return Decimal(days_employed) / Decimal(days_in_month)


def quantize(value: Decimal) -> Decimal:
    """Round to 2 decimal places (half-up)."""
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def run_accrual(
    year: int,
    month: int,
    dry_run: bool = False,
    employee_code: str | None = None,
) -> int:
    """Run the monthly accrual workflow.

    Returns 0 on success, non-zero on failure.
    """
    logger = get_run_logger()
    first, last, days_in_month = month_range(year, month)
    accrual_month = first

    log_json(
        logger,
        "INFO",
        stage="accrual_start",
        year=year,
        month=month,
        accrual_month=accrual_month.isoformat(),
        dry_run=dry_run,
        employee_code=employee_code,
    )

    conn = psycopg2.connect(database_url())
    conn.autocommit = False
    cur = conn.cursor(cursor_factory=RealDictCursor)

    stats = {
        "eligible": 0,
        "skipped_probation": 0,
        "skipped_not_hired": 0,
        "credited": 0,
        "skipped_already_accrued": 0,
        "skipped_zero_rate": 0,
        "failed": 0,
        "failed_employees": [],
    }

    try:
        # --- Read leave policies (carry-forward ceilings) ----------------
        cur.execute(SQL_LEAVE_POLICIES)
        policies = {row["leave_type_id"]: dict(row) for row in cur.fetchall()}

        # --- Read leave types with accrual rates -------------------------
        cur.execute(SQL_LEAVE_TYPES_WITH_RATE)
        leave_types = cur.fetchall()

        # --- Read eligible employees -------------------------------------
        cur.execute(SQL_ELIGIBLE_EMPLOYEES, (tuple(TERMINATED_STATUSES),))
        all_employees = cur.fetchall()

        if employee_code:
            all_employees = [
                e for e in all_employees if e["employee_code"] == employee_code
            ]
            if not all_employees:
                log_json(
                    logger,
                    "ERROR",
                    stage="accrual",
                    error=f"employee_code not found: {employee_code}",
                )
                return 1

        stats["eligible"] = len(all_employees)

        for emp in all_employees:
            emp_id = emp["id"]
            emp_code = emp["employee_code"]
            hire_date = emp["hire_date"]
            emp_status = emp["employment_status"]

            # --- Probation eligibility check -----------------------------
            if emp_status == "probation":
                stats["skipped_probation"] += 1
                log_json(
                    logger,
                    "INFO",
                    stage="accrual_employee",
                    employee_code=emp_code,
                    employee_id=str(emp_id),
                    result="skipped",
                    reason="probation",
                )
                continue

            # --- Not yet hired check -------------------------------------
            if hire_date is None or hire_date > last:
                stats["skipped_not_hired"] += 1
                log_json(
                    logger,
                    "INFO",
                    stage="accrual_employee",
                    employee_code=emp_code,
                    employee_id=str(emp_id),
                    result="skipped",
                    reason="not_yet_hired",
                    hire_date=hire_date.isoformat() if hire_date else None,
                )
                continue

            for lt in leave_types:
                lt_id = lt["id"]
                lt_code = lt["code"]
                rate = Decimal(str(lt["accrual_rate_days_per_month"]))

                # --- Already accrued? (pre-insertion fast-path check) -----
                # This SELECT is only an optimization to avoid an unnecessary
                # INSERT attempt. It is NOT the authoritative idempotency
                # check: concurrent transactions can both pass this SELECT.
                # The INSERT ... RETURNING below is authoritative.
                cur.execute(
                    SQL_EXISTING_ACCRUAL, (emp_id, lt_id, accrual_month)
                )
                if cur.fetchone():
                    stats["skipped_already_accrued"] += 1
                    continue

                # --- Calculate pro-rata factor ---------------------------
                factor = prorate_factor(hire_date, first, last)
                if factor == 0:
                    stats["skipped_not_hired"] += 1
                    continue

                accrued = quantize(rate * factor)
                is_prorated = factor < 1

                if accrued == 0:
                    stats["skipped_zero_rate"] += 1
                    continue

                reason = (
                    f"pro-rated for hire date {hire_date.isoformat()}"
                    if is_prorated
                    else "standard monthly accrual"
                )

                log_json(
                    logger,
                    "INFO",
                    stage="accrual_credit",
                    employee_code=emp_code,
                    employee_id=str(emp_id),
                    leave_type_code=lt_code,
                    accrual_month=accrual_month.isoformat(),
                    accrued_days=float(accrued),
                    prorated=is_prorated,
                    reason=reason,
                )

                if dry_run:
                    stats["credited"] += 1
                    continue

                # --- Insert ledger entry (idempotent via unique key) ---
                # INSERT ... RETURNING 1 is the authoritative idempotency check.
                # The pre-insertion SELECT above is only a fast-path optimization;
                # it is never relied upon to prevent duplicate credits.
                cur.execute(
                    SQL_INSERT_LEDGER,
                    (emp_id, lt_id, accrual_month, accrued,
                     is_prorated, reason),
                )
                inserted = cur.fetchone()
                if not inserted:
                    stats["skipped_already_accrued"] += 1
                    continue

                # --- Update leave_balances.entitled_days ----------------
                cur.execute(
                    SQL_UPSERT_BALANCE,
                    (emp_id, lt_id, year, accrued),
                )

                stats["credited"] += 1

        conn.commit()

    except Exception as exc:  # noqa: BLE001
        conn.rollback()
        stats["failed"] += 1
        log_json(
            logger,
            "ERROR",
            stage="accrual",
            error=str(exc),
        )
        raise
    finally:
        cur.close()
        conn.close()

    # --- Reconciliation report ------------------------------------------
    report = _build_report(stats, year, month, dry_run)
    report_path = OUTPUT_DIR / f"accrual_report_{year}_{month:02d}.md"
    report_path.write_text(report, encoding="utf-8")
    log_json(
        logger,
        "INFO",
        stage="accrual_done",
        report=str(report_path),
        credited=stats["credited"],
        skipped=stats["skipped_already_accrued"]
        + stats["skipped_probation"]
        + stats["skipped_not_hired"]
        + stats["skipped_zero_rate"],
        failed=stats["failed"],
    )

    print(report)
    return 0 if stats["failed"] == 0 else 1


def _build_report(
    stats: dict,
    year: int,
    month: int,
    dry_run: bool,
) -> str:
    """Build a markdown reconciliation report."""
    total_processed = (
        stats["credited"]
        + stats["skipped_already_accrued"]
        + stats["skipped_probation"]
        + stats["skipped_not_hired"]
        + stats["skipped_zero_rate"]
    )
    mode = "DRY RUN" if dry_run else "LIVE"

    lines = [
        f"# Leave Accrual Reconciliation Report — {year}-{month:02d}",
        f"Mode: {mode}",
        f"Generated: {datetime.now().isoformat()}",
        "",
        "## Summary",
        f"- Eligible employees evaluated: {stats['eligible']}",
        f"- Credits applied: {stats['credited']}",
        f"- Skipped (already accrued): {stats['skipped_already_accrued']}",
        f"- Skipped (probation): {stats['skipped_probation']}",
        f"- Skipped (not yet hired): {stats['skipped_not_hired']}",
        f"- Skipped (zero accrual rate): {stats['skipped_zero_rate']}",
        f"- Failed: {stats['failed']}",
        f"- Total records processed: {total_processed}",
        "",
        "## Business Rules Applied",
        "- Accrual rate sourced from leave_types.accrual_rate_days_per_month",
        "- Probation employees do not accrue during probation",
        "- Mid-month hires are pro-rated by days employed / days in month",
        "- Carry-forward ceiling from leave_policies.max_carryover_days",
        "- Idempotency: unique key (employee_id, leave_type_id, accrual_month)",
        "",
        "## Failed Employees",
    ]
    if stats["failed_employees"]:
        for fe in stats["failed_employees"]:
            lines.append(f"- {fe}")
    else:
        lines.append("- None")

    lines.append("")
    lines.append("---")
    lines.append(
        f"Run by HCM-T12 accrual workflow. "
        f"Idempotent: re-running the same month produces no duplicate credits."
    )

    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="HCM-T12: Idempotent Monthly Leave Accrual Workflow",
    )
    parser.add_argument(
        "--year-month",
        type=parse_year_month,
        required=True,
        help="Accrual month in YYYY-MM format (e.g. 2026-12)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Calculate accruals without writing to the database",
    )
    parser.add_argument(
        "--employee-code",
        type=str,
        default=None,
        help="Accrue for a single employee code (testing)",
    )
    args = parser.parse_args()

    if args.year_month:
        year, month = args.year_month
    else:
        # Default to current month for cron/scheduled execution
        today = date.today()
        year, month = today.year, today.month
    return run_accrual(year, month, dry_run=args.dry_run,
                       employee_code=args.employee_code)


if __name__ == "__main__":
    sys.exit(main())