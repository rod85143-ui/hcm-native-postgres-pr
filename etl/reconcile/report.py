"""HCM-T10: Staging reconciliation report.

Compares the APPROVED legacy totals (post-cleaning source of truth) against
the staging Postgres database:
  - active / inactive headcount
  - department totals
  - opening leave balances by type (entitled / carried / used)

100% numeric parity is the Sprint-1 acceptance criterion.
"""
from etl.config import log_json


def _dept_totals(roster) -> dict:
    totals: dict[str, int] = {}
    for _, r in roster.iterrows():
        if r["employment_status"] in {"terminated", "resigned", "separated"}:
            continue
        dept = (r["department_code"] or "").strip() or "UNASSIGNED"
        totals[dept] = totals.get(dept, 0) + 1
    return totals


def _leave_opening(balances) -> dict:
    opening: dict[str, dict[str, float]] = {}
    for _, r in balances.iterrows():
        code = r["leave_type_code"]
        agg = opening.setdefault(code, {"entitled": 0.0, "carried": 0.0, "used": 0.0})
        agg["entitled"] += float(r["entitled_days"])
        agg["carried"] += float(r["carried_over_days"])
        agg["used"] += float(r["used_days"])
    return opening


def run_reconciliation(conn, roster, balances, logger) -> tuple[bool, str]:
    cur = conn.cursor()
    rows: list[str] = []
    parity = True

    # ---- headcount --------------------------------------------------------
    cur.execute("select count(*) from public.employees where employment_status = 'terminated'")
    db_inactive = cur.fetchone()[0]
    cur.execute("select count(*) from public.employees where employment_status <> 'terminated'")
    db_active = cur.fetchone()[0]
    legacy_active = sum(
        1 for _, r in roster.iterrows()
        if r["employment_status"] not in {"terminated", "resigned", "separated"}
    )
    legacy_inactive = len(roster) - legacy_active

    def row(label, legacy, actual):
        nonlocal parity
        match = "OK" if legacy == actual else "MISMATCH"
        if legacy != actual:
            parity = False
        rows.append(f"| {label} | {legacy} | {actual} | {match} |")

    rows += [
        "# Staging Reconciliation Report (HCM-T10)",
        "",
        "Approved legacy totals (post-cleaning) vs staging Postgres.",
        "",
        "## Headcount",
        "",
        "| Metric | Legacy | Staging DB | Status |",
        "|---|---|---|---|",
    ]
    row("Active headcount", legacy_active, db_active)
    row("Inactive (terminated) headcount", legacy_inactive, db_inactive)

    # ---- department totals -------------------------------------------------
    rows += [
        "",
        "## Department totals (active staff)",
        "",
        "| Department | Legacy | Staging DB | Status |",
        "|---|---|---|---|",
    ]
    legacy_depts = _dept_totals(roster)
    cur.execute(
        """
        select coalesce(d.code, 'UNASSIGNED'), count(*)
        from public.employees e
        left join public.departments d on d.id = e.department_id
        where e.employment_status <> 'terminated'
        group by 1 order by 1
        """
    )
    db_depts = dict(cur.fetchall())
    for dept in sorted(set(legacy_depts) | set(db_depts)):
        row(dept, legacy_depts.get(dept, 0), db_depts.get(dept, 0))

    # ---- opening leave balances by type -------------------------------------
    rows += [
        "",
        "## Opening leave balances by type",
        "",
        "| Leave type | Metric | Legacy | Staging DB | Status |",
        "|---|---|---|---|---|",
    ]
    legacy_leave = _leave_opening(balances)
    cur.execute(
        """
        select lt.code,
               sum(lb.entitled_days), sum(lb.carried_over_days), sum(lb.used_days)
        from public.leave_balances lb
        join public.leave_types lt on lt.id = lb.leave_type_id
        group by 1 order by 1
        """
    )
    db_leave = {c: (e, co, u) for c, e, co, u in cur.fetchall()}
    for code in sorted(set(legacy_leave) | set(db_leave)):
        leg = legacy_leave.get(code, {"entitled": 0, "carried": 0, "used": 0})
        dbt = db_leave.get(code, (0, 0, 0))
        for metric, lv, dv in (
            ("entitled", leg["entitled"], float(dbt[0])),
            ("carried over", leg["carried"], float(dbt[1])),
            ("used", leg["used"], float(dbt[2])),
        ):
            match = "OK" if abs(lv - dv) < 1e-9 else "MISMATCH"
            if match != "OK":
                parity = False
            rows.append(f"| {code} | {metric} | {lv:g} | {dv:g} | {match} |")

    rows += [
        "",
        f"**Overall parity: {'PASS' if parity else 'FAIL'}**",
        "",
    ]
    report = "\n".join(rows) + "\n"

    log_json(logger, "INFO", stage="reconciliation",
             parity="PASS" if parity else "FAIL",
             legacy_active=legacy_active, db_active=db_active)
    return parity, report
