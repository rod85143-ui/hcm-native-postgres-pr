# =============================================================================
# HCM Platform — T28 Payslip PDF Generation
#
# Generates branded payslip PDFs using ReportLab with:
# - Company branding (Premium BPO Solutions)
# - Pay period, employee details
# - Itemized earnings/deductions from payslips.line_items
# - YTD totals
# - Net pay highlighted
# =============================================================================

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from io import BytesIO
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas
from reportlab.platypus import (
    Paragraph,
    Spacer,
    Table,
    TableStyle,
    Image,
)
from reportlab.lib.utils import ImageReader


# ---------------------------------------------------------------------------
# Branding / theme
# ---------------------------------------------------------------------------

COMPANY_NAME = "Premium BPO Solutions"
COMPANY_TAGLINE = "Human Capital Management Platform"
COMPANY_COLOR = colors.HexColor("#1f3a5f")      # Deep navy
COMPANY_COLOR_LIGHT = colors.HexColor("#e8edf5")  # Light navy
ACCENT_COLOR = colors.HexColor("#2a9d8f")        # Teal accent
TEXT_COLOR = colors.HexColor("#333333")
MUTED_COLOR = colors.HexColor("#666666")
GRID_COLOR = colors.HexColor("#cccccc")

CURRENCY = "PKR"


def _money(value: Decimal | float | int | None) -> str:
    """Format a monetary value with currency symbol."""
    if value is None:
        return f"{CURRENCY} 0.00"
    return f"{CURRENCY} {Decimal(str(value)):,.2f}"


