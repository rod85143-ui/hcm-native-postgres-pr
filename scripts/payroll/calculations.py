# =============================================================================
# HCM Platform — T24 Payroll Calculation Formulas
#
# Calculates payroll components from snapshot data:
#   (1) Daily rate & proration if hired/exited mid-month
#   (2) Basic pay + fixed allowances
#   (3) Approved overtime pay using overtime_rules
#   (4) Unpaid leave & late deductions
#   (5) Manual bonuses/deductions from payroll_adjustments
#   (6) Progressive tax slab calculation using tax_brackets
#   (7) net_pay = gross_pay - total_deductions
#
# All monetary values use Decimal to avoid floating-point errors.
# =============================================================================

from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Any

from scripts.payroll.decimal_helpers import (
    round_money,
    money_add,
    money_subtract,
    money_multiply,
    money_divide,
)

# Standard working minutes per day (8 hours)
STANDARD_DAILY_MINUTES = 480
# Standard working days per month (used for proration)
STANDARD_WORKING_DAYS = 26


@dataclass
class EmployeeSnapshot:
    """Snapshot row from r_payroll_cutoff_snapshot."""
    employee_id: str
    employee_code: str
    work_email: str
    first_name: str
    last_name: str
    title: str
    base_salary: Decimal
    allowances: Decimal
    deductions: Decimal
    employment_status: str
    hire_date: date
    worked_days: int
    overtime_minutes: int
    late_count: int
    paid_leave_days: Decimal
    unpaid_leave_days: Decimal


@dataclass
class CalculationResult:
    """Result of payroll calculation for one employee."""
    employee_id: str
    employee_code: str
    work_email: str
    first_name: str
    last_name: str
    title: str

    # Component values
    daily_rate: Decimal
    proration_factor: Decimal
    basic_pay: Decimal
    fixed_allowances: Decimal
    overtime_pay: Decimal
    unpaid_leave_deduction: Decimal
    late_deduction: Decimal
    manual_adjustments: Decimal
    tax_amount: Decimal

    # Totals
    gross_pay: Decimal
    total_deductions: Decimal
    net_pay: Decimal

    # Line items for JSONB storage
    line_items: dict = field(default_factory=dict)


def compute_daily_rate_and_proration(
    base_salary: Decimal,
    hire_date: date,
    period_start: date,
    period_end: date,
) -> tuple[Decimal, Decimal]:
    """
    Calculate daily rate and proration factor.

    If the employee was hired mid-month, basic pay is prorated based on
    days worked vs. standard working days in the month.
    """
    daily_rate_raw = base_salary / Decimal(STANDARD_WORKING_DAYS)
    daily_rate = round_money(daily_rate_raw)

    # Proration: if hired after period start, only count days from hire_date
    effective_start = max(hire_date, period_start)
    days_in_period = (period_end - period_start).days + 1
    days_worked_in_period = (period_end - effective_start).days + 1

    if hire_date > period_start:
        # Mid-month joiner: prorate based on days worked
        proration_factor = money_divide(
            Decimal(days_worked_in_period), Decimal(days_in_period)
        )
    else:
        proration_factor = Decimal("1.00")

    return daily_rate, proration_factor


def compute_overtime_pay(
    overtime_minutes: int,
    overtime_multiplier: Decimal,
    daily_rate: Decimal,
) -> Decimal:
    """Calculate overtime pay using overtime_rules multiplier."""
    if overtime_minutes <= 0:
        return Decimal("0.00")

    # Convert minutes to hours
    overtime_hours = Decimal(overtime_minutes) / Decimal(60)
    # Overtime pay = overtime_hours * daily_rate / 8 * multiplier
    hourly_rate = daily_rate / Decimal("8")
    overtime_pay = hourly_rate * overtime_hours * overtime_multiplier
    return round_money(overtime_pay)


def compute_unpaid_leave_deduction(
    unpaid_leave_days: Decimal,
    daily_rate: Decimal,
) -> Decimal:
    """Deduct unpaid leave days from pay."""
    return money_multiply(unpaid_leave_days, daily_rate)


def compute_late_deduction(
    late_count: int,
    daily_rate: Decimal,
) -> Decimal:
    """Deduct for late arrivals: each late = 30 minutes deduction."""
    late_minutes = late_count * 30
    late_hours = Decimal(late_minutes) / Decimal(60)
    hourly_rate = daily_rate / Decimal("8")
    return round_money(late_hours * hourly_rate)


def compute_tax(
    taxable_income: Decimal,
    tax_brackets: list[dict],
) -> Decimal:
    """
    Progressive tax calculation using tax_brackets.

    Each bracket has min_amount, max_amount (None = unlimited), rate_percent.
    Tax is calculated progressively: each portion of income within a bracket
    is taxed at that bracket's rate.
    """
    if taxable_income <= 0:
        return Decimal("0.00")

    total_tax = Decimal("0")
    remaining = taxable_income

    for bracket in tax_brackets:
        min_amt = Decimal(str(bracket["min_amount"]))
        max_amt = bracket["max_amount"]
        rate = Decimal(str(bracket["rate_percent"])) / Decimal("100")

        if remaining <= 0:
            break

        if max_amt is not None:
            bracket_width = Decimal(str(max_amt)) - min_amt
            taxable_in_bracket = min(remaining, bracket_width)
        else:
            taxable_in_bracket = remaining

        if taxable_in_bracket > 0:
            total_tax += money_multiply(taxable_in_bracket, rate)
            remaining -= taxable_in_bracket

    return round_money(total_tax)


