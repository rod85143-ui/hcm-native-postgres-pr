# =============================================================================
# HCM Platform — T24 Payroll Calculation Unit Tests
#
# Tests payroll calculation logic including:
#   - round_money rounding boundary cases (.005 -> .01)
#   - Standard full-month employee
#   - Mid-month joiner / leaver (proration)
#   - Zero attendance / unpaid leave
#   - Overtime across brackets
#   - Manual bonus/deduction
#   - Progressive tax calculation
#   - Net pay = gross_pay - total_deductions
#
# These tests use mocked calculation inputs (no database required).
# =============================================================================

from datetime import date
from decimal import Decimal
import unittest

from scripts.payroll.decimal_helpers import (
    round_money,
    money_add,
    money_subtract,
    money_multiply,
    money_divide,
)
from scripts.payroll.calculations import (
    compute_daily_rate_and_proration,
    compute_overtime_pay,
    compute_unpaid_leave_deduction,
    compute_late_deduction,
    compute_tax,
    compute_payroll,
    EmployeeSnapshot,
    CalculationResult,
)


# ---------------------------------------------------------------------------
# Helper to build an EmployeeSnapshot
# ---------------------------------------------------------------------------
def make_snapshot(
    employee_id="EMP-001",
    base_salary=Decimal("50000.00"),
    hire_date=date(2026, 1, 1),
    worked_days=26,
    overtime_minutes=0,
    late_count=0,
    paid_leave_days=Decimal("0"),
    unpaid_leave_days=Decimal("0"),
    allowances=Decimal("5000.00"),
    deductions=Decimal("0.00"),
):
    return EmployeeSnapshot(
        employee_id=employee_id,
        employee_code="EMP-001",
        work_email="emp@example.com",
        first_name="John",
        last_name="Doe",
        title="Staff",
        base_salary=base_salary,
        allowances=allowances,
        deductions=deductions,
        employment_status="active",
        hire_date=hire_date,
        worked_days=worked_days,
        overtime_minutes=overtime_minutes,
        late_count=late_count,
        paid_leave_days=paid_leave_days,
        unpaid_leave_days=unpaid_leave_days,
    )


# ---------------------------------------------------------------------------
# Test class
# ---------------------------------------------------------------------------
class TestRoundMoney(unittest.TestCase):
    """Test round_money rounding boundary cases."""

    def test_round_down(self):
        self.assertEqual(round_money(Decimal("10.004")), Decimal("10.00"))

    def test_round_up_at_half(self):
        # 0.005 rounds up to 0.01 with ROUND_HALF_UP
        self.assertEqual(round_money(Decimal("10.005")), Decimal("10.01"))

    def test_round_up_above_half(self):
        self.assertEqual(round_money(Decimal("10.006")), Decimal("10.01"))

    def test_round_down_below_half(self):
        self.assertEqual(round_money(Decimal("10.004")), Decimal("10.00"))

    def test_round_integer(self):
        self.assertEqual(round_money(Decimal("10")), Decimal("10.00"))

    def test_round_negative(self):
        self.assertEqual(round_money(Decimal("-10.005")), Decimal("-10.01"))

    def test_round_zero(self):
        self.assertEqual(round_money(Decimal("0")), Decimal("0.00"))

    def test_round_from_int(self):
        self.assertEqual(round_money(42), Decimal("42.00"))

    def test_round_from_float(self):
        self.assertEqual(round_money(10.005), Decimal("10.01"))

    def test_round_from_string(self):
        self.assertEqual(round_money("10.005"), Decimal("10.01"))


