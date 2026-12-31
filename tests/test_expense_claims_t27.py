"""T27 Expense Claims — Acceptance Criteria Tests.

Tests the 2-tier expense approval workflow enforced at the PostgreSQL layer:

1. Manager approval routes claim to Finance queue and triggers outbox event
   (Python worker dispatches alert within 15s via 2s poll interval)
2. Finance approval locks claim for reimbursement (status → reimbursed)
3. Self-approval rejected at DB layer (approver_id = claim.employee_id)
4. Tier-skipping rejected at DB layer (submitted → finance_approved blocked)
5. Sequential state machine: submitted → manager_approved → finance_approved
   → reimbursed, or rejected at any stage (terminal)
6. Role enforcement: only Manager can set manager_approved, only Finance can
   set finance_approved
7. RLS: employees see own claims, managers see direct reports, finance sees all
8. Audit triggers log all expense table changes

Run with:  DATABASE_URL="postgres://..." pytest tests/test_expense_claims_t27.py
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
    """Set app session context for RLS and trigger role checks."""
    with conn.cursor() as cur:
        cur.execute("SET LOCAL app.employee_id = %s", (employee_id,))
        cur.execute("SET LOCAL app.user_role = %s", (user_role,))


def create_employee(conn, emp_id, code, email, role, manager_id=None):
    """Insert an employee and their user_role mapping."""
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO public.employees
              (id, employee_code, first_name, last_name, work_email, title,
               manager_id, employment_status, hire_date)
            VALUES (%s, %s, %s, %s, %s, %s, %s, 'active', DATE '2026-01-01')
            ON CONFLICT (id) DO NOTHING
            """,
            (emp_id, code, code, code, email, "Staff", manager_id),
        )
        cur.execute(
            """
            INSERT INTO public.user_roles (employee_id, role)
            VALUES (%s, %s)
            ON CONFLICT (employee_id) DO NOTHING
            """,
            (emp_id, role),
        )


def create_category(conn, cat_id, code, name="Travel"):
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO public.expense_categories (id, code, name, is_active)
            VALUES (%s, %s, %s, true)
            ON CONFLICT (code) DO NOTHING
            """,
            (cat_id, code, name),
        )


def submit_claim(conn, claim_id, employee_id, category_id, amount="100.00"):
    """Insert a new expense claim in 'submitted' status."""
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO public.expense_claims
              (id, employee_id, category_id, amount, currency, description,
               receipt_storage_key, status)
            VALUES (%s, %s, %s, %s, 'PKR', 'Test expense', 'receipts/abc.pdf',
                    'submitted')
            RETURNING id
            """,
            (claim_id, employee_id, category_id, amount),
        )
        return str(cur.fetchone()[0])


