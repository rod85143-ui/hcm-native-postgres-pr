"""HCM-T6: Legacy HR spreadsheet audit.

Profiles every raw export and produces a written Exception Log (CSV + Markdown)
listing each dirty row with the detected issue and the PROPOSED CLEANING RULE,
before anything is loaded into the staging database.

Detected issue classes:
  duplicate_employee_code   - two roster rows share one employee_code
  invalid_corporate_email   - work_email is not a valid @<domain> address
  orphan_manager_reference   - manager_code does not exist in the roster
  mixed_date_format          - hire/termination date not in ISO yyyy-mm-dd
  negative_leave_balance     - negative entitled or used days
  conflicting_leave_balance  - used days exceed entitled + carried over
  inactive_manager_active_staff - terminated manager referenced by active staff
"""
import re
from dataclasses import dataclass, field

from etl.config import (
    CORPORATE_EMAIL_DOMAIN,
    DATE_FORMATS,
    TERMINATED_STATUSES,
    log_json,
)

EMAIL_RE = re.compile(
    r"^[a-z0-9][a-z0-9._%+-]*[a-z0-9]@" + re.escape(CORPORATE_EMAIL_DOMAIN) + r"$"
)
ISO_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


@dataclass
class ExceptionLog:
    rows: list = field(default_factory=list)

    def add(self, source: str, row_ref: str, issue: str, value: str,
            rule: str, action: str) -> None:
        self.rows.append(
            {
                "source": source,
                "row_ref": row_ref,
                "issue": issue,
                "offending_value": value,
                "proposed_rule": rule,
                "action_taken": action,
            }
        )

    def to_csv(self, path) -> int:
        import csv

        with open(path, "w", newline="") as fh:
            writer = csv.DictWriter(fh, fieldnames=[
                "source", "row_ref", "issue", "offending_value",
                "proposed_rule", "action_taken",
            ])
            writer.writeheader()
            writer.writerows(self.rows)
        return len(self.rows)

    def to_markdown(self, path) -> str:
        lines = [
            "# Legacy HR Data — Exception Log (HCM-T6)",
            "",
            "Written audit of every dirty row found in the legacy spreadsheets, "
            "with the proposed cleaning rule applied (or deferred for HR sign-off) "
            "before the staging load. Deliverable for the Head of AI & Revenue "
            "Operations review.",
            "",
            f"Total exceptions: **{len(self.rows)}**",
            "",
            "| # | Source | Row | Issue | Value | Proposed rule | Action |",
            "|---|--------|-----|-------|-------|---------------|--------|",
        ]
        for i, r in enumerate(self.rows, 1):
            lines.append(
                f"| {i} | {r['source']} | {r['row_ref']} | {r['issue']} | "
                f"`{r['offending_value']}` | {r['proposed_rule']} | {r['action_taken']} |"
            )
        text = "\n".join(lines) + "\n"
        with open(path, "w") as fh:
            fh.write(text)
        return text


def _is_iso(value: str) -> bool:
    return bool(ISO_RE.match(value or ""))


def _is_parseable(value: str) -> bool:
    from datetime import datetime

    for fmt in DATE_FORMATS:
        try:
            datetime.strptime(value, fmt)
            return True
        except ValueError:
            continue
    return False


def _is_ambiguous_day_month(value: str) -> bool:
    parts = re.split(r"[/.-]", (value or "").strip())
    if len(parts) != 3 or len(parts[2]) != 4:
        return False
    try:
        first, second = int(parts[0]), int(parts[1])
    except ValueError:
        return False
    return 1 <= first <= 12 and 1 <= second <= 12


def _masked(value: str) -> str:
    value = (value or "").strip()
    return f"***{value[-4:]}" if value else ""


