# Leave Accrual Reconciliation Report — 2026-12
Mode: DRY RUN
Generated: 2026-12-18T22:51:15.371891

## Summary
- Eligible employees evaluated: 30
- Credits applied: 0
- Skipped (already accrued): 84
- Skipped (probation): 2
- Skipped (not yet hired): 0
- Skipped (zero accrual rate): 0
- Failed: 0
- Total records processed: 86

## Business Rules Applied
- Accrual rate sourced from leave_types.accrual_rate_days_per_month
- Probation employees do not accrue during probation
- Mid-month hires are pro-rated by days employed / days in month
- Carry-forward ceiling from leave_policies.max_carryover_days
- Idempotency: unique key (employee_id, leave_type_id, accrual_month)

## Failed Employees
- None

---
Run by HCM-T12 accrual workflow. Idempotent: re-running the same month produces no duplicate credits.