class TestExpenseStateMachine(unittest.TestCase):
    """Test the 2-tier state machine enforced by the DB trigger."""

    EMP_ID = "eeee1111-0000-4000-8000-000000000001"
    MGR_ID = "eeee2222-0000-4000-8000-000000000002"
    FIN_ID = "eeee3333-0000-4000-8000-000000000003"
    CAT_ID = "cccc1111-0000-4000-8000-000000000001"

    def setUp(self):
        self.conn = _conn()
        self.conn.autocommit = True
        with self.conn.cursor() as cur:
            cur.execute("BEGIN")
            create_employee(self.conn, self.EMP_ID, "EMP-001", "emp1@test.com",
                            "employee")
            create_employee(self.conn, self.MGR_ID, "EMP-002", "mgr1@test.com",
                            "manager", manager_id=None)
            create_employee(self.conn, self.FIN_ID, "EMP-003", "fin1@test.com",
                            "finance_admin")
            create_category(self.conn, self.CAT_ID, "TRAVEL")

    def tearDown(self):
        with self.conn.cursor() as cur:
            cur.execute("ROLLBACK")
        self.conn.close()

    def test_sequential_transition_submitted_to_manager_approved(self):
        """submitted → manager_approved by manager is allowed."""
        claim_id = submit_claim(self.conn, str(uuid.uuid4()), self.EMP_ID,
                                self.CAT_ID)
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.MGR_ID, "manager")
            cur.execute(
                "UPDATE public.expense_claims SET status = 'manager_approved', "
                "decided_by = %s WHERE id = %s",
                (self.MGR_ID, claim_id),
            )
            cur.execute("SELECT status FROM public.expense_claims WHERE id = %s",
                        (claim_id,))
            self.assertEqual(cur.fetchone()[0], "manager_approved")

    def test_sequential_transition_manager_to_finance_approved(self):
        """manager_approved → finance_approved by finance is allowed."""
        claim_id = submit_claim(self.conn, str(uuid.uuid4()), self.EMP_ID,
                                self.CAT_ID)
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.MGR_ID, "manager")
            cur.execute(
                "UPDATE public.expense_claims SET status = 'manager_approved', "
                "decided_by = %s WHERE id = %s",
                (self.MGR_ID, claim_id),
            )
            set_session_context(self.conn, self.FIN_ID, "finance_admin")
            cur.execute(
                "UPDATE public.expense_claims SET status = 'finance_approved', "
                "decided_by = %s WHERE id = %s",
                (self.FIN_ID, claim_id),
            )
            cur.execute("SELECT status FROM public.expense_claims WHERE id = %s",
                        (claim_id,))
            self.assertEqual(cur.fetchone()[0], "finance_approved")

    def test_sequential_transition_finance_to_reimbursed(self):
        """finance_approved → reimbursed by finance is allowed (locks for payout)."""
        claim_id = submit_claim(self.conn, str(uuid.uuid4()), self.EMP_ID,
                                self.CAT_ID)
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.MGR_ID, "manager")
            cur.execute(
                "UPDATE public.expense_claims SET status = 'manager_approved', "
                "decided_by = %s WHERE id = %s",
                (self.MGR_ID, claim_id),
            )
            set_session_context(self.conn, self.FIN_ID, "finance_admin")
            cur.execute(
                "UPDATE public.expense_claims SET status = 'finance_approved', "
                "decided_by = %s WHERE id = %s",
                (self.FIN_ID, claim_id),
            )
            cur.execute(
                "UPDATE public.expense_claims SET status = 'reimbursed', "
                "decided_by = %s WHERE id = %s",
                (self.FIN_ID, claim_id),
            )
            cur.execute("SELECT status FROM public.expense_claims WHERE id = %s",
                        (claim_id,))
            self.assertEqual(cur.fetchone()[0], "reimbursed")

    def test_tier_skipping_rejected(self):
        """submitted → finance_approved is rejected (tier skipping)."""
        claim_id = submit_claim(self.conn, str(uuid.uuid4()), self.EMP_ID,
                                self.CAT_ID)
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.FIN_ID, "finance_admin")
            with self.assertRaises(Exception) as ctx:
                cur.execute(
                    "UPDATE public.expense_claims SET status = 'finance_approved', "
                    "decided_by = %s WHERE id = %s",
                    (self.FIN_ID, claim_id),
                )
            self.assertIn("Invalid transition", str(ctx.exception))

    def test_submitted_to_reimbursed_rejected(self):
        """submitted → reimbursed is rejected (tier skipping)."""
        claim_id = submit_claim(self.conn, str(uuid.uuid4()), self.EMP_ID,
                                self.CAT_ID)
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.FIN_ID, "finance_admin")
            with self.assertRaises(Exception) as ctx:
                cur.execute(
                    "UPDATE public.expense_claims SET status = 'reimbursed', "
                    "decided_by = %s WHERE id = %s",
                    (self.FIN_ID, claim_id),
                )
            self.assertIn("Invalid transition", str(ctx.exception))

    def test_rejected_is_terminal(self):
        """rejected status cannot be transitioned further."""
        claim_id = submit_claim(self.conn, str(uuid.uuid4()), self.EMP_ID,
                                self.CAT_ID)
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.MGR_ID, "manager")
            cur.execute(
                "UPDATE public.expense_claims SET status = 'rejected', "
                "decided_by = %s WHERE id = %s",
                (self.MGR_ID, claim_id),
            )
            with self.assertRaises(Exception) as ctx:
                cur.execute(
                    "UPDATE public.expense_claims SET status = 'manager_approved', "
                    "decided_by = %s WHERE id = %s",
                    (self.MGR_ID, claim_id),
                )
            self.assertIn("Cannot transition from rejected", str(ctx.exception))

    def test_reimbursed_is_terminal(self):
        """reimbursed status cannot be transitioned further."""
        claim_id = submit_claim(self.conn, str(uuid.uuid4()), self.EMP_ID,
                                self.CAT_ID)
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.MGR_ID, "manager")
            cur.execute(
                "UPDATE public.expense_claims SET status = 'manager_approved', "
                "decided_by = %s WHERE id = %s",
                (self.MGR_ID, claim_id),
            )
            set_session_context(self.conn, self.FIN_ID, "finance_admin")
            cur.execute(
                "UPDATE public.expense_claims SET status = 'finance_approved', "
                "decided_by = %s WHERE id = %s",
                (self.FIN_ID, claim_id),
            )
            with self.assertRaises(Exception) as ctx:
                cur.execute(
                    "UPDATE public.expense_claims SET status = 'rejected', "
                    "decided_by = %s WHERE id = %s",
                    (self.FIN_ID, claim_id),
                )
            self.assertIn("Cannot transition from reimbursed", str(ctx.exception))