def audit_master_roster(roster, exc: ExceptionLog) -> None:
    codes = roster["employee_code"].str.strip()

    for _, row in roster[codes.eq("")].iterrows():
        exc.add(
            "master_roster.csv",
            f"row={row.name + 2}",
            "missing_employee_code",
            "",
            "Employee code is required to identify the employee and resolve "
            "reporting relationships",
            "row quarantined from load",
        )

    # 1) duplicate employee codes
    for code in sorted(codes[codes.ne("") & codes.duplicated()].unique()):
        dupes = roster[codes == code]
        for _, row in dupes.iterrows():
            exc.add(
                "master_roster.csv",
                f"employee_code={code} hire_date={row['hire_date']}",
                "duplicate_employee_code",
                code,
                "Prefer a row with a valid corporate email and a successfully "
                "parsed hire date; among parsed dates, keep the latest. "
                "Quarantine other copies for HR review",
                "duplicate candidates profiled; one retained and the others quarantined",
            )

    # 2) invalid corporate emails
    referenced_manager_codes = set(roster["manager_code"].fillna("").str.strip())
    for _, row in roster.iterrows():
        email = (row["work_email"] or "").strip().lower()
        if not EMAIL_RE.match(email):
            is_manager = row["employee_code"].strip() in referenced_manager_codes
            exc.add(
                "master_roster.csv",
                f"employee_code={row['employee_code']}",
                "invalid_corporate_email",
                row["work_email"],
                f"Must be a valid @{CORPORATE_EMAIL_DOMAIN} mailbox; personal "
                "domains rejected. Keep the complete source row in quarantine "
                "until HR confirms the corporate address",
                "row quarantined and reported; not loaded"
                + ("; referenced as a manager in source" if is_manager else ""),
            )

    # 3) orphan manager references
    valid_codes = set(codes.unique())
    for _, row in roster.iterrows():
        mgr = (row["manager_code"] or "").strip()
        if mgr and mgr not in valid_codes:
            exc.add(
                "master_roster.csv",
                f"employee_code={row['employee_code']}",
                "orphan_manager_reference",
                mgr,
                "manager_code not found in roster; load employee with "
                "manager NULL and reassign via HR review",
                "loaded with manager_id NULL",
            )

    # 4) mixed date formats
    for _, row in roster.iterrows():
        for col in ("hire_date", "termination_date"):
            value = (row[col] or "").strip()
            if not value and col == "hire_date":
                exc.add(
                    "master_roster.csv",
                    f"employee_code={row['employee_code']} column={col}",
                    "missing_hire_date",
                    "",
                    "Hire date is required; confirm the source record with HR",
                    "row quarantined from load",
                )
                continue
            if not value:
                continue
            if not _is_parseable(value):
                exc.add(
                    "master_roster.csv",
                    f"employee_code={row['employee_code']} column={col}",
                    "unparseable_hire_date" if col == "hire_date"
                    else "unparseable_termination_date",
                    value,
                    "Confirm the source date with HR; do not infer an invalid date",
                    "hire-date row quarantined from load" if col == "hire_date"
                    else "termination date retained as NULL",
                )
            elif not _is_iso(value):
                exc.add(
                    "master_roster.csv",
                    f"employee_code={row['employee_code']} column={col}",
                    "mixed_date_format",
                    value,
                    "Normalize to ISO yyyy-mm-dd using day-first parsing "
                    "(d/m/Y — Pakistan convention)",
                    "normalized",
                )
            if _is_ambiguous_day_month(value):
                exc.add(
                    "master_roster.csv",
                    f"employee_code={row['employee_code']} column={col}",
                    "ambiguous_day_month_date",
                    value,
                    "Day-first convention selected; HR must confirm values where "
                    "both day and month are 1-12",
                    "parsed day-first and flagged",
                )

    # 5) Profile duplicate confidential identifiers without writing the full
    #    government ID or bank account into the exception log.
    for column, issue in (
        ("national_id", "duplicate_national_id"),
        ("bank_iban", "duplicate_bank_iban"),
    ):
        values = roster[column].fillna("").astype(str).str.strip()
        normalized = values.str.upper().str.replace(r"[\s-]", "", regex=True)
        duplicated = normalized.ne("") & normalized.duplicated(keep=False)
        for index in normalized[duplicated].index:
            row = roster.loc[index]
            exc.add(
                "master_roster.csv",
                f"employee_code={row['employee_code']} column={column}",
                issue,
                _masked(normalized.loc[index]),
                f"Investigate duplicate {column} values with HR/Finance; "
                "do not merge employee records",
                "flagged for review; no automatic change",
            )

    # 6) inactive manager referenced by active staff
    by_code = {
        r["employee_code"].strip(): r for _, r in roster.iterrows()
    }
    for _, row in roster.iterrows():
        mgr_code = (row["manager_code"] or "").strip()
        if not mgr_code or mgr_code not in by_code:
            continue
        mgr_status = (by_code[mgr_code]["employment_status"] or "").strip().lower()
        if (
            row["employment_status"].strip().lower() not in TERMINATED_STATUSES
            and mgr_status in TERMINATED_STATUSES
        ):
            exc.add(
                "master_roster.csv",
                f"employee_code={row['employee_code']}",
                "inactive_manager_active_staff",
                f"{mgr_code} ({mgr_status})",
                "Active staff must not report to terminated employees; "
                "escalate to HR for reassignment",
                "loaded as-is; flagged for HR reassignment",
            )


def audit_leave_balances(balances, exc: ExceptionLog) -> None:
    for _, row in balances.iterrows():
        try:
            entitled = float(row["entitled_days"] or 0)
            carried = float(row["carried_over_days"] or 0)
            used = float(row["used_days"] or 0)
        except ValueError:
            exc.add(
                "leave_balances.csv",
                f"employee_code={row['employee_code']} type={row['leave_type_code']}",
                "non_numeric_balance",
                f"{row['entitled_days']}/{row['used_days']}",
                "Reject non-numeric balances; require HR re-export",
                "row excluded",
            )
            continue

        ref = f"employee_code={row['employee_code']} type={row['leave_type_code']} year={row['year']}"
        if entitled < 0 or used < 0 or carried < 0:
            exc.add(
                "leave_balances.csv", ref, "negative_leave_balance",
                f"entitled={entitled} carried={carried} used={used}",
                "Do not alter an opening ledger balance; quarantine and request "
                "a corrected source ledger entry",
                "excluded from load; raw amount retained for reconciliation",
            )
        elif used > entitled + carried:
            exc.add(
                "leave_balances.csv", ref, "conflicting_leave_balance",
                f"used={used} > entitled+carried={entitled + carried}",
                "Do not alter an opening ledger balance; quarantine and request "
                "a corrected source ledger entry",
                "excluded from load; raw amount retained for reconciliation",
            )


def run_audit(roster, balances, logger) -> ExceptionLog:
    exc = ExceptionLog()
    audit_master_roster(roster, exc)
    audit_leave_balances(balances, exc)
    for row in exc.rows:
        log_json(logger, "WARNING", **row)
    return exc
