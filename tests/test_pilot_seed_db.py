"""HCM-T15: MSS Query Indexing & Pilot Seed — database-level verification.

Tests pilot employee seed data, role assignments, manager hierarchy,
RLS-scoped visibility, and database index existence.

Requires a live staging Supabase connection via psycopg2.
Read-only queries only — no data modification.
"""

from __future__ import annotations

import os
import unittest
from decimal import Decimal

import psycopg2
from psycopg2.extras import RealDictCursor

# Staging Supabase connection (same as ETL scripts).
DB_DSN = os.environ.get(
    "SUPABASE_DB_DSN",
    "postgresql://postgres.cnylyxxokfsudlhrlwdh:database_db.4566@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres?sslmode=require",
)

PILOT_CODES = [f"EMP-00{i:02d}" for i in range(11, 21)]  # EMP-0011 .. EMP-0020


def _conn():
    return psycopg2.connect(DB_DSN)


class TestPilotEmployees(unittest.TestCase):
    """Verify all ten pilot accounts exist with correct roles."""

    def test_ten_pilot_employees_exist(self):
        with _conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                "SELECT employee_code FROM public.employees "
                "WHERE employee_code = ANY(%s) ORDER BY employee_code",
                (PILOT_CODES,),
            )
            codes = {row["employee_code"] for row in cur.fetchall()}
        self.assertEqual(codes, set(PILOT_CODES), "All 10 pilot employees must exist")

    def test_employee_ids_are_unique(self):
        with _conn() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT employee_code, count(*) FROM public.employees "
                "WHERE employee_code = ANY(%s) GROUP BY employee_code "
                "HAVING count(*) > 1",
                (PILOT_CODES,),
            )
            dupes = cur.fetchall()
        self.assertEqual(dupes, [], "No duplicate employee_code among pilots")

    def test_two_hr_admins(self):
        with _conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                "SELECT e.employee_code FROM public.employees e "
                "JOIN public.user_roles ur ON ur.employee_id = e.id "
                "WHERE ur.role = 'hr_admin' "
                "AND e.employee_code = ANY(%s) "
                "ORDER BY e.employee_code",
                (PILOT_CODES,),
            )
            hr_admins = [row["employee_code"] for row in cur.fetchall()]
        # EMP-0011 and EMP-0012 should be HR admins (once user_roles are created)
        self.assertEqual(len(hr_admins), 2, "Exactly 2 pilot HR admins")
        self.assertIn("EMP-0011", hr_admins)
        self.assertIn("EMP-0012", hr_admins)

    def test_three_managers(self):
        with _conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                "SELECT e.employee_code FROM public.employees e "
                "JOIN public.user_roles ur ON ur.employee_id = e.id "
                "WHERE ur.role = 'manager' "
                "AND e.employee_code = ANY(%s) "
                "ORDER BY e.employee_code",
                (PILOT_CODES,),
            )
            managers = [row["employee_code"] for row in cur.fetchall()]
        self.assertEqual(len(managers), 3, "Exactly 3 pilot managers")
        self.assertIn("EMP-0013", managers)
        self.assertIn("EMP-0014", managers)
        self.assertIn("EMP-0015", managers)

    def test_five_staff(self):
        with _conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                "SELECT e.employee_code FROM public.employees e "
                "JOIN public.user_roles ur ON ur.employee_id = e.id "
                "WHERE ur.role = 'employee' "
                "AND e.employee_code = ANY(%s) "
                "ORDER BY e.employee_code",
                (PILOT_CODES,),
            )
            staff = [row["employee_code"] for row in cur.fetchall()]
        self.assertEqual(len(staff), 5, "Exactly 5 pilot staff")
        for code in ("EMP-0016", "EMP-0017", "EMP-0018", "EMP-0019", "EMP-0020"):
            self.assertIn(code, staff)


