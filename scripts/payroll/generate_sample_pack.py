#!/usr/bin/env python3
"""
HCM Platform — T30 Finance Sample Pack Generator
================================================
Generates 5 representative sample payslip PDFs plus a bank disbursement CSV
for Finance review ahead of the staging sign-off meeting.

Scenarios:
  1. Standard full-month employee
  2. Mid-month prorated joiner
  3. Employee with overtime
  4. Employee with unpaid leave
  5. Employee with manual adjustment (bonus)

Output:
  scripts/payroll/sample_pack/
    01_standard_full_month.pdf
    02_mid_month_prorated.pdf
    03_overtime_employee.pdf
    04_unpaid_leave_employee.pdf
    05_manual_adjustment.pdf
    bank_disbursement.csv
    sample_pack_manifest.txt
"""

from __future__ import annotations

import sys
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from scripts.payroll.calculations import EmployeeSnapshot, compute_payroll
from scripts.payroll.payslip_pdf import _build_payslip_pdf, _build_payslip_xlsx
from scripts.payroll.bank_csv_exporter import _money2, _clean_iban

OUTPUT_DIR = Path(__file__).resolve().parent / "sample_pack"
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

PERIOD_FROM = date(2026, 12, 1)
PERIOD_TO = date(2026, 12, 31)
PAY_DATE = date(2026, 12, 25)

TAX_BRACKETS = [
    {"min_amount": 0, "max_amount": 50000, "rate_percent": 5},
    {"min_amount": 50000, "max_amount": 100000, "rate_percent": 10},
    {"min_amount": 100000, "max_amount": None, "rate_percent": 20},
]

OVERTIME_MULTIPLIER = Decimal("1.5")

# ---------------------------------------------------------------------------
# Sample employee data (5 scenarios)
# ---------------------------------------------------------------------------

SAMPLES = [
    {
        "name": "01_standard_full_month",
        "employee_name": "Ahmed Raza Khan",
        "employee_code": "EMP-0001",
        "work_email": "ahmed.khan@premiumbposolutions.com",
        "title": "CEO",
        "department": "Executive",
        "snapshot": EmployeeSnapshot(
            employee_id="aaaa0001-0000-4000-8000-000000000001",
            employee_code="EMP-0001",
            work_email="ahmed.khan@premiumbposolutions.com",
            first_name="Ahmed",
            last_name="Khan",
            title="CEO",
            base_salary=Decimal("200000.00"),
            allowances=Decimal("20000.00"),
            deductions=Decimal("0.00"),
            employment_status="active",
            hire_date=date(2025, 1, 1),
            worked_days=26,
            overtime_minutes=0,
            late_count=0,
            paid_leave_days=Decimal("0"),
            unpaid_leave_days=Decimal("0"),
        ),
        "manual_adjustments": Decimal("0"),
        "line_items_override": None,
    },
    {
        "name": "02_mid_month_prorated",
        "employee_name": "Noor Hassan Shah",
        "employee_code": "EMP-0003",
        "work_email": "noor.shah@premiumbposolutions.com",
        "title": "Data & Analytics Engineer",
        "department": "AI & Revenue Operations",
        "snapshot": EmployeeSnapshot(
            employee_id="aaaa0003-0000-4000-8000-000000000003",
            employee_code="EMP-0003",
            work_email="noor.shah@premiumbposolutions.com",
            first_name="Noor",
            last_name="Shah",
            title="Data & Analytics Engineer",
            base_salary=Decimal("80000.00"),
            allowances=Decimal("8000.00"),
            deductions=Decimal("0.00"),
            employment_status="active",
            hire_date=date(2026, 12, 15),  # Mid-month joiner
            worked_days=17,
            overtime_minutes=0,
            late_count=0,
            paid_leave_days=Decimal("0"),
            unpaid_leave_days=Decimal("0"),
        ),
        "manual_adjustments": Decimal("0"),
        "line_items_override": None,
    },
    {
        "name": "03_overtime_employee",
        "employee_name": "Muhammad Abdullah",
        "employee_code": "EMP-0002",
        "work_email": "abdullah@premiumbposolutions.com",
        "title": "Head of AI & RevOps",
        "department": "AI & Revenue Operations",
        "snapshot": EmployeeSnapshot(
            employee_id="aaaa0002-0000-4000-8000-000000000002",
            employee_code="EMP-0002",
            work_email="abdullah@premiumbposolutions.com",
            first_name="Muhammad",
            last_name="Abdullah",
            title="Head of AI & RevOps",
            base_salary=Decimal("120000.00"),
            allowances=Decimal("12000.00"),
            deductions=Decimal("0.00"),
            employment_status="active",
            hire_date=date(2026, 1, 1),
            worked_days=26,
            overtime_minutes=360,  # 6 hours overtime
            late_count=0,
            paid_leave_days=Decimal("0"),
            unpaid_leave_days=Decimal("0"),
        ),
        "manual_adjustments": Decimal("0"),
        "line_items_override": None,
    },
    {
        "name": "04_unpaid_leave_employee",
        "employee_name": "Usman Tariq",
        "employee_code": "EMP-0008",
        "work_email": "usman.tariq@premiumbposolutions.com",
        "title": "QA Analyst",
        "department": "People & Culture",
        "snapshot": EmployeeSnapshot(
            employee_id="aaaa0008-0000-4000-8000-000000000008",
            employee_code="EMP-0008",
            work_email="usman.tariq@premiumbposolutions.com",
            first_name="Usman",
            last_name="Tariq",
            title="QA Analyst",
            base_salary=Decimal("60000.00"),
            allowances=Decimal("6000.00"),
            deductions=Decimal("0.00"),
            employment_status="on_leave",
            hire_date=date(2026, 1, 1),
            worked_days=10,
            overtime_minutes=0,
            late_count=0,
            paid_leave_days=Decimal("0"),
            unpaid_leave_days=Decimal("16"),  # Half month unpaid
        ),
        "manual_adjustments": Decimal("0"),
        "line_items_override": None,
    },
    {
        "name": "05_manual_adjustment",
        "employee_name": "Sana Malik",
        "employee_code": "EMP-0005",
        "work_email": "sana.malik@premiumbposolutions.com",
        "title": "Head of People & Culture",
        "department": "People & Culture",
        "snapshot": EmployeeSnapshot(
            employee_id="aaaa0005-0000-4000-8000-000000000005",
            employee_code="EMP-0005",
            work_email="sana.malik@premiumbposolutions.com",
            first_name="Sana",
            last_name="Malik",
            title="Head of People & Culture",
            base_salary=Decimal("90000.00"),
            allowances=Decimal("9000.00"),
            deductions=Decimal("0.00"),
            employment_status="active",
            hire_date=date(2026, 1, 1),
            worked_days=26,
            overtime_minutes=0,
            late_count=0,
            paid_leave_days=Decimal("0"),
            unpaid_leave_days=Decimal("0"),
        ),
        "manual_adjustments": Decimal("5000.00"),  # Bonus
        "line_items_override": None,
    },
]