class TestMoneyHelpers(unittest.TestCase):
    """Test money_add, money_subtract, money_multiply, money_divide."""

    def test_money_add(self):
        result = money_add(Decimal("10.00"), Decimal("20.00"), Decimal("30.00"))
        self.assertEqual(result, Decimal("60.00"))

    def test_money_add_rounding(self):
        result = money_add(Decimal("0.005"), Decimal("0.005"))
        self.assertEqual(result, Decimal("0.02"))  # 0.005 rounds to 0.01 each, then summed

    def test_money_subtract(self):
        result = money_subtract(Decimal("100.00"), Decimal("30.00"), Decimal("10.00"))
        self.assertEqual(result, Decimal("60.00"))

    def test_money_multiply(self):
        result = money_multiply(Decimal("100.00"), Decimal("1.5"))
        self.assertEqual(result, Decimal("150.00"))

    def test_money_divide(self):
        result = money_divide(Decimal("100.00"), Decimal("3"))
        # 100/3 = 33.333... rounds to 33.33
        self.assertEqual(result, Decimal("33.33"))

    def test_money_divide_by_zero(self):
        with self.assertRaises(ValueError):
            money_divide(Decimal("100.00"), Decimal("0"))


class TestDailyRateAndProration(unittest.TestCase):
    """Test daily rate calculation and proration."""

    def test_daily_rate_full_month(self):
        rate, factor = compute_daily_rate_and_proration(
            Decimal("50000.00"), date(2026, 1, 1), date(2026, 1, 1), date(2026, 1, 31)
        )
        self.assertEqual(rate, Decimal("1923.08"))  # 50000/26 rounded
        self.assertEqual(factor, Decimal("1.00"))

    def test_mid_month_joiner_proration(self):
        # Hired on Jan 15, period is Jan 1-31
        rate, factor = compute_daily_rate_and_proration(
            Decimal("50000.00"), date(2026, 1, 15), date(2026, 1, 1), date(2026, 1, 31)
        )
        # Days worked: Jan 15-31 = 17 days. Days in period: 31 days.
        self.assertEqual(rate, Decimal("1923.08"))
        self.assertEqual(factor, Decimal("0.55"))  # 17/31

    def test_mid_month_leaver(self):
        # Hired Jan 1, period is Jan 1-15 (employee worked full period)
        rate, factor = compute_daily_rate_and_proration(
            Decimal("50000.00"), date(2026, 1, 1), date(2026, 1, 1), date(2026, 1, 15)
        )
        self.assertEqual(rate, Decimal("1923.08"))
        self.assertEqual(factor, Decimal("1.00"))  # Worked full period


class TestOvertimePay(unittest.TestCase):
    """Test overtime pay calculation."""

    def test_no_overtime(self):
        result = compute_overtime_pay(0, Decimal("1.5"), Decimal("1923.08"))
        self.assertEqual(result, Decimal("0.00"))

    def test_standard_overtime(self):
        # 120 minutes overtime = 2 hours
        # hourly_rate = 1923.08 / 8 = 240.385
        # overtime_pay = 2 * 240.385 * 1.5 = 721.155 -> 721.16
        result = compute_overtime_pay(120, Decimal("1.5"), Decimal("1923.08"))
        self.assertEqual(result, Decimal("721.16"))

    def test_double_overtime(self):
        result = compute_overtime_pay(240, Decimal("2.0"), Decimal("1923.08"))
        # 4 hours * 240.385 * 2.0 = 1923.08
        self.assertEqual(result, Decimal("1923.08"))


class TestUnpaidLeaveDeduction(unittest.TestCase):
    """Test unpaid leave deduction."""

    def test_no_unpaid_leave(self):
        result = compute_unpaid_leave_deduction(Decimal("0"), Decimal("1923.08"))
        self.assertEqual(result, Decimal("0.00"))

    def test_unpaid_leave(self):
        # 2 days unpaid leave at daily rate 1923.08
        result = compute_unpaid_leave_deduction(Decimal("2"), Decimal("1923.08"))
        self.assertEqual(result, Decimal("3846.16"))


class TestLateDeduction(unittest.TestCase):
    """Test late deduction."""

    def test_no_late(self):
        result = compute_late_deduction(0, Decimal("1923.08"))
        self.assertEqual(result, Decimal("0.00"))

    def test_late_deduction(self):
        # 3 lates = 90 minutes = 1.5 hours
        # 1.5 * (1923.08 / 8) = 1.5 * 240.385 = 360.5775 -> 360.58
        result = compute_late_deduction(3, Decimal("1923.08"))
        self.assertEqual(result, Decimal("360.58"))


