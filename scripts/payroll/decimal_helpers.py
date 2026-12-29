# =============================================================================
# HCM Platform — T24 Payroll Decimal Helpers
#
# Never use Python float for payroll. All monetary calculations must use
# Decimal to avoid floating-point rounding errors.
# =============================================================================

from decimal import Decimal, ROUND_HALF_UP, InvalidOperation

# Canonical money quantum: two decimal places (cents)
MONEY_QUANTUM = Decimal("0.01")


def round_money(val) -> Decimal:
    """Round a monetary value to 2 decimal places using ROUND_HALF_UP.

    Args:
        val: A numeric value (int, float, str, or Decimal).

    Returns:
        Decimal rounded to 2 decimal places using ROUND_HALF_UP.

    Raises:
        ValueError: If the value cannot be converted to Decimal.
    """
    if val is None:
        return Decimal("0.00")
    try:
        d = Decimal(str(val))
    except (InvalidOperation, ValueError, TypeError) as exc:
        raise ValueError(f"Cannot convert {val!r} to Decimal: {exc}") from exc
    return d.quantize(MONEY_QUANTUM, rounding=ROUND_HALF_UP)


def money_add(*values) -> Decimal:
    """Add multiple monetary values and return rounded Decimal."""
    total = Decimal("0")
    for v in values:
        total += round_money(v)
    return round_money(total)


def money_subtract(val, *subtrahends) -> Decimal:
    """Subtract multiple values from val, returning rounded Decimal."""
    total = round_money(val)
    for s in subtrahends:
        total -= round_money(s)
    return round_money(total)


def money_multiply(val, multiplier) -> Decimal:
    """Multiply a monetary value by a multiplier, returning rounded Decimal."""
    return round_money(round_money(val) * Decimal(str(multiplier)))


def money_divide(val, divisor) -> Decimal:
    """Divide a monetary value by a divisor, returning rounded Decimal."""
    d = Decimal(str(divisor))
    if d == 0:
        raise ValueError("Cannot divide by zero")
    return round_money(round_money(val) / d)


def to_paisa(amount: Decimal) -> int:
    """Convert a Decimal money amount to integer paisa (1/100 of a rupee)."""
    return int((amount * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def from_paisa(paisa: int) -> Decimal:
    """Convert integer paisa to Decimal money amount."""
    return Decimal(paisa) / Decimal(100)
