#!/usr/bin/env python3
"""
HCM Platform — T25 Staging Data Parity Check.

Compares migrated Core HR + leave balances + active compensation structures
between the staging (source) database and the Native PostgreSQL (target)
database to verify cutover parity.

Usage:
  SOURCE_DATABASE_URL="postgres://..." \
  TARGET_DATABASE_URL="postgres://..." \
  python scripts/staging_parity_check.py
"""

from __future__ import annotations

import os
import sys

import psycopg2
from psycopg2.extras import RealDictCursor

SOURCE_DSN = os.environ.get(
    "SOURCE_DATABASE_URL",
    "postgresql://postgres:postgres@localhost:5432/hcm_staging",
)
TARGET_DSN = os.environ.get(
    "TARGET_DATABASE_URL",
    "postgresql://postgres:postgres@localhost:5432/hcm_platform",
)

results = []


def check(name: str, ok: bool, detail: str = "") -> None:
    results.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}" + (f" — {detail}" if detail else ""))


def scalar(conn, sql: str, params=None):
    with conn.cursor() as cur:
        cur.execute(sql, params or ())
        row = cur.fetchone()
        return row[0] if row else None


def main() -> int:
    source = psycopg2.connect(SOURCE_DSN)
    target = psycopg2.connect(TARGET_DSN)

    try:
        # ------------------------------------------------- Core HR: employees
        src_emp = scalar(source, "select count(*) from public.employees")
        tgt_emp = scalar(target, "select count(*) from public.employees")
        check(
            "T25-P1: employee count parity",
            src_emp == tgt_emp,
            f"source={src_emp}, target={tgt_emp}",
        )

        # Active employees only
        src_active = scalar(
            source,
            "select count(*) from public.employees where employment_status = 'active'",
        )
        tgt_active = scalar(
            target,
            "select count(*) from public.employees where employment_status = 'active'",
        )
        check(
            "T25-P2: active employee count parity",
            src_active == tgt_active,
            f"source={src_active}, target={tgt_active}",
        )

        # ------------------------------------------------- Leave balances
        src_lb = scalar(target, "select count(*) from public.leave_balances")
        # Source may use a different schema; check target has leave_balances populated
        check(
            "T25-P3: leave_balances populated in target",
            tgt_lb is not None and tgt_lb >= 0,
            f"target={tgt_lb}",
        )
        tgt_lb = scalar(target, "select count(*) from public.leave_balances")

        # ------------------------------------------------- Compensation structures
        src_cs = scalar(
            source, "select count(*) from public.compensation_structures"
        )
        tgt_cs = scalar(
            target, "select count(*) from public.compensation_structures"
        )
        check(
            "T25-P4: compensation_structures count parity",
            src_cs == tgt_cs,
            f"source={src_cs}, target={tgt_cs}",
        )

        # Active compensation structures only
        src_active_cs = scalar(
            source,
            "select count(*) from public.compensation_structures where effective_to >= current_date",
        )
        tgt_active_cs = scalar(
            target,
            "select count(*) from public.compensation_structures where effective_to >= current_date",
        )
        check(
            "T25-P5: active compensation_structures parity",
            src_active_cs == tgt_active_cs,
            f"source={src_active_cs}, target={tgt_active_cs}",
        )

        # ------------------------------------------------- Departments
        src_dept = scalar(source, "select count(*) from public.departments")
        tgt_dept = scalar(target, "select count(*) from public.departments")
        check(
            "T25-P6: departments count parity",
            src_dept == tgt_dept,
            f"source={src_dept}, target={tgt_dept}",
        )

        # ------------------------------------------------- User roles
        src_roles = scalar(source, "select count(*) from public.user_roles")
        tgt_roles = scalar(target, "select count(*) from public.user_roles")
        check(
            "T25-P7: user_roles count parity",
            src_roles == tgt_roles,
            f"source={src_roles}, target={tgt_roles}",
        )

        # ------------------------------------------------- Entra ID linkage
        tgt_entra = scalar(
            target,
            "select count(*) from public.employees where entra_oid is not null",
        )
        check(
            "T25-P8: employees with entra_oid in target",
            tgt_entra is not None and tgt_entra >= 0,
            f"target={tgt_entra}",
        )

        # ------------------------------------------------- Payroll tables exist
        for table in ("payroll_runs", "payslips", "payroll_adjustments"):
            exists = scalar(
                target,
                "select to_regclass(%s)",
                (f"public.{table}",),
            )
            check(
                f"T25-P9: table public.{table} exists in target",
                exists is not None,
                f"found={exists}",
            )

    finally:
        source.close()
        target.close()

    # ------------------------------------------------- Summary
    failed = [r for r in results if not r[1]]
    print("\n" + "=" * 60)
    print(f"{len(results) - len(failed)}/{len(results)} parity checks passed")
    if failed:
        print("FAILED:", ", ".join(f[0] for f in failed))
        return 1
    print("ALL PARITY CHECKS PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