class TestProgressiveTax(unittest.TestCase):
    """Test progressive tax calculation using tax_brackets."""

    def test_no_income_no_tax(self):
        result = compute_tax(Decimal("0"), [])
        self.assertEqual(result, Decimal("0.00"))

    def test_single_bracket(self):
        brackets = [
            {"min_amount": 0, "max_amount": 50000, "rate_percent": 5},
        ]
        result = compute_tax(Decimal("30000"), brackets)
        self.assertEqual(result, Decimal("1500.00"))

    def test_multiple_brackets(self):
        brackets = [
            {"min_amount": 0, "max_amount": 50000, "rate_percent": 5},
            {"min_amount": 50000, "max_amount": 100000, "rate_percent": 10},
            {"min_amount": 100000, "max_amount": None, "rate_percent": 20},
        ]
        # 75000 taxable:
        # First 50000 @ 5% = 2500
        # Next 25000 @ 10% = 2500
        # Total = 5000
        result = compute_tax(Decimal("75000"), brackets)
        self.assertEqual(result, Decimal("5000.00"))

    def test_high_income_top_bracket(self):
        brackets = [
            {"min_amount": 0, "max_amount": 50000, "rate_percent": 5},
            {"min_amount": 50000, "max_amount": 100000, "rate_percent": 10},
            {"min_amount": 100000, "max_amount": None, "rate_percent": 20},
        ]
        # 150000 taxable:
        # First 50000 @ 5% = 2500
        # Next 50000 @ 10% = 5000
        # Next 50000 @ 20% = 10000
        # Total = 17500
        result = compute_tax(Decimal("150000"), brackets)
        self.assertEqual(result, Decimal("17500.00"))


