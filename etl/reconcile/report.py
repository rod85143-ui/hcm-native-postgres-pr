"""HCM-T10 raw-source reconciliation against the staging database."""
import math

from etl.config import TERMINATED_STATUSES, log_json


def _text(value) -> str:
    if value is None:
        return ""
    try:
        if math.isnan(float(value)):
            return ""
    except (TypeError, ValueError):
        pass
    return str(value).strip()


def _cell(value) -> str:
    return str(value).replace("|", "\\|")


def _status(value: str) -> str:
    value = value.strip().lower()
    return "terminated" if value in TERMINATED_STATUSES else value


def _raw_department_totals(roster) -> dict[str, int]:
    totals: dict[str, int] = {}
    for _, row in roster.iterrows():
        if _status(_text(row["employment_status"])) == "terminated":
            continue
        department = _text(row["department_code"]) or "UNASSIGNED"
        totals[department] = totals.get(department, 0) + 1
    return totals


def _raw_leave_totals(balances) -> tuple[dict, int]:
    totals: dict[str, dict[str, float]] = {}
    invalid_values = 0
    for _, row in balances.iterrows():
        code = _text(row["leave_type_code"]) or "UNASSIGNED"
        aggregate = totals.setdefault(
            code, {"entitled": 0.0, "carried": 0.0, "used": 0.0}
        )
        for field, column in (
            ("entitled", "entitled_days"),
            ("carried", "carried_over_days"),
            ("used", "used_days"),
        ):
            try:
                aggregate[field] += float(row[column] or 0)
            except (TypeError, ValueError):
                invalid_values += 1
    return totals, invalid_values


def _excluded_rows(frame, kind: str) -> list[str]:
    lines = []
    for _, row in frame.iterrows():
        if kind == "roster":
            lines.append(
                f"| {row.get('_source_row', '')} | "
                f"{_cell(row.get('employee_code', ''))} | "
                f"{_cell(row.get('work_email', ''))} | "
                f"{'yes' if row.get('is_manager_in_source') else 'no'} | "
                f"{row.get('quarantine_reason', 'excluded')} |"
            )
        else:
            lines.append(
                f"| {row.get('_source_row', '')} | "
                f"{row.get('employee_code', '')} | "
                f"{row.get('leave_type_code', '')} | "
                f"{row.get('year', '')} | "
                f"{row.get('quarantine_reason', 'excluded')} |"
            )
    return lines


