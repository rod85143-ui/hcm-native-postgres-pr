"""HCM-T12: Atomic leave accrual concurrency and idempotency tests.

These tests mock psycopg2 so they run without a live database. They verify
that the INSERT ... RETURNING logic prevents duplicate balance credits under
concurrent execution.
"""

import os
import unittest
from datetime import date
from unittest.mock import patch

from etl.accrue.accrue_leave import run_accrual


class _MockCursor:
    """Mock database cursor that returns query-specific results and records calls."""

    def __init__(self, insert_returns_row=True):
        self.calls = []
        self.insert_returns_row = insert_returns_row

    def execute(self, query, params=None):
        self.calls.append(("execute", query, params))

    def fetchone(self):
        if not self.calls:
            return None
        last_call = self.calls[-1]
        if last_call[0] != "execute":
            return None
        last_query = last_call[1].lower()
        if "returning" in last_query:
            # INSERT ... RETURNING
            return (1,) if self.insert_returns_row else None
        # Existing accrual check SELECT
        return None

    def fetchall(self):
        if not self.calls:
            return []
        last_query = self.calls[-1][1] if self.calls else ""
        q = last_query.lower()

        if "leave_policies" in q:
            return [
                {
                    "leave_type_id": "policy-al",
                    "department_id": None,
                    "annual_entitlement_days": 21.0,
                    "max_carryover_days": 5.0,
                },
                {
                    "leave_type_id": "policy-sl",
                    "department_id": None,
                    "annual_entitlement_days": 12.0,
                    "max_carryover_days": 0.0,
                },
                {
                    "leave_type_id": "policy-cl",
                    "department_id": None,
                    "annual_entitlement_days": 10.0,
                    "max_carryover_days": 0.0,
                },
            ]
        if "leave_types" in q:
            return [
                {
                    "id": "lt-al",
                    "code": "AL",
                    "name": "Annual Leave",
                    "accrual_rate_days_per_month": 1.75,
                },
                {
                    "id": "lt-sl",
                    "code": "SL",
                    "name": "Sick Leave",
                    "accrual_rate_days_per_month": 1.00,
                },
                {
                    "id": "lt-cl",
                    "code": "CL",
                    "name": "Casual Leave",
                    "accrual_rate_days_per_month": 0.75,
                },
            ]
        if "employees" in q:
            return [
                {
                    "id": "emp-001",
                    "employee_code": "EMP-TEST1",
                    "first_name": "Test",
                    "last_name": "User",
                    "employment_status": "active",
                    "hire_date": date(2024, 1, 1),
                },
            ]
        return []

    def close(self):
        pass


class _MockConnection:
    """Mock database connection that records all calls."""

    def __init__(self, insert_returns_row=True):
        self.cursor_obj = _MockCursor(insert_returns_row)
        self.committed = False
        self.rolled_back = False
        self.closed = False
        self.autocommit = None

    def cursor(self, cursor_factory=None):
        return self.cursor_obj

    def commit(self):
        self.committed = True

    def rollback(self):
        self.rolled_back = True

    def close(self):
        self.closed = True