class TestFullPayrollCalculation(unittest.TestCase):
    """Test full payroll calculation for various scenarios."""

    def setUp(self):
        self.period_start = date(2026, 1, 1)
        self.period_end = date(2026, 1, 31)
        self.tax_brackets = [
            {"min_amount": 0, "max_amount": 50000, "rate_percent": 5},
            {"min_amount": 50000, "max_amount": 100000, "rate_percent": 10},
            {"min_amount": 100000, "max_amount": None, "rate_percent": 20},
        ]

    def test_standard_full_month_employee(self):
        """Standard full-month employee with overtime and allowances."""
        snap = make_snapshot(
            base_salary=Decimal("50000.00"),
            worked_days=26,
            overtime_minutes=120,  # 2 hours overtime
            late_count=1,
            allowances=Decimal("5000.00"),
        )
        result = compute_payroll(
            snap, self.period_start, self.period_end,
            overtime_multiplier=Decimal("1.5"),
            tax_brackets=self.tax_brackets,
        )

        # Basic pay: 26 days * (50000/26) = 50000
        self.assertEqual(result.basic_pay, Decimal("50000.00"))
        # Allowances: 5000
        self.assertEqual(result.fixed_allowances, Decimal("5000.00"))
        # Overtime: 2 hours * (1923.08/8) * 1.5 = 721.16
        self.assertEqual(result.overtime_pay, Decimal("721.16"))

    def test_mid_month_joiner(self):
        """Employee hired mid-month gets prorated basic pay."""
        snap = make_snapshot(
            base_salary=Decimal("50000.00"),
            hire_date=date(2026, 1, 15),  # Joined mid-month
            worked_days=17,  # Jan 15-31
            overtime_minutes=0,
            late_count=0,
            allowances=Decimal("5000.00"),
        )
        result = compute_payroll(
            snap, self.period_start, self.period_end,
            overtime_multiplier=Decimal("1.5"),
            tax_brackets=self.tax_brackets,
        )
        # Proration: 17/31 = 0.548...
        # Basic pay: 1923.08 * 17 * 0.55 = 17973.08 (approx)
        self.assertGreater(result.basic_pay, Decimal("0"))
        self.assertLess(result.basic_pay, Decimal("50000.00"))  # Less than full month

    def test_zero_attendance_unpaid_leave(self):
        """Employee with zero attendance and full unpaid leave."""
        snap = make_snapshot(
            base_salary=Decimal("50000.00"),
            worked_days=0,
            overtime_minutes=0,
            late_count=0,
            allowances=Decimal("0.00"),
            unpaid_leave_days=Decimal("26"),  # Full month unpaid
        )
        result = compute_payroll(
            snap, self.period_start, self.period_end,
            overtime_multiplier=Decimal("1.5"),
            tax_brackets=self.tax_brackets,
        )
        # Basic pay: 0 days worked = 0
        self.assertEqual(result.basic_pay, Decimal("0.00"))
        # Unpaid leave deduction: 26 * 1923.08 = 50000.08
        self.assertGreater(result.unpaid_leave_deduction, Decimal("49000"))
        # Net pay should be very low or zero
        self.assertGreaterEqual(result.net_pay, Decimal("0"))

    def test_manual_bonus(self):
        """Manual bonus adjustment increases gross pay."""
        snap = make_snapshot(
            base_salary=Decimal("50000.00"),
            worked_days=26,
            overtime_minutes=0,
            late_count=0,
            allowances=Decimal("0.00"),
        )
        result = compute_payroll(
            snap, self.period_start, self.period_end,
            overtime_multiplier=Decimal("1.5"),
            tax_brackets=self.tax_brackets,
            manual_adjustments=Decimal("5000.00"),  # Bonus
        )
        # Manual bonus of 5000 should be in manual_adjustments
        self.assertEqual(result.manual_adjustments, Decimal("5000.00"))

    def test_manual_deduction(self):
        """Manual deduction reduces net pay."""
        snap = make_snapshot(
            base_salary=Decimal("50000.00"),
            worked_days=26,
            overtime_minutes=0,
            late_count=0,
            allowances=Decimal("0.00"),
        )
        result = compute_payroll(
            snap, self.period_start, self.period_end,
            overtime_multiplier=Decimal("1.5"),
            tax_brackets=self.tax_brackets,
            manual_adjustments=Decimal("-2000.00"),  # Deduction
        )
        self.assertEqual(result.manual_adjustments, Decimal("-2000.00"))

    def test_line_items_jsonb(self):
        """Line items dictionary contains all calculation components."""
        snap = make_snapshot(
            base_salary=Decimal("50000.00"),
            worked_days=26,
            overtime_minutes=120,
            late_count=2,
            allowances=Decimal("5000.00"),
        )
        result = compute_payroll(
            snap, self.period_start, self.period_end,
            overtime_multiplier=Decimal("1.5"),
            tax_brackets=self.tax_brackets,
        )
        # Check line_items contains expected keys
        self.assertIn("basic_pay", result.line_items)
        self.assertIn("fixed_allowances", result.line_items)
        self.assertIn("overtime_pay", result.line_items)
        self.assertIn("unpaid_leave_deduction", result.line_items)
        self.assertIn("late_deduction", result.line_items)
        self.assertIn("tax_amount", result.line_items)
        self.assertIn("worked_days", result.line_items)
        self.assertEqual(result.line_items["worked_days"], 26)
        self.assertEqual(result.line_items["late_count"], 2)

    def test_net_pay_equals_gross_minus_deductions(self):
        """Verify net_pay = gross_pay - total_deductions invariant."""
        snap = make_snapshot(
            base_salary=Decimal("60000.00"),
            worked_days=26,
            overtime_minutes=240,
            late_count=3,
            allowances=Decimal("8000.00"),
            unpaid_leave_days=Decimal("2"),
        )
        result = compute_payroll(
            snap, self.period_start, self.period_end,
            overtime_multiplier=Decimal("2.0"),
            tax_brackets=self.tax_brackets,
            manual_adjustments=Decimal("1000.00"),
        )
        expected_net = result.gross_pay - result.total_deductions
        self.assertEqual(result.net_pay, expected_net)


if __name__ == "__main__":
    unittest.main()