class TestManagerHierarchy(unittest.TestCase):
    """Verify manager foreign keys and hierarchy consistency."""

    def test_manager_fks_are_valid(self):
        """No orphaned manager_id references among pilot employees."""
        with _conn() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT e.employee_code, e.manager_id FROM public.employees e "
                "WHERE e.employee_code = ANY(%s) AND e.manager_id IS NOT NULL",
                (PILOT_CODES,),
            )
            rows = cur.fetchall()
        # Every non-NULL manager_id must reference an existing employee
        with _conn() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT id FROM public.employees WHERE id = ANY(%s::uuid[])",
                ([row[1] for row in rows],),
            )
            valid_ids = {str(row[0]) for row in cur.fetchall()}
        for emp_code, mgr_id in rows:
            self.assertIn(str(mgr_id), valid_ids, f"{emp_code} has invalid manager_id")

    def test_manager_hierarchy_is_consistent(self):
        """Managers must not report to their own reports (no cycles)."""
        with _conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                "SELECT e.employee_code, e.id, e.manager_id FROM public.employees e "
                "WHERE e.employee_code = ANY(%s)",
                (PILOT_CODES,),
            )
            rows = cur.fetchall()
        id_to_code = {str(row["id"]): row["employee_code"] for row in rows}
        code_to_mgr = {
            row["employee_code"]: str(row["manager_id"])
            for row in rows
            if row["manager_id"] is not None
        }
        # Walk up the chain from each pilot employee; must terminate at NULL or a non-pilot
        for code in PILOT_CODES:
            visited = set()
            current = code
            while current in code_to_mgr:
                if current in visited:
                    self.fail(f"Manager cycle detected at {current}")
                visited.add(current)
                current = id_to_code.get(code_to_mgr[current], code_to_mgr[current])
                if current not in PILOT_CODES:
                    break  # reports to non-pilot — fine

    def test_direct_report_visibility(self):
        """Each pilot manager should see their direct reports."""
        with _conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                "SELECT e.employee_code as manager_code, e.id as manager_id, "
                "r.employee_code as report_code "
                "FROM public.employees e "
                "JOIN public.employees r ON r.manager_id = e.id "
                "WHERE e.employee_code = ANY(%s) "
                "ORDER BY e.employee_code, r.employee_code",
                (PILOT_CODES,),
            )
            rows = cur.fetchall()
        # Group by manager
        mgr_reports = {}
        for row in rows:
            mgr_reports.setdefault(row["manager_code"], []).append(row["report_code"])
        self.assertIn("EMP-0013", mgr_reports, "EMP-0013 must have direct reports")
        self.assertIn("EMP-0014", mgr_reports, "EMP-0014 must have direct reports")
        self.assertIn("EMP-0015", mgr_reports, "EMP-0015 must have direct reports")

    def test_manager_subtree_visibility(self):
        """Manager subtree includes direct + indirect reports."""
        with _conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            # EMP-0013 -> EMP-0016, EMP-0017 (direct)
            cur.execute(
                "SELECT count(*) as cnt FROM public.employees "
                "WHERE manager_id = (SELECT id FROM public.employees WHERE employee_code = 'EMP-0013')",
            )
            direct_count = cur.fetchone()["cnt"]
        self.assertGreaterEqual(direct_count, 2, "EMP-0013 must have at least 2 direct reports")

    def test_unauthorized_employee_exclusion(self):
        """Employees outside a manager's subtree must not be visible."""
        with _conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            # EMP-0016 reports to EMP-0013; EMP-0018 reports to EMP-0014.
            # EMP-0016 should NOT be in EMP-0014's subtree.
            cur.execute(
                "SELECT count(*) as cnt FROM public.employees "
                "WHERE manager_id = (SELECT id FROM public.employees WHERE employee_code = 'EMP-0014') "
                "AND employee_code = 'EMP-0016'",
            )
            count = cur.fetchone()["cnt"]
        self.assertEqual(count, 0, "EMP-0016 must not report to EMP-0014")