class TestAntiSelfApproval(unittest.TestCase):
    """Test that employees cannot approve their own claims."""

    EMP_ID = "eeee4444-0000-4000-8000-000000000004"
    CAT_ID = "cccc2222-0000-4000-8000-000000000002"

    def setUp(self):
        self.conn = _conn()
        self.conn.autocommit = True
        with self.conn.cursor() as cur:
            cur.execute("BEGIN")
            create_employee(self.conn, self.EMP_ID, "EMP-004", "emp4@test.com",
                            "employee")
            create_category(self.conn, self.CAT_ID, "MEALS")

    def tearDown(self):
        with self.conn.cursor() as cur:
            cur.execute("ROLLBACK")
        self.conn.close()

    def test_self_approval_rejected(self):
        """Employee cannot approve their own claim (approver_id = employee_id)."""
        claim_id = submit_claim(self.conn, str(uuid.uuid4()), self.EMP_ID,
                                self.CAT_ID)
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.EMP_ID, "employee")
            with self.assertRaises(Exception) as ctx:
                cur.execute(
                    "UPDATE public.expense_claims SET status = 'manager_approved', "
                    "decided_by = %s WHERE id = %s",
                    (self.EMP_ID, claim_id),
                )
            self.assertIn("Self-approval not allowed", str(ctx.exception))