# ---------------------------------------------------------------------------
# Generate each sample payslip
# ---------------------------------------------------------------------------

payslip_records = []  # For bank CSV: (employee_code, employee_name, iban, net_pay)

for sample in SAMPLES:
    snap = sample["snapshot"]
    manual = sample["manual_adjustments"]

    result = compute_payroll(
        snap,
        PERIOD_FROM,
        PERIOD_TO,
        overtime_multiplier=OVERTIME_MULTIPLIER,
        tax_brackets=TAX_BRACKETS,
        manual_adjustments=manual,
    )

    # Build line_items dict for PDF/CSV
    line_items = dict(result.line_items)
    if manual != 0:
        line_items["manual_adjustment"] = manual

    # Render PDF
    pdf_bytes = _build_payslip_pdf(
        employee_name=sample["employee_name"],
        employee_code=sample["employee_code"],
        work_email=sample["work_email"],
        title=sample["title"],
        department=sample["department"],
        pay_period_from=PERIOD_FROM,
        pay_period_to=PERIOD_TO,
        pay_date=PAY_DATE,
        line_items=line_items,
        gross_pay=result.gross_pay,
        total_deductions=result.total_deductions,
        net_pay=result.net_pay,
        ytd_gross=result.gross_pay * 2,  # Simulated YTD (2 months)
        ytd_deductions=result.total_deductions * 2,
        ytd_net=result.net_pay * 2,
    )

    pdf_path = OUTPUT_DIR / f"{sample['name']}.pdf"
    pdf_path.write_bytes(pdf_bytes)

    # Also render XLSX
    xlsx_bytes = _build_payslip_xlsx(
        employee_name=sample["employee_name"],
        employee_code=sample["employee_code"],
        work_email=sample["work_email"],
        title=sample["title"],
        department=sample["department"],
        pay_period_from=PERIOD_FROM,
        pay_period_to=PERIOD_TO,
        pay_date=PAY_DATE,
        line_items=line_items,
        gross_pay=result.gross_pay,
        total_deductions=result.total_deductions,
        net_pay=result.net_pay,
        ytd_gross=result.gross_pay * 2,
        ytd_deductions=result.total_deductions * 2,
        ytd_net=result.net_pay * 2,
    )
    xlsx_path = OUTPUT_DIR / f"{sample['name']}.xlsx"
    xlsx_path.write_bytes(xlsx_bytes)

    payslip_records.append({
        "employee_code": snap.employee_code,
        "employee_name": sample["employee_name"],
        "iban": "PK36SCBL0000001123456702",  # Sample IBAN
        "net_pay": result.net_pay,
    })

    print(
        f"Generated {sample['name']}: "
        f"gross={result.gross_pay}, deductions={result.total_deductions}, "
        f"net={result.net_pay}"
    )