def run_reconciliation(
    conn, raw_roster, raw_balances, roster_exclusions, balance_exclusions, logger
) -> tuple[bool, str]:
    """Compare uncleaned legacy totals; cleaned parity is never an acceptance proof."""
    cur = conn.cursor()
    rows = [
        "# Raw-Source Reconciliation Report (HCM-T10)",
        "",
        "Comparisons use the raw legacy CSV totals, before deduplication, "
        "quarantine, or value cleaning. A cleaned-roster match is not proof of "
        "source parity. All mismatches must be explained and approved.",
        "",
    ]
    parity = True

    def row(label, legacy, actual, *, exact=True):
        nonlocal parity
        matches = abs(float(legacy) - float(actual)) < 1e-9 if not exact else legacy == actual
        result = "MATCH" if matches else "MISMATCH"
        parity = parity and matches
        rows.append(f"| {label} | {legacy} | {actual} | {result} |")

    # Headcount compares raw rows (including duplicate employee codes) and raw
    # status totals directly with persisted employees.
    raw_counts: dict[str, int] = {}
    for _, record in raw_roster.iterrows():
        status = _status(_text(record["employment_status"])) or "UNSPECIFIED"
        raw_counts[status] = raw_counts.get(status, 0) + 1
    cur.execute("select employment_status::text, count(*) from public.employees group by 1")
    db_status = dict(cur.fetchall())
    cur.execute("select count(*), count(distinct employee_code) from public.employees")
    db_total, db_unique = cur.fetchone()
    raw_codes = {
        str(code).strip() for code in raw_roster["employee_code"] if str(code).strip()
    }
    raw_unique = len(raw_codes)
    rows += [
        "## Headcount (raw row totals)",
        "",
        "| Metric | Raw legacy | Staging DB | Result |",
        "|---|---:|---:|---|",
    ]
    row("All roster rows", len(raw_roster), db_total)
    row("Distinct employee codes", raw_unique, db_unique)
    for status in sorted(set(raw_counts) | set(db_status)):
        row(f"Status: {status}", raw_counts.get(status, 0), db_status.get(status, 0))

    # Department totals are raw active rows, not deduplicated/cleaned rows.
    rows += [
        "",
        "## Department totals (raw non-terminated rows)",
        "",
        "| Department | Raw legacy | Staging DB | Result |",
        "|---|---:|---:|---|",
    ]
    legacy_departments = _raw_department_totals(raw_roster)
    cur.execute(
        """
        select coalesce(d.code, 'UNASSIGNED'), count(*)
        from public.employees e
        left join public.departments d on d.id = e.department_id
        where e.employment_status <> 'terminated'
        group by 1 order by 1
        """
    )
    db_departments = dict(cur.fetchall())
    for department in sorted(set(legacy_departments) | set(db_departments)):
        row(
            department, legacy_departments.get(department, 0),
            db_departments.get(department, 0),
        )

    # Opening-balance raw sums are never clamped. Invalid rows are separately
    # disclosed below, and remain a source-vs-staging mismatch.
    raw_leave, invalid_values = _raw_leave_totals(raw_balances)
    cur.execute(
        """
        select lt.code,
               sum(lb.entitled_days), sum(lb.carried_over_days), sum(lb.used_days)
        from public.leave_balances lb
        join public.leave_types lt on lt.id = lb.leave_type_id
        group by 1 order by 1
        """
    )
    db_leave = {code: (entitled, carried, used)
                for code, entitled, carried, used in cur.fetchall()}
    rows += [
        "",
        "## Opening leave balance totals (raw, unclamped)",
        "",
        "| Leave type | Metric | Raw legacy | Staging DB | Result |",
        "|---|---|---:|---:|---|",
    ]
    for code in sorted(set(raw_leave) | set(db_leave)):
        legacy = raw_leave.get(code, {"entitled": 0, "carried": 0, "used": 0})
        actual = db_leave.get(code, (0, 0, 0))
        for metric, legacy_value, db_value in (
            ("entitled", legacy["entitled"], actual[0]),
            ("carried", legacy["carried"], actual[1]),
            ("used", legacy["used"], actual[2]),
        ):
            row(
                f"{code} / {metric}", f"{legacy_value:g}", f"{float(db_value):g}",
                exact=False,
            )
    row("Unparseable raw balance values", invalid_values, 0)

    rows += [
        "",
        "## Explicit exclusions and adjustments",
        "",
        f"- Roster rows quarantined or excluded: {len(roster_exclusions)}",
        "- Opening-balance clamps: **0** (source amounts are never changed).",
        f"- Opening-balance rows excluded: {len(balance_exclusions)}",
        "",
        "### Roster quarantine",
        "",
        "| CSV row | Employee code | Work email | Manager in source | Reason |",
        "|---:|---|---|---|---|",
    ]
    rows += _excluded_rows(roster_exclusions, "roster") or [
        "| — | — | — | — | none |"
    ]
    rows += [
        "",
        "### Opening-balance exclusions",
        "",
        "| CSV row | Employee code | Leave type | Year | Reason |",
        "|---:|---|---|---:|---|",
    ]
    rows += _excluded_rows(balance_exclusions, "balance") or [
        "| — | — | — | — | none |"
    ]

    rows += [
        "",
        f"**Raw-source parity: {'PASS' if parity else 'FAIL'}**",
        "",
        "A PASS requires the raw legacy totals to match staging. It is not "
        "inferred from a cleaned subset; exclusions are listed above and "
        "require explicit source-owner review.",
        "",
    ]
    report = "\n".join(rows) + "\n"
    log_json(
        logger, "INFO", stage="reconciliation",
        parity="PASS" if parity else "FAIL",
        raw_roster_rows=len(raw_roster), db_roster_rows=db_total,
        raw_unique_employee_codes=raw_unique, db_unique_employee_codes=db_unique,
        raw_balance_rows=len(raw_balances),
        excluded_roster_rows=len(roster_exclusions),
        excluded_balance_rows=len(balance_exclusions),
        opening_balance_clamps=0,
    )
    return parity, report