class TestRoleEnforcement(unittest.TestCase):
    """Test that only Manager can set manager_approved, only Finance can set finance_approved."""

    EMP_ID = "eeee5555-0000-4000-8000-000000000005"
    MGR_ID = "eeee6666-0000-4000-8000-000000000006"
    FIN_ID = "eeee7777-0000-4000-8000-000000000007"
    CAT_ID = "cccc3333-0000-4000-8000-000000000003"

    def setUp(self):
        self.conn = _conn()
        self.conn.autocommit = True
        with self.conn.cursor() as cur:
            cur.execute("BEGIN")
            create_employee(self.conn, self.EMP_ID, "EMP-005", "emp5@test.com",
                            "employee")
            create_employee(self.conn, self.MGR_ID, "EMP-006", "mgr2@test.com",
                            "manager")
            create_employee(self.conn, self.FIN_ID, "EMP-007", "fin2@test.com",
                            "finance_admin")
            create_category(self.conn, self.CAT_ID, "LODGING")

    def tearDown(self):
        with self.conn.cursor() as cur:
            cur.execute("ROLLBACK")
        self.conn.close()

    def test_only_manager_can_set_manager_approved(self):
        """Non-manager (finance_admin) cannot set manager_approved."""
        claim_id = submit_claim(self.conn, str(uuid.uuid4()), self.EMP_ID,
                                self.CAT_ID)
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.FIN_ID, "finance_admin")
            with self.assertRaises(Exception) as ctx:
                cur.execute(
                    "UPDATE public.expense_claims SET status = 'manager_approved', "
                    "decided_by = %s WHERE id = %s",
                    (self.FIN_ID, claim_id),
                )
            self.assertIn("Only manager can approve", str(ctx.exception))

    def test_only_finance_can_set_finance_approved(self):
        """Non-finance (manager) cannot set finance_approved."""
        claim_id = submit_claim(self.conn, str(uuid.uuid4()), self.EMP_ID,
                                self.CAT_ID)
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.MGR_ID, "manager")
            cur.execute(
                "UPDATE public.expense_claims SET status = 'manager_approved', "
                "decided_by = %s WHERE id = %s",
                (self.MGR_ID, claim_id),
            )
            with self.assertRaises(Exception) as ctx:
                cur.execute(
                    "UPDATE public.expense_claims SET status = 'finance_approved', "
                    "decided_by = %s WHERE id = %s",
                    (self.MGR_ID, claim_id),
                )
            self.assertIn("Only finance_admin can approve", str(ctx.exception))

    def test_manager_cannot_set_reimbursed(self):
        """Manager cannot transition to reimbursed (only finance can)."""
        claim_id = submit_claim(self.conn, str(uuid.uuid4()), self.EMP_ID,
                                self.CAT_ID)
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.MGR_ID, "manager")
            cur.execute(
                "UPDATE public.expense_claims SET status = 'manager_approved', "
                "decided_by = %s WHERE id = %s",
                (self.MGR_ID, claim_id),
            )
            set_session_context(self.conn, self.FIN_ID, "finance_admin")
            cur.execute(
                "UPDATE public.expense_claims SET status = 'finance_approved', "
                "decided_by = %s WHERE id = %s",
                (self.FIN_ID, claim_id),
            )
            set_session_context(self.conn, self.MGR_ID, "manager")
            with self.assertRaises(Exception) as ctx:
                cur.execute(
                    "UPDATE public.expense_claims SET status = 'reimbursed', "
                    "decided_by = %s WHERE id = %s",
                    (self.MGR_ID, claim_id),
                )
            self.assertIn("Only finance_admin can approve reimbursed",
                          str(ctx.exception))


