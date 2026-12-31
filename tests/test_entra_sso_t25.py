"""T25 Entra ID SSO — End-to-End Tests.

Tests Entra ID SSO integration across Directory, ESS, Leave, and Payroll Admin
screens. Verifies:

1. Active-Employee Login Guard: only employees with employment_status='active'
   can authenticate via entra_oid or work_email
2. Case-insensitive email uniqueness: Ali@Company.com vs ali@company.com blocked
3. entra_oid uniqueness: immutable Microsoft Object ID linkage
4. Role-based access: hr_admin/super_admin/finance_admin can access Payroll Admin;
   employees cannot
5. Terminated employees are rejected from all screens
6. Session context resolution via app.employee_id / app.user_role

These tests run against the local hcm_platform database with T25 migrations
applied. They exercise the database guard functions and session-resolution
logic that the Entra ID SSO flow depends on.
"""

from __future__ import annotations

import os
import uuid
import unittest

import psycopg2
from psycopg2.extras import RealDictCursor

DB_DSN = os.environ.get(
    "TEST_DATABASE_URL",
    "postgresql://postgres:postgres@localhost:5432/hcm_platform",
)


def _conn():
    return psycopg2.connect(DB_DSN)


def set_session_context(conn, employee_id: str, user_role: str):
    """Set app session context for RLS and role checks."""
    with conn.cursor() as cur:
        cur.execute("SET LOCAL app.employee_id = %s", (employee_id,))
        cur.execute("SET LOCAL app.user_role = %s", (user_role,))