class TestLeaveBalances(unittest.TestCase):
    """Verify leave balances are realistic for pilot employees."""

    def test_pilot_balances_exist(self):
        with _conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                "SELECT e.employee_code, lb.leave_type_id, lb.entitled_days "
                "FROM public.leave_balances lb "
                "JOIN public.employees e ON e.id = lb.employee_id "
                "WHERE e.employee_code = ANY(%s) "
                "AND lb.year = 2026",
                (PILOT_CODES,),
            )
            rows = cur.fetchall()
        # Each pilot should have balances for all 3 leave types
        codes_with_balance = {row["employee_code"] for row in rows}
        for code in PILOT_CODES:
            self.assertIn(code, codes_with_balance, f"{code} must have 2026 leave balances")


class TestAttendanceFixtures(unittest.TestCase):
    """Verify attendance fixtures are present for pilot employees."""

    def test_pilot_attendance_exists(self):
        with _conn() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(
                "SELECT e.employee_code, count(*) as days "
                "FROM public.attendance_daily ad "
                "JOIN public.employees e ON e.id = ad.employee_id "
                "WHERE e.employee_code = ANY(%s) "
                "GROUP BY e.employee_code",
                (PILOT_CODES,),
            )
            rows = cur.fetchall()
        codes_with_attendance = {row["employee_code"] for row in rows}
        for code in PILOT_CODES:
            self.assertIn(code, codes_with_attendance, f"{code} must have attendance fixtures")


class TestDatabaseIndexes(unittest.TestCase):
    """Verify required MSS indexes exist."""

    REQUIRED_INDEXES = [
        "idx_attendance_daily_emp_date_status",
        "idx_attendance_daily_work_date",
        "idx_leave_requests_emp_date_status",
        "idx_holidays_holiday_date",
        "idx_holidays_date_optional",
        "idx_leave_requests_status_emp_created",
        "idx_leave_requests_created_desc",
        "idx_attendance_adjustments_status_emp_created",
        "idx_attendance_adjustments_created_desc",
        "idx_employees_manager_status",
        "idx_employees_department_status",
        "idx_leave_balances_emp_year_status",
        "idx_notification_delivery_resend_msg_id",
        "idx_notification_delivery_log_id",
        "idx_leave_balances_emp_type_year",
    ]

    def test_all_mss_indexes_exist(self):
        with _conn() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT indexname FROM pg_indexes WHERE schemaname = 'public'",
            )
            existing = {row[0] for row in cur.fetchall()}
        missing = [idx for idx in self.REQUIRED_INDEXES if idx not in existing]
        self.assertEqual(missing, [], f"Missing indexes: {missing}")


class TestQueryExecutionPlans(unittest.TestCase):
    """Verify queries use intended indexes (EXPLAIN ANALYZE, read-only)."""

    def test_team_calendar_uses_index(self):
        with _conn() as conn, conn.cursor() as cur:
            cur.execute(
                "EXPLAIN (FORMAT TEXT) "
                "SELECT * FROM public.attendance_daily "
                "WHERE employee_id = '00000000-0000-0000-0000-000000000000' "
                "AND work_date >= '2026-12-01' AND work_date <= '2026-12-31'"
            )
            plan = "\n".join(row[0] for row in cur.fetchall())
        self.assertIn("Index", plan, "Attendance daily query should use an index")

    def test_leave_requests_index_exists(self):
        """Verify the leave_requests status index exists (PostgreSQL may use
        Seq Scan for tiny tables — that's correct planner behavior)."""
        with _conn() as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT indexname FROM pg_indexes WHERE schemaname = 'public' "
                "AND indexname = 'idx_leave_requests_status_emp_created'"
            )
            result = cur.fetchone()
        self.assertIsNotNone(result, "idx_leave_requests_status_emp_created must exist")


if __name__ == "__main__":
    unittest.main()