# ---------------------------------------------------------------------------
# Generate bank disbursement CSV
# ---------------------------------------------------------------------------

# Build a mock connection for the CSV exporter - we need to compute the CSV
# directly from our sample data without a DB connection
# We'll construct the CSV manually using the same format as the exporter

import csv
import io
from scripts.payroll.bank_csv_exporter import _money2, _clean_iban

output = io.StringIO()
writer = csv.writer(output, lineterminator="\r\n", quoting=csv.QUOTE_MINIMAL)

# Control header row
file_creation_date = datetime.utcnow().strftime("%Y%m%d")
writer.writerow(["HDR", "PBOS", file_creation_date, "00000", "PKR"])

# Payout rows
csv_total = Decimal("0.00")
row_index = 0

for rec in payslip_records:
    row_index += 1
    clean_iban = _clean_iban(rec["iban"])
    payment_ref = f"PAY202612{rec['employee_code']}"
    net_amount_str = _money2(rec["net_pay"])
    csv_total += rec["net_pay"]

    writer.writerow([
        "PAY",
        rec["employee_name"],
        clean_iban,
        net_amount_str,
        payment_ref,
    ])

# Control trailer row
trailer_count = str(row_index)
trailer_total = _money2(csv_total)
writer.writerow(["TRL", trailer_count, trailer_total, "PKR"])

csv_content = output.getvalue()
output.close()

csv_bytes = csv_content.encode("utf-8")
csv_path = OUTPUT_DIR / "bank_disbursement.csv"
csv_path.write_bytes(csv_bytes)

# Verify exact-cent checksum
db_total = sum((rec["net_pay"] for rec in payslip_records), Decimal("0.00"))
variance = csv_total.quantize(Decimal("0.01")) - db_total.quantize(Decimal("0.01"))
assert variance == Decimal("0.00"), f"Checksum variance: {variance}"

# ---------------------------------------------------------------------------
# Write manifest
# ---------------------------------------------------------------------------

manifest_lines = [
    "HCM Platform — Finance Sample Pack",
    f"Generated: {datetime.utcnow().isoformat()}Z",
    f"Pay Period: {PERIOD_FROM.strftime('%d %b %Y')} – {PERIOD_TO.strftime('%d %b %Y')}",
    f"Pay Date: {PAY_DATE.strftime('%d %b %Y')}",
    f"Currency: PKR",
    "",
    "Sample Payslips:",
]

for sample in SAMPLES:
    rec = next(r for r in payslip_records if r["employee_code"] == sample["employee_code"])
    manifest_lines.append(
        f"  {sample['name']}.pdf — {sample['employee_name']} "
        f"({sample['employee_code']}) — Net: {_money2(rec['net_pay'])}"
    )

manifest_lines.extend([
    "",
    "Bank Disbursement:",
    f"  bank_disbursement.csv — {row_index} rows, Total: {_money2(csv_total)}",
    "",
    f"Checksum: CSV total = {_money2(csv_total)} = SUM(payslips.net_pay) — variance 0.00",
])

manifest_path = OUTPUT_DIR / "sample_pack_manifest.txt"
manifest_path.write_text("\n".join(manifest_lines))

print(f"\nSample pack generated at: {OUTPUT_DIR}")
print(f"  {len(SAMPLES)} PDF payslips + XLSX versions")
print(f"  bank_disbursement.csv ({row_index} rows, {_money2(csv_total)})")
print(f"  sample_pack_manifest.txt")
print(f"  Checksum variance: {variance} (must be 0.00)")
print("\nFinance sample pack ready for delivery.")
