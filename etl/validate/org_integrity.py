"""HCM-T8: Post-load org-chart hierarchy & integrity validation.

Runs the recursive-CTE validation function deployed with the migrations
(validate_org_integrity) and confirms the required indexes exist.
"""
from etl.config import log_json

REQUIRED_INDEXES = [
    "idx_employees_manager_id",
    "idx_employees_department",
    "idx_employees_status",
]


def run_validation(conn, logger) -> tuple[bool, list[dict]]:
    cur = conn.cursor()

    cur.execute("select check_name, severity, detail from public.validate_org_integrity()")
    findings = [
        {"check": name, "severity": severity, "detail": detail}
        for name, severity, detail in cur.fetchall()
    ]
    for f in findings:
        level = "ERROR" if f["severity"] == "error" else "WARNING"
        log_json(logger, level, stage="org_validation", **f)

    cur.execute(
        """
        select indexname from pg_indexes
        where schemaname = 'public' and tablename = 'employees'
        """
    )
    index_names = {row[0] for row in cur.fetchall()}
    missing = [i for i in REQUIRED_INDEXES if i not in index_names]
    if missing:
        log_json(logger, "ERROR", stage="org_validation", missing_indexes=missing)

    errors = [f for f in findings if f["severity"] == "error"]
    circular = sum(1 for f in errors if f["check"] == "circular_loop")
    orphan = sum(1 for f in errors if f["check"] == "orphan_manager")
    ok = not errors and not missing
    log_json(
        logger, "INFO", stage="org_validation",
        circular_loops=circular, orphan_nodes=orphan,
        total_findings=len(findings), passed=ok,
    )
    return ok, findings
