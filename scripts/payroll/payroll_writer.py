# =============================================================================
# HCM Platform — T24 Payroll Idempotent Writes
#
# Provides upsert functionality for payslips using INSERT ... ON CONFLICT
-- DO UPDATE SET, ensuring re-running an unlocked draft updates existing rows
-- instead of creating duplicates.
# =============================================================================

from dataclasses import asdict
from datetime import date
from decimal import Decimal
from typing import Any
from uuid import UUID

import psycopg2
from psycopg2.extras import DictCursor

from scripts.payroll.calculations import CalculationResult


def upsert_payslip(
    conn,
    payroll_run_id: UUID | str,
    calculation: CalculationResult,
) -> dict:
    """
    Insert or update a payslip row idempotently.

    Uses INSERT ... ON CONFLICT (payroll_run_id, employee_id) DO UPDATE SET
    to ensure re-running an unlocked draft updates existing rows instead of
    creating duplicates.

    Requires the unique constraint `payslips_run_employee_unique` on
    (payroll_run_id, employee_id) — see migration
    20261229000004_payroll_idempotency.sql.

    Args:
        conn: psycopg2 connection object.
        payroll_run_id: UUID of the payroll run.
        calculation: CalculationResult from payroll calculation.

    Returns:
        dict with keys: id, status, action ('inserted' or 'updated').
    """
    payroll_run_id_str = str(payroll_run_id)
    employee_id_str = str(calculation.employee_id)

    # Build line_items JSONB
    line_items = calculation.line_items

    sql = """
        insert into public.payslips
            (payroll_run_id, employee_id, status, gross_pay,
             total_deductions, net_pay, line_items, created_at, updated_at)
        values
            (%s, %s, 'draft', %s, %s, %s, %s, now(), now())
        on conflict (payroll_run_id, employee_id) do update set
            gross_pay = excluded.gross_pay,
            total_deductions = excluded.total_deductions,
            net_pay = excluded.net_pay,
            line_items = excluded.line_items,
            updated_at = now()
        returning id, status, (xmax = 0) as is_inserted
    """

    with conn.cursor(cursor_factory=DictCursor) as cur:
        cur.execute(
            sql,
            (
                payroll_run_id_str,
                employee_id_str,
                calculation.gross_pay,
                calculation.total_deductions,
                calculation.net_pay,
                calculation.line_items,  # psycopg2 adapts dict to JSONB
            ),
        )
        row = cur.fetchone()
        conn.commit()

    return {
        "id": str(row["id"]),
        "status": row["status"],
        "action": "inserted" if row["is_inserted"] else "updated",
    }


def upsert_payroll_run(
    conn,
    payroll_run_id: UUID | str,
    run_name: str,
    pay_period_from: date,
    pay_period_to: date,
    pay_date: date,
    status: str = "in_review",
    total_gross: Decimal = Decimal("0.00"),
    total_deductions: Decimal = Decimal("0.00"),
    total_net: Decimal = Decimal("0.00"),
    created_by: UUID | str | None = None,
) -> dict:
    """
    Insert or update a payroll run row idempotently.

    Args:
        conn: psycopg2 connection object.
        payroll_run_id: UUID of the payroll run.
        run_name: Name of the payroll run.
        pay_period_from: Start date of the pay period.
        pay_period_to: End date of the pay period.
        pay_date: Date of payment.
        status: Status of the run ('in_review', 'locked', 'disbursed').
        total_gross: Total gross pay across all employees.
        total_deductions: Total deductions across all employees.
        total_net: Total net pay across all employees.
        created_by: UUID of the employee who created the run.

    Returns:
        dict with keys: id, status, action ('inserted' or 'updated').
    """
    payroll_run_id_str = str(payroll_run_id)
    created_by_str = str(created_by) if created_by else None

    sql = """
        insert into public.payroll_runs
            (id, run_name, pay_period_from, pay_period_to, pay_date,
             status, total_gross, total_deductions, total_net, created_by,
             created_at, updated_at)
        values
            (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now(), now())
        on conflict (id) do update set
            run_name = excluded.run_name,
            pay_period_from = excluded.pay_period_from,
            pay_period_to = excluded.pay_period_to,
            pay_date = excluded.pay_date,
            status = excluded.status,
            total_gross = excluded.total_gross,
            total_deductions = excluded.total_deductions,
            total_net = excluded.total_net,
            updated_at = now()
        returning id, status, (xmax = 0) as is_inserted
    """

    with conn.cursor(cursor_factory=DictCursor) as cur:
        cur.execute(
            sql,
            (
                payroll_run_id_str,
                run_name,
                pay_period_from,
                pay_period_to,
                pay_date,
                status,
                total_gross,
                total_deductions,
                total_net,
                created_by_str,
            ),
        )
        row = cur.fetchone()
        conn.commit()

    return {
        "id": str(row["id"]),
        "status": row["status"],
        "action": "inserted" if row["is_inserted"] else "updated",
    }


def upsert_payroll_adjustment(
    conn,
    adjustment_id: UUID | str,
    payroll_run_id: UUID | str,
    employee_id: UUID | str,
    adjustment_type: str,
    amount: Decimal,
    reason: str,
    effective_date: date,
    created_by: UUID | str | None = None,
) -> dict:
    """
    Insert or update a payroll adjustment row idempotently.

    Args:
        conn: psycopg2 connection object.
        adjustment_id: UUID of the adjustment.
        payroll_run_id: UUID of the payroll run.
        employee_id: UUID of the employee.
        adjustment_type: One of 'bonus', 'deduction', 'allowance', 'recovery'.
        amount: Adjustment amount.
        reason: Reason for the adjustment.
        effective_date: Date the adjustment takes effect.
        created_by: UUID of the employee who created the adjustment.

    Returns:
        dict with keys: id, action ('inserted' or 'updated').
    """
    adjustment_id_str = str(adjustment_id)
    payroll_run_id_str = str(payroll_run_id)
    employee_id_str = str(employee_id)
    created_by_str = str(created_by) if created_by else None

    sql = """
        insert into public.payroll_adjustments
            (id, payroll_run_id, employee_id, adjustment_type,
             amount, reason, effective_date, created_by,
             created_at, updated_at)
        values
            (%s, %s, %s, %s, %s, %s, %s, %s, now(), now())
        on conflict (id) do update set
            adjustment_type = excluded.adjustment_type,
            amount = excluded.amount,
            reason = excluded.reason,
            effective_date = excluded.effective_date,
            updated_at = now()
        returning id, (xmax = 0) as is_inserted
    """

    with conn.cursor(cursor_factory=DictCursor) as cur:
        cur.execute(
            sql,
            (
                adjustment_id_str,
                payroll_run_id_str,
                employee_id_str,
                adjustment_type,
                amount,
                reason,
                effective_date,
                created_by_str,
            ),
        )
        row = cur.fetchone()
        conn.commit()

    return {
        "id": str(row["id"]),
        "action": "inserted" if row["is_inserted"] else "updated",
    }
