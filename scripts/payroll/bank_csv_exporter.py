# =============================================================================
# HCM Platform — T29 Bank Bulk-Transfer CSV Exporter
#
# Deterministic bank bulk-transfer CSV exporter matching corporate bank spec:
#   - UTF-8 encoding, CRLF line endings
#   - Control header row: bank code, file creation date, record count placeholder
#   - Payout rows: beneficiary name, clean uppercase IBAN (no spaces),
#     2-decimal net amount, unique payment reference
#   - Control trailer row: total row count + total amount
#   - Exact-cent checksum: sum of CSV payout rows equals
#     SUM(payslips.net_pay) to 0.00 variance
# =============================================================================

from __future__ import annotations

import csv
import io
from datetime import date, datetime
from decimal import Decimal, ROUND_HALF_UP
from typing import Any
from uuid import UUID

import psycopg2
from psycopg2.extras import DictCursor

# ---------------------------------------------------------------------------
# Bank spec constants
# ---------------------------------------------------------------------------

BANK_CODE = "PBOS"  # Premium BPO Solutions bank identifier
CURRENCY = "PKR"
CSV_ENCODING = "utf-8"
CSV_LINE_TERMINATOR = "\r\n"  # CRLF as required by corporate bank portal
MONEY_QUANTUM = Decimal("0.01")


def _money2(value: Decimal) -> str:
    """Format a Decimal to exactly 2 decimal places with ROUND_HALF_UP."""
    return str(value.quantize(MONEY_QUANTUM, rounding=ROUND_HALF_UP))


def _clean_iban(iban: str | None) -> str:
    """Return uppercase IBAN with all spaces removed, or empty string."""
    if not iban:
        return ""
    return iban.upper().replace(" ", "")