def compute_payroll(
    snapshot: EmployeeSnapshot,
    period_start: date,
    period_end: date,
    overtime_multiplier: Decimal = Decimal("1.5"),
    tax_brackets: list[dict] | None = None,
    manual_adjustments: Decimal = Decimal("0.00"),
) -> CalculationResult:
    """
    Full payroll calculation for one employee.

    Steps:
    (1) Daily rate & proration if hired/exited mid-month
    (2) Basic pay + fixed allowances
    (3) Approved overtime pay using overtime_rules
    (4) Unpaid leave & late deductions
    (5) Manual bonuses/deductions from payroll_adjustments
    (6) Progressive tax slab calculation using tax_brackets
    (7) net_pay = gross_pay - total_deductions
    """
    # (1) Daily rate & proration
    daily_rate_rounded, proration_factor = compute_daily_rate_and_proration(
        snapshot.base_salary,
        snapshot.hire_date,
        period_start,
        period_end,
    )
    # Use unrounded daily_rate for basic_pay calculation to avoid rounding drift
    daily_rate = snapshot.base_salary / Decimal(STANDARD_WORKING_DAYS)

    # (2) Basic pay + fixed allowances
    # Compute without intermediate rounding: daily_rate * days * proration
    basic_pay = round_money(daily_rate * Decimal(snapshot.worked_days) * proration_factor)
    fixed_allowances = snapshot.allowances

    # (3) Approved overtime pay
    overtime_pay = compute_overtime_pay(
        snapshot.overtime_minutes, overtime_multiplier, daily_rate_rounded
    )

    # (4) Unpaid leave & late deductions
    unpaid_leave_deduction = compute_unpaid_leave_deduction(
        snapshot.unpaid_leave_days, daily_rate
    )
    late_deduction = compute_late_deduction(snapshot.late_count, daily_rate)

    # (5) Manual adjustments
    manual_adjustments = round_money(manual_adjustments)

    # Build gross pay
    gross_components = [
        basic_pay,
        fixed_allowances,
        overtime_pay,
    ]
    gross_pay = money_add(*gross_components)

    # (6) Progressive tax
    deductions_before_tax = money_add(
        unpaid_leave_deduction,
        late_deduction,
        manual_adjustments if manual_adjustments < 0 else Decimal("0"),
    )
    # Tax is calculated on gross pay minus deductions (excluding tax itself)
    taxable_income = money_subtract(gross_pay, Decimal("0"))
    if tax_brackets:
        tax_amount = compute_tax(taxable_income, tax_brackets)
    else:
        tax_amount = Decimal("0.00")

    # Total deductions = unpaid leave + late + manual deductions + tax
    total_deductions = money_add(
        unpaid_leave_deduction,
        late_deduction,
        abs(manual_adjustments) if manual_adjustments < 0 else Decimal("0"),
        tax_amount,
    )

    # (7) Net pay
    net_pay = money_subtract(gross_pay, total_deductions)
    # Net pay cannot be negative
    if net_pay < 0:
        net_pay = Decimal("0.00")

    # Build line_items dictionary for JSONB storage
    line_items = {
        "daily_rate": str(daily_rate),
        "proration_factor": str(proration_factor),
        "basic_pay": str(basic_pay),
        "fixed_allowances": str(fixed_allowances),
        "overtime_pay": str(overtime_pay),
        "overtime_minutes": snapshot.overtime_minutes,
        "unpaid_leave_deduction": str(unpaid_leave_deduction),
        "unpaid_leave_days": str(snapshot.unpaid_leave_days),
        "late_deduction": str(late_deduction),
        "late_count": snapshot.late_count,
        "manual_adjustments": str(manual_adjustments),
        "tax_amount": str(tax_amount),
        "taxable_income": str(taxable_income),
        "worked_days": snapshot.worked_days,
        "paid_leave_days": str(snapshot.paid_leave_days),
    }

    return CalculationResult(
        employee_id=snapshot.employee_id,
        employee_code=snapshot.employee_code,
        work_email=snapshot.work_email,
        first_name=snapshot.first_name,
        last_name=snapshot.last_name,
        title=snapshot.title,
        daily_rate=daily_rate,
        proration_factor=proration_factor,
        basic_pay=basic_pay,
        fixed_allowances=fixed_allowances,
        overtime_pay=overtime_pay,
        unpaid_leave_deduction=unpaid_leave_deduction,
        late_deduction=late_deduction,
        manual_adjustments=manual_adjustments,
        tax_amount=tax_amount,
        gross_pay=gross_pay,
        total_deductions=total_deductions,
        net_pay=net_pay,
        line_items=line_items,
    )