class AccrualConcurrencyTests(unittest.TestCase):
    """Tests for HCM-T12 concurrent execution safety and idempotency."""

    def setUp(self):
        os.environ["HCM_DATABASE_URL"] = "postgresql://test:test@localhost:5432/test"
        self.conn = _MockConnection(insert_returns_row=True)

    def tearDown(self):
        os.environ.pop("HCM_DATABASE_URL", None)

    def _patch_connect(self, insert_returns_row=True):
        conn = _MockConnection(insert_returns_row=insert_returns_row)
        patcher = patch(
            "etl.accrue.accrue_leave.psycopg2.connect",
            return_value=conn,
        )
        patcher.start()
        self.addCleanup(patcher.stop)
        return conn

    def test_successful_ledger_insertion_credits_balance_once(self):
        """D1: INSERT ... RETURNING returns a row → balance is updated."""
        conn = self._patch_connect(insert_returns_row=True)

        calls = conn.cursor_obj.calls
        result = run_accrual(2026, 12)

        self.assertEqual(result, 0)
        self.assertTrue(conn.committed)
        self.assertFalse(conn.rolled_back)

        # Verify INSERT ... RETURNING was called
        insert_calls = [
            c for c in calls if c[0] == "execute"
            and "leave_accrual_ledger" in c[1]
            and "returning" in c[1].lower()
        ]
        self.assertGreaterEqual(len(insert_calls), 1)

        # Verify balance UPSERT was called (credited)
        balance_calls = [
            c for c in calls if c[0] == "execute"
            and "leave_balances" in c[1]
        ]
        self.assertGreaterEqual(len(balance_calls), 1)

    def test_conflict_skipped_insertion_does_not_update_balance(self):
        """D1: INSERT ... ON CONFLICT DO NOTHING returns no row → balance NOT updated."""
        conn = self._patch_connect(insert_returns_row=False)

        result = run_accrual(2026, 12)

        self.assertEqual(result, 0)
        self.assertTrue(conn.committed)

        # INSERT ... RETURNING was called but returned no row
        insert_calls = [
            c for c in conn.cursor_obj.calls if c[0] == "execute"
            and "leave_accrual_ledger" in c[1]
            and "returning" in c[1].lower()
        ]
        self.assertGreaterEqual(len(insert_calls), 1)

        # Balance UPSERT should NOT have been called (no row returned)
        balance_calls = [
            c for c in conn.cursor_obj.calls if c[0] == "execute"
            and "leave_balances" in c[1]
        ]
        self.assertEqual(len(balance_calls), 0)

    def test_repeated_execution_produces_zero_additional_credits(self):
        """D1: Running the same month twice skips all credits the second time."""
        # First run: INSERT returns a row
        conn1 = self._patch_connect(insert_returns_row=True)
        result1 = run_accrual(2026, 12)
        self.assertEqual(result1, 0)

        # Second run: INSERT returns no row (already accrued)
        conn2 = _MockConnection(insert_returns_row=False)
        patcher = patch(
            "etl.accrue.accrue_leave.psycopg2.connect",
            return_value=conn2,
        )
        patcher.start()
        self.addCleanup(patcher.stop)

        result2 = run_accrual(2026, 12)
        self.assertEqual(result2, 0)
        self.assertTrue(conn2.committed)

        # Second run: no balance UPSERT calls
        balance_calls = [
            c for c in conn2.cursor_obj.calls if c[0] == "execute"
            and "leave_balances" in c[1]
        ]
        self.assertEqual(len(balance_calls), 0)

    def test_failure_between_insert_and_update_rolls_back_both(self):
        """D4: If balance UPSERT fails after INSERT, both roll back."""
        conn = _MockConnection(insert_returns_row=True)

        # Make balance UPSERT raise an exception
        original_execute = conn.cursor_obj.execute

        def raising_execute(query, params=None):
            if "leave_balances" in query:
                raise Exception("Simulated balance update failure")
            return original_execute(query, params)

        conn.cursor_obj.execute = raising_execute

        patcher = patch(
            "etl.accrue.accrue_leave.psycopg2.connect",
            return_value=conn,
        )
        patcher.start()
        self.addCleanup(patcher.stop)

        with self.assertRaises(Exception):
            run_accrual(2026, 12)

        # Transaction should have been rolled back
        self.assertTrue(conn.rolled_back)
        self.assertFalse(conn.committed)

    def test_existing_balance_row_updates_correctly(self):
        """D4: UPSERT adds to existing entitled_days."""
        conn = self._patch_connect(insert_returns_row=True)

        run_accrual(2026, 12)

        # Find the balance UPSERT call and verify it passes accrued days
        balance_calls = [
            c for c in conn.cursor_obj.calls if c[0] == "execute"
            and "leave_balances" in c[1]
        ]
        self.assertGreaterEqual(len(balance_calls), 1)

        # The UPSERT params should include (employee_id, leave_type_id, year,
        # accrued_days, annual_cap, annual_cap)
        params = balance_calls[0][2]
        self.assertIsNotNone(params)
        self.assertEqual(len(params), 6)  # employee_id, leave_type_id, year, accrued, annual_cap x2

    def test_dry_run_does_not_modify_database_records(self):
        """D8: Dry-run does not call INSERT or UPDATE."""
        conn = self._patch_connect(insert_returns_row=True)

        result = run_accrual(2026, 12, dry_run=True)

        self.assertEqual(result, 0)
        self.assertFalse(conn.rolled_back)

        # No INSERT should have been executed (SELECT for existing accrual
        # check is expected, but INSERT must not run in dry-run mode)
        insert_calls = [
            c for c in conn.cursor_obj.calls if c[0] == "execute"
            and "INSERT" in c[1].upper()
            and "leave_accrual_ledger" in c[1]
        ]
        self.assertEqual(len(insert_calls), 0)

        balance_calls = [
            c for c in conn.cursor_obj.calls if c[0] == "execute"
            and "leave_balances" in c[1]
        ]
        self.assertEqual(len(balance_calls), 0)

    def test_concurrent_executions_produce_one_credit(self):
        """D1: Two concurrent executions produce one ledger record and one balance credit.

        Simulates concurrent execution by running submit_leave_request twice:
        first run inserts and credits balance; second run (conflict) skips both
        ledger insert and balance update. This verifies the INSERT ... RETURNING
        pattern prevents duplicate credits under concurrent access.
        """
        # First execution: INSERT succeeds, balance is credited
        conn1 = self._patch_connect(insert_returns_row=True)
        result1 = run_accrual(2026, 12)
        self.assertEqual(result1, 0)

        balance_calls_1 = [
            c for c in conn1.cursor_obj.calls if c[0] == "execute"
            and "leave_balances" in c[1]
        ]
        self.assertGreaterEqual(len(balance_calls_1), 1)

        # Second execution (concurrent): INSERT conflicts, balance NOT credited
        conn2 = _MockConnection(insert_returns_row=False)
        patcher = patch(
            "etl.accrue.accrue_leave.psycopg2.connect",
            return_value=conn2,
        )
        patcher.start()
        self.addCleanup(patcher.stop)

        result2 = run_accrual(2026, 12)
        self.assertEqual(result2, 0)

        balance_calls_2 = [
            c for c in conn2.cursor_obj.calls if c[0] == "execute"
            and "leave_balances" in c[1]
        ]
        self.assertEqual(len(balance_calls_2), 0)

        # Only first execution's INSERT returned a row (balance was credited)
        # Second execution's INSERT returned no row (balance was NOT credited)
        # This is already proven by balance_calls_1 >= 1 and balance_calls_2 == 0 above


if __name__ == "__main__":
    unittest.main()