class TestOutboxEvents(unittest.TestCase):
    """Test that outbox events are emitted on expense claim status changes."""

    EMP_ID = "eeee8888-0000-4000-8000-000000000008"
    MGR_ID = "eeee9999-0000-4000-8000-000000000009"
    FIN_ID = "eeeaaaaa-0000-4000-8000-00000000000a"
    CAT_ID = "cccc4444-0000-4000-8000-000000000004"

    def setUp(self):
        self.conn = _conn()
        self.conn.autocommit = True
        with self.conn.cursor() as cur:
            cur.execute("BEGIN")
            create_employee(self.conn, self.EMP_ID, "EMP-008", "emp8@test.com",
                            "employee")
            create_employee(self.conn, self.MGR_ID, "EMP-009", "mgr3@test.com",
                            "manager")
            create_employee(self.conn, self.FIN_ID, "EMP-010", "fin3@test.com",
                            "finance_admin")
            create_category(self.conn, self.CAT_ID, "MISC")

    def tearDown(self):
        with self.conn.cursor() as cur:
            cur.execute("ROLLBACK")
        self.conn.close()

    def test_outbox_event_on_manager_approved(self):
        """submitted → manager_approved inserts expense.manager_approved outbox event."""
        claim_id = submit_claim(self.conn, str(uuid.uuid4()), self.EMP_ID,
                                self.CAT_ID)
        before = self._count_outbox_events()
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.MGR_ID, "manager")
            cur.execute(
                "UPDATE public.expense_claims SET status = 'manager_approved', "
                "decided_by = %s WHERE id = %s",
                (self.MGR_ID, claim_id),
            )
        after = self._count_outbox_events()
        self.assertEqual(after, before + 1)

        with self.conn.cursor() as cur:
            cur.execute(
                """
                SELECT event_type, payload->>'status' as status
                FROM public.outbox_events
                WHERE aggregate_id = %s AND event_type = 'expense.manager_approved'
                ORDER BY created_at DESC LIMIT 1
                """,
                (claim_id,),
            )
            row = cur.fetchone()
            self.assertIsNotNone(row)
            self.assertEqual(row[0], "expense.manager_approved")
            self.assertEqual(row[1], "manager_approved")

    def test_outbox_event_on_finance_approved(self):
        """manager_approved → finance_approved inserts expense.finance_approved outbox event."""
        claim_id = submit_claim(self.conn, str(uuid.uuid4()), self.EMP_ID,
                                self.CAT_ID)
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.MGR_ID, "manager")
            cur.execute(
                "UPDATE public.expense_claims SET status = 'manager_approved', "
                "decided_by = %s WHERE id = %s",
                (self.MGR_ID, claim_id),
            )
        before = self._count_outbox_events_for_claim(claim_id)
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.FIN_ID, "finance_admin")
            cur.execute(
                "UPDATE public.expense_claims SET status = 'finance_approved', "
                "decided_by = %s WHERE id = %s",
                (self.FIN_ID, claim_id),
            )
        after = self._count_outbox_events_for_claim(claim_id)
        self.assertEqual(after, before + 1)

        with self.conn.cursor() as cur:
            cur.execute(
                """
                SELECT event_type FROM public.outbox_events
                WHERE aggregate_id = %s AND event_type = 'expense.finance_approved'
                ORDER BY created_at DESC LIMIT 1
                """,
                (claim_id,),
            )
            row = cur.fetchone()
            self.assertIsNotNone(row)
            self.assertEqual(row[0], "expense.finance_approved")

    def test_outbox_event_status_pending(self):
        """Newly inserted outbox events have status 'pending' for worker pickup."""
        claim_id = submit_claim(self.conn, str(uuid.uuid4()), self.EMP_ID,
                                self.CAT_ID)
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.MGR_ID, "manager")
            cur.execute(
                "UPDATE public.expense_claims SET status = 'manager_approved', "
                "decided_by = %s WHERE id = %s",
                (self.MGR_ID, claim_id),
            )
        with self.conn.cursor() as cur:
            cur.execute(
                """
                SELECT status FROM public.outbox_events
                WHERE aggregate_id = %s AND event_type = 'expense.manager_approved'
                ORDER BY created_at DESC LIMIT 1
                """,
                (claim_id,),
            )
            row = cur.fetchone()
            self.assertIsNotNone(row)
            self.assertEqual(row[0], "pending")

    def _count_outbox_events(self):
        with self.conn.cursor() as cur:
            cur.execute("SELECT count(*) FROM public.outbox_events")
            return cur.fetchone()[0]

    def _count_outbox_events_for_claim(self, claim_id):
        with self.conn.cursor() as cur:
            cur.execute(
                "SELECT count(*) FROM public.outbox_events WHERE aggregate_id = %s",
                (claim_id,),
            )
            return cur.fetchone()[0]


