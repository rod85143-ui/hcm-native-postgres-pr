# Legacy HR Data — Exception Log (HCM-T6)

Written audit of every dirty row found in the legacy spreadsheets, with the proposed cleaning rule applied (or deferred for HR sign-off) before the staging load. Deliverable for the Head of AI & Revenue Operations review.

Total exceptions: **10**

| # | Source | Row | Issue | Value | Proposed rule | Action |
|---|--------|-----|-------|-------|---------------|--------|
| 1 | master_roster.csv | employee_code=EMP-0003 hire_date=10/06/2024 | duplicate_employee_code | `EMP-0003` | Keep the row with ISO hire_date and most recent job title; drop the redundant duplicate | deduplicated (kept canonical row) |
| 2 | master_roster.csv | employee_code=EMP-0003 hire_date=2024-06-10 | duplicate_employee_code | `EMP-0003` | Keep the row with ISO hire_date and most recent job title; drop the redundant duplicate | deduplicated (kept canonical row) |
| 3 | master_roster.csv | employee_code=EMP-0006 | invalid_corporate_email | `bilal.ahmed@gmail.com` | Must be a valid @premiumbposolutions.com mailbox; personal domains rejected. Employee excluded from load until HR confirms the corporate address | row excluded from employees load (pending HR confirmation) |
| 4 | master_roster.csv | employee_code=EMP-0008 | orphan_manager_reference | `EMP-9999` | manager_code not found in roster; load employee with manager NULL and reassign via HR review | loaded with manager_id NULL |
| 5 | master_roster.csv | employee_code=EMP-0003 column=hire_date | mixed_date_format | `10/06/2024` | Normalize to ISO yyyy-mm-dd using day-first parsing (d/m/Y — Pakistan convention); reject unparseable values | normalized |
| 6 | master_roster.csv | employee_code=EMP-0006 column=hire_date | mixed_date_format | `08/01/2024` | Normalize to ISO yyyy-mm-dd using day-first parsing (d/m/Y — Pakistan convention); reject unparseable values | normalized |
| 7 | master_roster.csv | employee_code=EMP-0009 column=hire_date | mixed_date_format | `12/03/2023` | Normalize to ISO yyyy-mm-dd using day-first parsing (d/m/Y — Pakistan convention); reject unparseable values | normalized |
| 8 | leave_balances.csv | employee_code=EMP-0002 type=AL year=2026 | conflicting_leave_balance | `used=26.0 > entitled+carried=25.0` | Over-subscription beyond entitlement; clamp used to entitlement+carried and flag for payroll review | clamped to entitled+carried |
| 9 | leave_balances.csv | employee_code=EMP-0010 type=CL year=2026 | negative_leave_balance | `entitled=10.0 carried=0.0 used=-2.0` | Negative balances are invalid; clamp to 0 and ask HR to verify the source ledger entry | clamped to 0 |
| 10 | leave_balances.csv | employee_code=EMP-0009 type=AL year=2026 | negative_leave_balance | `entitled=-5.0 carried=0.0 used=3.0` | Negative balances are invalid; clamp to 0 and ask HR to verify the source ledger entry | clamped to 0 |