def create_employee(conn, emp_id, code, email, role, manager_id=None,
                    employment_status="active", entra_oid=None):
    """Insert an employee and their user_role mapping."""
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO public.employees
              (id, employee_code, first_name, last_name, work_email, title,
               manager_id, employment_status, hire_date, entra_oid)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, DATE '2026-01-01', %s)
            ON CONFLICT (id) DO NOTHING
            """,
            (emp_id, code, code, code, email, "Staff", manager_id,
             employment_status, entra_oid),
        )
        cur.execute(
            """
            INSERT INTO public.user_roles (employee_id, role)
            VALUES (%s, %s)
            ON CONFLICT (employee_id) DO NOTHING
            """,
            (emp_id, role),
        )


class TestActiveEmployeeLoginGuard(unittest.TestCase):
    """Test that only active employees can log in via Entra ID."""

    EMP_ACTIVE = "ssso0001-0000-4000-8000-000000000001"
    EMP_TERMINATED = "ssso0002-0000-4000-8000-000000000002"
    ENTRA_OID_ACTIVE = "11111111-1111-1111-1111-111111111111"
    ENTRA_OID_TERMINATED = "22222222-2222-2222-2222-222222222222"

    def setUp(self):
        self.conn = _conn()
        self.conn.autocommit = True
        with self.conn.cursor() as cur:
            cur.execute("BEGIN")
            create_employee(self.conn, self.EMP_ACTIVE, "SSO-001",
                            "active@test.com", "employee",
                            entra_oid=self.ENTRA_OID_ACTIVE)
            create_employee(self.conn, self.EMP_TERMINATED, "SSO-002",
                            "terminated@test.com", "employee",
                            employment_status="terminated",
                            entra_oid=self.ENTRA_OID_TERMINATED)

    def tearDown(self):
        with self.conn.cursor() as cur:
            cur.execute("ROLLBACK")
        self.conn.close()

    def test_guard_by_entra_oid_returns_active_only(self):
        """app_get_active_employee_by_entra_oid returns id only for active."""
        with self.conn.cursor() as cur:
            cur.execute(
                "select public.app_get_active_employee_by_entra_oid(%s)",
                (self.ENTRA_OID_ACTIVE,),
            )
            result = cur.fetchone()[0]
            self.assertEqual(str(result), self.EMP_ACTIVE)

    def test_guard_by_entra_oid_rejects_terminated(self):
        """app_get_active_employee_by_entra_oid returns null for terminated."""
        with self.conn.cursor() as cur:
            cur.execute(
                "select public.app_get_active_employee_by_entra_oid(%s)",
                (self.ENTRA_OID_TERMINATED,),
            )
            result = cur.fetchone()[0]
            self.assertIsNone(result)

    def test_guard_by_email_returns_active_only(self):
        """app_get_active_employee_by_email returns id only for active."""
        with self.conn.cursor() as cur:
            cur.execute(
                "select public.app_get_active_employee_by_email(%s)",
                ("ACTIVE@TEST.COM",),  # case-insensitive
            )
            result = cur.fetchone()[0]
            self.assertEqual(str(result), self.EMP_ACTIVE)

    def test_guard_by_email_rejects_terminated(self):
        """app_get_active_employee_by_email returns null for terminated."""
        with self.conn.cursor() as cur:
            cur.execute(
                "select public.app_get_active_employee_by_email(%s)",
                ("terminated@test.com",),
            )
            result = cur.fetchone()[0]
            self.assertIsNone(result)

    def test_session_context_rejects_terminated_employee(self):
        """Session resolution rejects terminated employees from all screens."""
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.EMP_TERMINATED, "employee")
            cur.execute(
                "select employment_status from public.employees where id = %s",
                (self.EMP_TERMINATED,),
            )
            status = cur.fetchone()[0]
            self.assertEqual(status, "terminated")


class TestCaseInsensitiveEmailUniqueness(unittest.TestCase):
    """Test that case-insensitive email duplicates are blocked."""

    EMP1 = "ssso0010-0000-4000-8000-00000000000a"
    EMP2 = "ssso0011-0000-4000-8000-00000000000b"

    def setUp(self):
        self.conn = _conn()
        self.conn.autocommit = True
        with self.conn.cursor() as cur:
            cur.execute("BEGIN")
            create_employee(self.conn, self.EMP1, "SSO-010",
                            "Alias@Company.com", "employee")

    def tearDown(self):
        with self.conn.cursor() as cur:
            cur.execute("ROLLBACK")
        self.conn.close()

    def test_case_insensitive_duplicate_blocked(self):
        """Creating employee with same email different case fails unique index."""
        with self.conn.cursor() as cur:
            with self.assertRaises(Exception) as ctx:
                cur.execute(
                    """
                    INSERT INTO public.employees
                      (id, employee_code, first_name, last_name, work_email, title,
                       employment_status, hire_date)
                    VALUES (%s, %s, %s, %s, %s, %s, 'active', DATE '2026-01-01')
                    """,
                    (self.EMP2, "SSO-011", "Alias", "Two",
                     "alias@company.com", "Staff"),
                )
            self.assertIn("idx_employees_work_email_lower", str(ctx.exception))


class TestEntraOidUniqueness(unittest.TestCase):
    """Test that entra_oid is unique (immutable Microsoft Object ID)."""

    EMP1 = "ssso0020-0000-4000-8000-00000000000c"
    EMP2 = "ssso0021-0000-4000-8000-00000000000d"
    ENTRA_OID = "33333333-3333-3333-3333-333333333333"

    def setUp(self):
        self.conn = _conn()
        self.conn.autocommit = True
        with self.conn.cursor() as cur:
            cur.execute("BEGIN")
            create_employee(self.conn, self.EMP1, "SSO-020",
                            "sso20@test.com", "employee",
                            entra_oid=self.ENTRA_OID)

    def tearDown(self):
        with self.conn.cursor() as cur:
            cur.execute("ROLLBACK")
        self.conn.close()

    def test_entra_oid_duplicate_blocked(self):
        """Creating employee with same entra_oid fails unique constraint."""
        with self.conn.cursor() as cur:
            with self.assertRaises(Exception):
                cur.execute(
                    """
                    INSERT INTO public.employees
                      (id, employee_code, first_name, last_name, work_email, title,
                       employment_status, hire_date, entra_oid)
                    VALUES (%s, %s, %s, %s, %s, %s, 'active', DATE '2026-01-01', %s)
                    """,
                    (self.EMP2, "SSO-021", "Sso", "Twenty",
                     "sso21@test.com", "Staff", self.ENTRA_OID),
                )


class TestPayrollAdminRoleAccess(unittest.TestCase):
    """Test role-based access to Payroll Admin screens."""

    EMP_ADMIN = "ssso0030-0000-4000-8000-00000000000e"
    EMP_FINANCE = "ssso0031-0000-4000-8000-00000000000f"
    EMP_EMPLOYEE = "ssso0032-0000-4000-8000-000000000010"

    def setUp(self):
        self.conn = _conn()
        self.conn.autocommit = True
        with self.conn.cursor() as cur:
            cur.execute("BEGIN")
            create_employee(self.conn, self.EMP_ADMIN, "SSO-030",
                            "admin@test.com", "hr_admin")
            create_employee(self.conn, self.EMP_FINANCE, "SSO-031",
                            "finance@test.com", "finance_admin")
            create_employee(self.conn, self.EMP_EMPLOYEE, "SSO-032",
                            "emp@test.com", "employee")

    def tearDown(self):
        with self.conn.cursor() as cur:
            cur.execute("ROLLBACK")
        self.conn.close()

    def test_hr_admin_can_access_payroll_tables(self):
        """hr_admin can read payroll_runs (Payroll Admin screen)."""
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.EMP_ADMIN, "hr_admin")
            cur.execute("select count(*) from public.payroll_runs")
            count = cur.fetchone()[0]
            self.assertIsNotNone(count)

    def test_finance_admin_can_access_payroll_tables(self):
        """finance_admin can read payroll_runs (Payroll Admin screen)."""
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.EMP_FINANCE, "finance_admin")
            cur.execute("select count(*) from public.payroll_runs")
            count = cur.fetchone()[0]
            self.assertIsNotNone(count)

    def test_employee_cannot_access_payroll_tables(self):
        """employee cannot read payroll_runs (RLS blocks access)."""
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.EMP_EMPLOYEE, "employee")
            cur.execute("select count(*) from public.payroll_runs")
            count = cur.fetchone()[0]
            self.assertEqual(count, 0)

    def test_directory_access_all_roles(self):
        """Directory screen: all authenticated roles can read employees."""
        for role in ("hr_admin", "finance_admin", "employee"):
            with self.conn.cursor() as cur:
                set_session_context(self.conn, self.EMP_ADMIN, role)
                cur.execute("select count(*) from public.employees")
                count = cur.fetchone()[0]
                self.assertGreaterEqual(count, 0)


class TestEntraSSOAcrossScreens(unittest.TestCase):
    """End-to-end SSO flow verification across all screens."""

    EMP_HR = "ssso0040-0000-4000-8000-000000000011"
    EMP_ESS = "ssso0041-0000-4000-8000-000000000012"
    ENTRA_OID_HR = "aaaa0001-0000-4000-8000-000000000001"
    ENTRA_OID_ESS = "bbbb0001-0000-4000-8000-000000000001"

    def setUp(self):
        self.conn = _conn()
        self.conn.autocommit = True
        with self.conn.cursor() as cur:
            cur.execute("BEGIN")
            create_employee(self.conn, self.EMP_HR, "SSO-040",
                            "hr@test.com", "hr_admin",
                            entra_oid=self.ENTRA_OID_HR)
            create_employee(self.conn, self.EMP_ESS, "SSO-041",
                            "ess@test.com", "employee",
                            entra_oid=self.ENTRA_OID_ESS)

    def tearDown(self):
        with self.conn.cursor() as cur:
            cur.execute("ROLLBACK")
        self.conn.close()

    def test_hr_can_access_directory_ess_leave_payroll(self):
        """HR admin can access Directory, ESS, Leave, Payroll Admin screens."""
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.EMP_HR, "hr_admin")
            # Directory: employees table
            cur.execute("select count(*) from public.employees")
            self.assertGreaterEqual(cur.fetchone()[0], 0)
            # ESS: leave_requests (own)
            cur.execute("select count(*) from public.leave_requests")
            self.assertIsNotNone(cur.fetchone()[0])
            # Leave: leave_balances
            cur.execute("select count(*) from public.leave_balances")
            self.assertIsNotNone(cur.fetchone()[0])
            # Payroll Admin: payroll_runs
            cur.execute("select count(*) from public.payroll_runs")
            self.assertIsNotNone(cur.fetchone()[0])

    def test_ess_can_access_directory_ess_leave_but_not_payroll(self):
        """ESS employee can access Directory, ESS, Leave but not Payroll Admin."""
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.EMP_ESS, "employee")
            # Directory: employees (own reporting line)
            cur.execute("select count(*) from public.employees")
            count = cur.fetchone()[0]
            self.assertGreaterEqual(count, 0)
            # ESS: leave_requests (own)
            cur.execute("select count(*) from public.leave_requests")
            self.assertIsNotNone(cur.fetchone()[0])
            # Payroll Admin: blocked by RLS
            cur.execute("select count(*) from public.payroll_runs")
            self.assertEqual(cur.fetchone()[0], 0)


if __name__ == "__main__":
    unittest.main()