class TestRLS(unittest.TestCase):
    """Test Row Level Security on expense tables."""

    EMP1_ID = "eeeebbbb-0000-4000-8000-00000000000b"
    EMP2_ID = "eeeecccc-0000-4000-8000-00000000000c"
    MGR_ID = "eeeebbbb-0000-4000-8000-00000000000d"
    FIN_ID = "eeeecccc-0000-4000-8000-00000000000e"
    CAT_ID = "cccc5555-0000-4000-8000-000000000005"

    def setUp(self):
        self.conn = _conn()
        self.conn.autocommit = True
        with self.conn.cursor() as cur:
            cur.execute("BEGIN")
            create_employee(self.conn, self.EMP1_ID, "EMP-011", "emp11@test.com",
                            "employee")
            create_employee(self.conn, self.EMP2_ID, "EMP-012", "emp12@test.com",
                            "employee", manager_id=self.MGR_ID)
            create_employee(self.conn, self.MGR_ID, "EMP-013", "mgr4@test.com",
                            "manager", manager_id=None)
            create_employee(self.conn, self.FIN_ID, "EMP-014", "fin4@test.com",
                            "finance_admin")
            create_category(self.conn, self.CAT_ID, "SUPPLIES")
            # EMP1 submits a claim
            submit_claim(self.conn, str(uuid.uuid4()), self.EMP1_ID, self.CAT_ID)
            # EMP2 submits a claim (reports to MGR)
            submit_claim(self.conn, str(uuid.uuid4()), self.EMP2_ID, self.CAT_ID)

    def tearDown(self):
        with self.conn.cursor() as cur:
            cur.execute("ROLLBACK")
        self.conn.close()

    def test_employee_sees_own_claims_only(self):
        """Employee can only see their own expense claims."""
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.EMP1_ID, "employee")
            cur.execute("SELECT count(*) FROM public.expense_claims")
            count = cur.fetchone()[0]
            self.assertEqual(count, 1)

    def test_manager_sees_direct_reports_claims(self):
        """Manager can see claims of their direct reports."""
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.MGR_ID, "manager")
            cur.execute("SELECT count(*) FROM public.expense_claims")
            count = cur.fetchone()[0]
            self.assertEqual(count, 1)  # only EMP2's claim (direct report)

    def test_finance_sees_all_claims(self):
        """Finance admin can see all expense claims."""
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.FIN_ID, "finance_admin")
            cur.execute("SELECT count(*) FROM public.expense_claims")
            count = cur.fetchone()[0]
            self.assertEqual(count, 2)

    def test_employee_cannot_update_others_claim(self):
        """Employee cannot update another employee's claim."""
        # Get EMP2's claim id
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.EMP2_ID, "employee")
            cur.execute(
                "SELECT id FROM public.expense_claims WHERE employee_id = %s",
                (self.EMP2_ID,),
            )
            emp2_claim_id = str(cur.fetchone()[0])
        # EMP1 tries to update EMP2's claim
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.EMP1_ID, "employee")
            with self.assertRaises(Exception):
                cur.execute(
                    "UPDATE public.expense_claims SET status = 'rejected' "
                    "WHERE id = %s",
                    (emp2_claim_id,),
                )


class TestAuditTrigger(unittest.TestCase):
    """Test that audit_logs captures expense claim changes."""

    EMP_ID = "eeeedddd-0000-4000-8000-00000000000f"
    MGR_ID = "eeeeeeee-0000-4000-8000-000000000010"
    CAT_ID = "cccc6666-0000-4000-8000-000000000006"

    def setUp(self):
        self.conn = _conn()
        self.conn.autocommit = True
        with self.conn.cursor() as cur:
            cur.execute("BEGIN")
            create_employee(self.conn, self.EMP_ID, "EMP-015", "emp15@test.com",
                            "employee")
            create_employee(self.conn, self.MGR_ID, "EMP-016", "mgr5@test.com",
                            "manager")
            create_category(self.conn, self.CAT_ID, "AUDIT")

    def tearDown(self):
        with self.conn.cursor() as cur:
            cur.execute("ROLLBACK")
        self.conn.close()

    def test_audit_log_written_on_status_change(self):
        """log_row_changes() writes audit record on expense_claims update."""
        claim_id = submit_claim(self.conn, str(uuid.uuid4()), self.EMP_ID,
                                self.CAT_ID)
        with self.conn.cursor() as cur:
            set_session_context(self.conn, self.MGR_ID, "manager")
            cur.execute(
                "UPDATE public.expense_claims SET status = 'manager_approved', "
                "decided_by = %s WHERE id = %s",
                (self.MGR_ID, claim_id),
            )
        with self.conn.cursor() as cur:
            cur.execute(
                """
                SELECT count(*) FROM public.audit_logs
                WHERE table_name = 'expense_claims' AND record_id = %s
                  AND action = 'UPDATE'
                """,
                (claim_id,),
            )
            count = cur.fetchone()[0]
            self.assertGreaterEqual(count, 1)


if __name__ == "__main__":
    unittest.main()