def _build_payslip_pdf(
    employee_name: str,
    employee_code: str,
    work_email: str,
    title: str,
    department: str | None,
    pay_period_from: date,
    pay_period_to: date,
    pay_date: date,
    line_items: dict[str, Any],
    gross_pay: Decimal,
    total_deductions: Decimal,
    net_pay: Decimal,
    ytd_gross: Decimal | None = None,
    ytd_deductions: Decimal | None = None,
    ytd_net: Decimal | None = None,
) -> bytes:
    """
    Render a single payslip to PDF bytes using ReportLab.

    Returns the PDF as bytes.
    """
    buf = BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    width, height = A4

    margin = 20 * mm
    content_width = width - 2 * margin

    # ------------------------------------------------------------------
    # Header: Company branding
    # ------------------------------------------------------------------
    c.setFillColor(COMPANY_COLOR)
    c.rect(0, height - 40 * mm, width, 40 * mm, stroke=0, fill=1)

    c.setFillColor(colors.white)
    c.setFont("Helvetica-Bold", 16)
    c.drawString(margin, height - 18 * mm, COMPANY_NAME)

    c.setFont("Helvetica", 9)
    c.drawString(margin, height - 25 * mm, COMPANY_TAGLINE)

    # Accent stripe under header
    c.setFillColor(ACCENT_COLOR)
    c.rect(0, height - 42 * mm, width, 2 * mm, stroke=0, fill=1)

    # ------------------------------------------------------------------
    # Payslip title
    # ------------------------------------------------------------------
    c.setFillColor(TEXT_COLOR)
    c.setFont("Helvetica-Bold", 14)
    c.drawString(margin, height - 52 * mm, "PAYSLIP")

    c.setFont("Helvetica", 9)
    c.setFillColor(MUTED_COLOR)
    c.drawRightString(
        width - margin,
        height - 52 * mm,
        f"Period: {pay_period_from.strftime('%d %b %Y')} – {pay_period_to.strftime('%d %b %Y')}",
    )
    c.drawRightString(
        width - margin,
        height - 58 * mm,
        f"Pay Date: {pay_date.strftime('%d %b %Y')}",
    )

    # ------------------------------------------------------------------
    # Employee details block
    # ------------------------------------------------------------------
    y = height - 72 * mm

    c.setFillColor(COMPANY_COLOR)
    c.setFont("Helvetica-Bold", 10)
    c.drawString(margin, y, "Employee Details")
    c.setStrokeColor(GRID_COLOR)
    c.setLineWidth(0.5)
    c.line(margin, y - 2 * mm, width - margin, y - 2 * mm)

    y -= 8 * mm

    emp_data = [
        ("Name:", employee_name),
        ("Employee Code:", employee_code),
        ("Email:", work_email),
        ("Title:", title),
    ]
    if department:
        emp_data.append(("Department:", department))

    for label, value in emp_data:
        c.setFillColor(MUTED_COLOR)
        c.setFont("Helvetica-Bold", 8.5)
        c.drawString(margin, y, label)
        c.setFillColor(TEXT_COLOR)
        c.setFont("Helvetica", 8.5)
        c.drawString(margin + 35 * mm, y, str(value))
        y -= 5 * mm

    # ------------------------------------------------------------------
    # Earnings & Deductions table
    # ------------------------------------------------------------------
    y -= 4 * mm
    c.setFillColor(COMPANY_COLOR)
    c.setFont("Helvetica-Bold", 10)
    c.drawString(margin, y, "Earnings & Deductions")
    c.setStrokeColor(GRID_COLOR)
    c.line(margin, y - 2 * mm, width - margin, y - 2 * mm)

    y -= 6 * mm

    # Build table rows from line_items
    table_data: list[list[str]] = [["Description", "Amount"]]

    earnings = line_items.get("earnings", {})
    deductions = line_items.get("deductions", {})

    for key, val in earnings.items():
        table_data.append([key.replace("_", " ").title(), _money(val)])

    table_data.append(["", ""])  # separator row

    for key, val in deductions.items():
        table_data.append([key.replace("_", " ").title(), f"-{_money(val)}"])

    # Totals row
    table_data.append(["Gross Pay", _money(gross_pay)])
    table_data.append(["Total Deductions", f"-{_money(total_deductions)}"])
    table_data.append(["Net Pay", _money(net_pay)])

    table = Table(table_data, colWidths=[content_width * 0.7, content_width * 0.3])
    table.setStyle(
        TableStyle(
            [
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("BACKGROUND", (0, 0), (-1, 0), COMPANY_COLOR),
                ("ALIGN", (1, 0), (1, -1), "RIGHT"),
                ("GRID", (0, 0), (-1, -1), 0.5, GRID_COLOR),
                ("ROWBACKGROUNDS", (0, 1), (-1, -4), [colors.white, COMPANY_COLOR_LIGHT]),
                ("FONTNAME", (0, -3), (-1, -1), "Helvetica-Bold"),
                ("BACKGROUND", (0, -1), (-1, -1), ACCENT_COLOR),
                ("TEXTCOLOR", (0, -1), (-1, -1), colors.white),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )

    table_wrap, table_h = table.wrapOn(c, content_width, height)
    table.drawOn(c, margin, y - table_h)

    y -= table_h + 8 * mm

    # ------------------------------------------------------------------
    # YTD Totals
    # ------------------------------------------------------------------
    if ytd_gross is not None or ytd_deductions is not None or ytd_net is not None:
        c.setFillColor(COMPANY_COLOR)
        c.setFont("Helvetica-Bold", 10)
        c.drawString(margin, y, "Year-to-Date (YTD) Totals")
        c.setStrokeColor(GRID_COLOR)
        c.line(margin, y - 2 * mm, width - margin, y - 2 * mm)

        y -= 6 * mm

        ytd_data = [
            ["YTD Gross Pay", _money(ytd_gross or Decimal("0"))],
            ["YTD Deductions", f"-{_money(ytd_deductions or Decimal('0'))}"],
            ["YTD Net Pay", _money(ytd_net or Decimal("0"))],
        ]
        ytd_table = Table(ytd_data, colWidths=[content_width * 0.7, content_width * 0.3])
        ytd_table.setStyle(
            TableStyle(
                [
                    ("FONTNAME", (0, 0), (-1, -1), "Helvetica"),
                    ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                    ("ALIGN", (1, 0), (1, -1), "RIGHT"),
                    ("GRID", (0, 0), (-1, -1), 0.5, GRID_COLOR),
                    ("BACKGROUND", (0, -1), (-1, -1), COMPANY_COLOR_LIGHT),
                    ("FONTNAME", (0, -1), (-1, -1), "Helvetica-Bold"),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ("LEFTPADDING", (0, 0), (-1, -1), 6),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ]
            )
        )
        ytd_table_wrap, ytd_table_h = ytd_table.wrapOn(c, content_width, height)
        ytd_table.drawOn(c, margin, y - ytd_table_h)
        y -= ytd_table_h + 8 * mm

    # ------------------------------------------------------------------
    # Footer
    # ------------------------------------------------------------------
    c.setStrokeColor(GRID_COLOR)
    c.setLineWidth(0.5)
    c.line(margin, 20 * mm, width - margin, 20 * mm)

    c.setFillColor(MUTED_COLOR)
    c.setFont("Helvetica", 7.5)
    c.drawString(
        margin,
        14 * mm,
        f"{COMPANY_NAME} — Confidential payroll document. Generated on "
        f"{datetime.now().strftime('%d %b %Y %H:%M')}.",
    )
    c.drawRightString(
        width - margin,
        14 * mm,
        "This payslip is generated automatically and is valid for "
        "employee self-service download.",
    )

    c.showPage()
    c.save()

    buf.seek(0)
    return buf.read()


# ---------------------------------------------------------------------------
# XLSX summary generation (optional)
# ---------------------------------------------------------------------------

try:
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill, Alignment
    from openpyxl.utils import get_column_letter

    _OPENPYXL_AVAILABLE = True
except ImportError:
    _OPENPYXL_AVAILABLE = False


def _build_payslip_xlsx(
    employee_name: str,
    employee_code: str,
    work_email: str,
    title: str,
    department: str | None,
    pay_period_from: date,
    pay_period_to: date,
    pay_date: date,
    line_items: dict[str, Any],
    gross_pay: Decimal,
    total_deductions: Decimal,
    net_pay: Decimal,
    ytd_gross: Decimal | None = None,
    ytd_deductions: Decimal | None = None,
    ytd_net: Decimal | None = None,
) -> bytes:
    """
    Build a simple XLSX payslip summary using openpyxl.
    Returns the XLSX as bytes.
    """
    if not _OPENPYXL_AVAILABLE:
        raise RuntimeError("openpyxl is not installed")

    wb = Workbook()
    ws = wb.active
    ws.title = "Payslip"

    header_font = Font(bold=True, color="FFFFFF", size=11)
    header_fill = PatternFill("solid", fgColor="1F3A5F")
    title_font = Font(bold=True, size=14, color="1F3A5F")
    label_font = Font(bold=True, size=10)
    money_font = Font(size=10)
    net_font = Font(bold=True, size=11, color="2A9D8F")

    row = 1
    ws.cell(row=row, column=1, value=COMPANY_NAME).font = title_font
    row += 1
    ws.cell(row=row, column=1, value=COMPANY_TAGLINE).font = Font(size=9, color="666666")
    row += 2

    # Pay period info
    ws.cell(row=row, column=1, value="Payslip").font = Font(bold=True, size=12)
    row += 1
    ws.cell(row=row, column=1, value=f"Pay Period: {pay_period_from.strftime('%d %b %Y')} – {pay_period_to.strftime('%d %b %Y')}")
    row += 1
    ws.cell(row=row, column=1, value=f"Pay Date: {pay_date.strftime('%d %b %Y')}")
    row += 2

    # Employee details
    ws.cell(row=row, column=1, value="Employee Details").font = label_font
    row += 1
    emp_rows = [
        ("Name", employee_name),
        ("Employee Code", employee_code),
        ("Email", work_email),
        ("Title", title),
    ]
    if department:
        emp_rows.append(("Department", department))
    for label, value in emp_rows:
        ws.cell(row=row, column=1, value=label).font = label_font
        ws.cell(row=row, column=2, value=value).font = money_font
        row += 1
    row += 1

    # Earnings & deductions table
    ws.cell(row=row, column=1, value="Earnings & Deductions").font = label_font
    row += 1
    ws.cell(row=row, column=1, value="Description").font = header_font
    ws.cell(row=row, column=2, value="Amount").font = header_font
    ws.cell(row=row, column=1).fill = header_fill
    ws.cell(row=row, column=2).fill = header_fill
    row += 1

    earnings = line_items.get("earnings", {})
    deductions = line_items.get("deductions", {})

    for key, val in earnings.items():
        ws.cell(row=row, column=1, value=key.replace("_", " ").title()).font = money_font
        ws.cell(row=row, column=2, value=float(val)).font = money_font
        row += 1

    for key, val in deductions.items():
        ws.cell(row=row, column=1, value=key.replace("_", " ").title()).font = money_font
        ws.cell(row=row, column=2, value=-float(val)).font = money_font
        row += 1

    ws.cell(row=row, column=1, value="Gross Pay").font = label_font
    ws.cell(row=row, column=2, value=float(gross_pay)).font = label_font
    row += 1
    ws.cell(row=row, column=1, value="Total Deductions").font = label_font
    ws.cell(row=row, column=2, value=-float(total_deductions)).font = label_font
    row += 1
    ws.cell(row=row, column=1, value="Net Pay").font = net_font
    ws.cell(row=row, column=2, value=float(net_pay)).font = net_font
    row += 2

    # YTD totals
    if ytd_gross is not None or ytd_deductions is not None or ytd_net is not None:
        ws.cell(row=row, column=1, value="Year-to-Date (YTD) Totals").font = label_font
        row += 1
        ws.cell(row=row, column=1, value="YTD Gross Pay").font = money_font
        ws.cell(row=row, column=2, value=float(ytd_gross or Decimal("0"))).font = money_font
        row += 1
        ws.cell(row=row, column=1, value="YTD Deductions").font = money_font
        ws.cell(row=row, column=2, value=-float(ytd_deductions or Decimal("0"))).font = money_font
        row += 1
        ws.cell(row=row, column=1, value="YTD Net Pay").font = money_font
        ws.cell(row=row, column=2, value=float(ytd_net or Decimal("0"))).font = money_font
        row += 1

    # Column widths
    ws.column_dimensions["A"].width = 40
    ws.column_dimensions["B"].width = 20

    buf = BytesIO()
    wb.save(buf)
    buf.seek(0)
    return buf.read()