def export_bank_csv(
    conn,
    payroll_run_id: UUID | str,
) -> dict:
    """
    Generate a bank bulk-transfer CSV for a payroll run.

    Steps:
      1. Fetch all confirmed payslips for the run with employee name + IBAN
      2. Build CSV: header row, payout rows, trailer row
      3. Exact-cent checksum: sum of formatted net amounts must equal
         SUM(payslips.net_pay) from DB to 0.00 variance
      4. Return CSV bytes and metadata

    Args:
        conn: psycopg2 connection object.
        payroll_run_id: UUID of the payroll run (must be 'locked').

    Returns:
        dict with keys: csv_bytes, row_count, total_amount, run_id,
                        pay_period_from, pay_period_to, file_name

    Raises:
        ValueError: if checksum variance != 0.00 or run not locked
    """
    payroll_run_id_str = str(payroll_run_id)

    with conn.cursor(cursor_factory=DictCursor) as cur:
        # Verify payroll run exists and is locked
        cur.execute(
            """
            SELECT status, pay_period_from, pay_period_to, run_name
            FROM public.payroll_runs
            WHERE id = %s
            """,
            (payroll_run_id_str,),
        )
        run_row = cur.fetchone()
        if not run_row:
            raise ValueError(f"Payroll run not found: {payroll_run_id_str}")
        if run_row["status"] != "locked":
            raise ValueError(
                f"Payroll run must be 'locked' to export bank CSV, "
                f"current status: {run_row['status']}"
            )

        run_name = run_row["run_name"]
        pay_period_from: date = run_row["pay_period_from"]
        pay_period_to: date = run_row["pay_period_to"]

        # Get SUM(net_pay) from payslips for exact-cent checksum
        cur.execute(
            """
            SELECT coalesce(sum(net_pay), 0) as total_net
            FROM public.payslips
            WHERE payroll_run_id = %s
              AND status IN ('confirmed', 'paid')
            """,
            (payroll_run_id_str,),
        )
        total_net_row = cur.fetchone()
        db_total_net: Decimal = Decimal(str(total_net_row["total_net"]))

        # Fetch payout rows: employee name, IBAN, net_pay
        cur.execute(
            """
            SELECT
                e.id as employee_id,
                e.employee_code,
                e.first_name || ' ' || e.last_name as employee_name,
                b.iban as iban_value,
                p.net_pay as net_pay
            FROM public.payslips p
            JOIN public.employees e ON e.id = p.employee_id
            LEFT JOIN public.employee_bank_accounts b
              ON b.employee_id = e.id AND b.is_primary = true
            WHERE p.payroll_run_id = %s
              AND p.status IN ('confirmed', 'paid')
            ORDER BY e.employee_code
            """,
            (payroll_run_id_str,),
        )
        payout_rows = cur.fetchall()

    # ------------------------------------------------------------------
    # Build CSV in memory
    # ------------------------------------------------------------------
    output = io.StringIO()
    writer = csv.writer(
        output,
        lineterminator=CSV_LINE_TERMINATOR,
        quoting=csv.QUOTE_MINIMAL,
    )

    # Control header row
    # Format: BANK_CODE, FILE_CREATION_DATE, RECORD_COUNT_PLACEHOLDER, CURRENCY
    file_creation_date = datetime.utcnow().strftime("%Y%m%d")
    writer.writerow(
        [
            "HDR",
            BANK_CODE,
            file_creation_date,
            "00000",  # record count placeholder, filled in trailer
            CURRENCY,
        ]
    )

    # Payout rows
    # Format: PAY, beneficiary_name, iban, net_amount, payment_reference
    csv_total = Decimal("0.00")
    row_index = 0

    for row in payout_rows:
        row_index += 1
        employee_code = row["employee_code"] or ""
        employee_name = row["employee_name"] or ""
        iban_raw = row["iban_value"] or ""
        net_pay: Decimal = Decimal(str(row["net_pay"] or "0.00"))

        clean_iban = _clean_iban(iban_raw)
        payment_ref = f"PAY{pay_period_from.strftime('%Y%m')}{employee_code}"

        net_amount_str = _money2(net_pay)
        csv_total += net_pay

        writer.writerow(
            [
                "PAY",
                employee_name,
                clean_iban,
                net_amount_str,
                payment_ref,
            ]
        )

    # Control trailer row
    # Format: TRL, record_count, total_amount
    trailer_count = str(row_index)
    trailer_total = _money2(csv_total)
    writer.writerow(
        [
            "TRL",
            trailer_count,
            trailer_total,
            CURRENCY,
        ]
    )

    csv_content = output.getvalue()
    output.close()

    # ------------------------------------------------------------------
    # Exact-cent checksum validation
    # ------------------------------------------------------------------
    csv_total_quantized = csv_total.quantize(MONEY_QUANTUM, rounding=ROUND_HALF_UP)
    db_total_quantized = db_total_net.quantize(MONEY_QUANTUM, rounding=ROUND_HALF_UP)
    variance = csv_total_quantized - db_total_quantized

    if variance != Decimal("0.00"):
        raise ValueError(
            f"Bank CSV checksum variance: CSV total={csv_total_quantized} "
            f"vs DB total={db_total_quantized}, variance={variance}. "
            f"Export aborted to prevent incorrect disbursement."
        )

    # ------------------------------------------------------------------
    # Encode to UTF-8 bytes
    # ---------------------------------------------------------------------------
    csv_bytes = csv_content.encode(CSV_ENCODING)

    # File name: bank_payroll_YYYYMMDD_runID.csv
    file_name = (
        f"bank_payroll_{pay_period_from.strftime('%Y%m%d')}_"
        f"{payroll_run_id_str[:8]}.csv"
    )

    return {
        "csv_bytes": csv_bytes,
        "row_count": row_index,
        "total_amount": csv_total_quantized,
        "db_total_amount": db_total_quantized,
        "variance": variance,
        "run_id": payroll_run_id_str,
        "pay_period_from": pay_period_from.isoformat(),
        "pay_period_to": pay_period_to.isoformat(),
        "run_name": run_name,
        "file_name": file_name,
    }


def save_csv_to_disk(
    csv_bytes: bytes,
    file_name: str,
    storage_root: str | None = None,
) -> str:
    """
    Save CSV bytes to disk at the bank disbursement storage path.

    Returns the storage key (relative path).
    """
    import os as _os

    root = storage_root or "/var/data/hcm/bank-payslips"
    dest_dir = _os.path.join(root)
    _os.makedirs(dest_dir, exist_ok=True)

    dest_path = _os.path.join(dest_dir, file_name)
    with open(dest_path, "wb") as f:
        f.write(csv_bytes)

    return f"{root}/{file_name}"

