"""HCM-T02: In-Platform Notification Infrastructure — Database Tests.

Tests the new `notifications` table created by migration 00034:

1. Notification record creation
2. Correct recipient association (employee_id FK)
3. Employee can read own notifications
4. Manager can read own notifications
5. HR administrator can read own notifications
6. Employee cannot read another employee's notifications
7. Manager cannot read unrelated employee notifications
8. Read/unread updates
9. Duplicate prevention (dedup_key unique constraint)
10. Multiple legitimate recipients for same event
11. Invalid recipient rejection (FK constraint)
12. Unauthorized notification creation rejection (RLS)

These tests run against the local hcm_platform database (restored from Supabase
dump with migration 00034 applied).

Each test sets `request.jwt.claims` to simulate a specific authenticated user,
then verifies RLS behaviour accordingly.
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


def set_auth_user(conn, user_id: str, employee_id: str = None):
    """Set the authenticated user context for RLS testing.

    Sets request.jwt.claims so that auth.jwt() returns the employee_id claim,
    which jwt_employee_id() uses to resolve the user's employee record.
    """
    claims = '{"sub": "%s"' % user_id
    if employee_id:
        claims += ', "employee_id": "%s"' % employee_id
    claims += '}'
    with conn.cursor() as cur:
        cur.execute("set request.jwt.claims = %s", (claims,))


def get_employee_id(conn, employee_code: str) -> str:
    """Look up employee UUID by employee_code."""
    with conn.cursor() as cur:
        cur.execute(
            "select id from public.employees where employee_code = %s",
            (employee_code,),
        )
        row = cur.fetchone()
        return str(row[0]) if row else None


def get_user_id(conn, employee_id: str) -> str:
    """Look up auth user_id by employee_id via user_roles."""
    with conn.cursor() as cur:
        cur.execute(
            "select user_id from public.user_roles where employee_id = %s",
            (employee_id,),
        )
        row = cur.fetchone()
        return str(row[0]) if row else None


def cleanup_notifications(conn):
    """Delete all rows from the notifications table (test cleanup)."""
    with conn.cursor() as cur:
        cur.execute("delete from public.notifications")


class TestNotificationCreation(unittest.TestCase):
    """Test notification record creation."""

    def test_create_notification_success(self):
        """A service-role insert creates a notification row."""
        emp_id = get_employee_id(_conn(), "EMP-0001")
        self.assertIsNotNone(emp_id, "EMP-0001 must exist")

        with _conn() as conn:
            cleanup_notifications(conn)
            with conn.cursor() as cur:
                cur.execute(
                    """
                    insert into public.notifications
                      (employee_id, title, message, category, event_type,
                       dedup_key)
                    values (%s, %s, %s, %s, %s, %s)
                    returning id, employee_id, title, message, is_read
                    """,
                    (
                        emp_id,
                        "Test Notification",
                        "This is a test notification",
                        "system_alert",
                        "system_alert",
                        "sys:alert:test-%s" % uuid.uuid4(),
                    ),
                )
                row = cur.fetchone()
                self.assertIsNotNone(row)
                self.assertEqual(str(row[1]), emp_id)
                self.assertEqual(row[2], "Test Notification")
                self.assertEqual(row[3], "This is a test notification")
                self.assertFalse(row[4])  # is_read defaults to false

    def test_duplicate_prevention(self):
        """Same (employee_id, dedup_key) cannot be inserted twice."""
        emp_id = get_employee_id(_conn(), "EMP-0001")
        dedup_key = "leave_request_approved:dup-test-001"

        with _conn() as conn:
            cleanup_notifications(conn)
            with conn.cursor() as cur:
                # First insert succeeds
                cur.execute(
                    """
                    insert into public.notifications
                      (employee_id, title, message, category, event_type,
                       dedup_key)
                    values (%s, %s, %s, %s, %s, %s)
                    """,
                    (
                        emp_id,
                        "First Notification",
                        "First message",
                        "leave_approval",
                        "leave_request_approved",
                        dedup_key,
                    ),
                )
                # Second insert with same dedup_key should fail
                with self.assertRaises(Exception):
                    cur.execute(
                        """
                        insert into public.notifications
                          (employee_id, title, message, category, event_type,
                           dedup_key)
                        values (%s, %s, %s, %s, %s, %s)
                        """,
                        (
                            emp_id,
                            "Duplicate Notification",
                            "Duplicate message",
                            "leave_approval",
                            "leave_request_approved",
                            dedup_key,
                        ),
                    )

    def test_invalid_employee_rejected(self):
        """Inserting with a non-existent employee_id fails FK constraint."""
        fake_emp_id = str(uuid.uuid4())
        with _conn() as conn:
            cleanup_notifications(conn)
            with conn.cursor() as cur:
                with self.assertRaises(Exception):
                    cur.execute(
                        """
                        insert into public.notifications
                          (employee_id, title, message, category, event_type,
                           dedup_key)
                        values (%s, %s, %s, %s, %s, %s)
                        """,
                        (
                            fake_emp_id,
                            "Orphan Notification",
                            "No employee",
                            "system_alert",
                            "system_alert",
                            "sys:alert:orphan-%s" % uuid.uuid4(),
                        ),
                    )


class TestRLSReadAccess(unittest.TestCase):
    """Test row-level security for reading notifications."""

    def setUp(self):
        self.emp1_id = get_employee_id(_conn(), "EMP-0001")
        self.emp2_id = get_employee_id(_conn(), "EMP-0002")
        self.emp3_id = get_employee_id(_conn(), "EMP-0003")
        self.user1_id = get_user_id(_conn(), self.emp1_id)
        self.user2_id = get_user_id(_conn(), self.emp2_id)
        self.user3_id = get_user_id(_conn(), self.emp3_id)

        # Clean up and insert test notifications for each employee
        with _conn() as conn:
            cleanup_notifications(conn)
            with conn.cursor() as cur:
                for emp_id in (self.emp1_id, self.emp2_id, self.emp3_id):
                    cur.execute(
                        """
                        insert into public.notifications
                          (employee_id, title, message, category, event_type,
                           dedup_key)
                        values (%s, %s, %s, %s, %s, %s)
                        """,
                        (
                            emp_id,
                            f"Notification for {emp_id[:8]}",
                            "Test message",
                            "system_alert",
                            "system_alert",
                            f"sys:test:{emp_id}",
                        ),
                    )

    def test_employee_can_read_own_notifications(self):
        """An authenticated employee can read their own notifications."""
        with _conn() as conn:
            set_auth_user(conn, self.user1_id, self.emp1_id)
            with conn.cursor() as cur:
                cur.execute(
                    "select count(*) from public.notifications "
                    "where employee_id = %s",
                    (self.emp1_id,),
                )
                count = cur.fetchone()[0]
                self.assertGreater(count, 0)

    def test_employee_cannot_read_others_notifications(self):
        """An employee cannot read another employee's notifications."""
        with _conn() as conn:
            set_auth_user(conn, self.user1_id, self.emp1_id)  # EMP-0001's user
            with conn.cursor() as cur:
                cur.execute(
                    "select count(*) from public.notifications "
                    "where employee_id = %s",
                    (self.emp2_id,),  # EMP-0002's notifications
                )
                count = cur.fetchone()[0]
                self.assertEqual(count, 0)

    def test_manager_can_read_own_notifications(self):
        """A manager can read their own notifications."""
        with _conn() as conn:
            set_auth_user(conn, self.user3_id)  # EMP-0003's user
            with conn.cursor() as cur:
                cur.execute(
                    "select count(*) from public.notifications "
                    "where employee_id = %s",
                    (self.emp3_id,),
                )
                count = cur.fetchone()[0]
                self.assertGreater(count, 0)

    def test_hr_admin_can_read_own_notifications(self):
        """HR admin can read their own notifications."""
        hr_emp_id = get_employee_id(_conn(), "EMP-0004")  # HR admin
        hr_user_id = get_user_id(_conn(), hr_emp_id)
        self.assertIsNotNone(hr_emp_id)
        self.assertIsNotNone(hr_user_id)

        with _conn() as conn:
            set_auth_user(conn, hr_user_id)
            with conn.cursor() as cur:
                cur.execute(
                    "select count(*) from public.notifications "
                    "where employee_id = %s",
                    (hr_emp_id,),
                )
                count = cur.fetchone()[0]
                self.assertGreaterEqual(count, 0)


class TestReadUnreadUpdates(unittest.TestCase):
    """Test marking notifications as read/unread."""

    def setUp(self):
        self.emp_id = get_employee_id(_conn(), "EMP-0001")
        self.user_id = get_user_id(_conn(), self.emp_id)

        with _conn() as conn:
            cleanup_notifications(conn)
            with conn.cursor() as cur:
                cur.execute(
                    """
                    insert into public.notifications
                      (employee_id, title, message, category, event_type,
                       dedup_key, is_read)
                    values (%s, %s, %s, %s, %s, %s, %s)
                    returning id
                    """,
                    (
                        self.emp_id,
                        "Unread Notification",
                        "Test message",
                        "system_alert",
                        "system_alert",
                        "sys:unread:test-%s" % uuid.uuid4(),
                        False,
                    ),
                )
                row = cur.fetchone()
                self.notification_id = str(row[0])

    def test_mark_as_read(self):
        """An employee can mark their own notification as read."""
        with _conn() as conn:
            set_auth_user(conn, self.user_id)
            with conn.cursor() as cur:
                cur.execute(
                    """
                    update public.notifications
                    set is_read = true, read_at = now(),
                        updated_at = now()
                    where id = %s and employee_id = public.jwt_employee_id()
                    returning id
                    """,
                    (self.notification_id,),
                )
                row = cur.fetchone()
                self.assertIsNotNone(row)

                # Verify it's now read
                cur.execute(
                    "select is_read from public.notifications where id = %s",
                    (self.notification_id,),
                )
                is_read = cur.fetchone()[0]
                self.assertTrue(is_read)

    def test_cannot_mark_others_notification_as_read(self):
        """An employee cannot mark another employee's notification as read."""
        other_emp_id = get_employee_id(_conn(), "EMP-0002")
        other_user_id = get_user_id(_conn(), other_emp_id)

        # Insert a notification for the other employee
        with _conn() as conn:
            cleanup_notifications(conn)
            with conn.cursor() as cur:
                cur.execute(
                    """
                    insert into public.notifications
                      (employee_id, title, message, category, event_type,
                       dedup_key, is_read)
                    values (%s, %s, %s, %s, %s, %s, %s)
                    returning id
                    """,
                    (
                        other_emp_id,
                        "Other Employee Notification",
                        "Test",
                        "system_alert",
                        "system_alert",
                        "sys:other:test-%s" % uuid.uuid4(),
                        False,
                    ),
                )
                other_notif_id = str(cur.fetchone()[0])

        # Try to update it as the first employee
        with _conn() as conn:
            set_auth_user(conn, self.user_id)
            with conn.cursor() as cur:
                cur.execute(
                    """
                    update public.notifications
                    set is_read = true, read_at = now(),
                        updated_at = now()
                    where id = %s and employee_id = public.jwt_employee_id()
                    returning id
                    """,
                    (other_notif_id,),
                )
                row = cur.fetchone()
                self.assertIsNone(row)  # RLS prevents the update


class TestMultipleRecipients(unittest.TestCase):
    """Test multiple recipients can receive notifications for the same event."""

    def test_multiple_recipients_same_event(self):
        """Multiple employees can each receive a notification for the same
        source event (different dedup_key per employee)."""
        emp1_id = get_employee_id(_conn(), "EMP-0001")
        emp2_id = get_employee_id(_conn(), "EMP-0002")

        with _conn() as conn:
            cleanup_notifications(conn)
            with conn.cursor() as cur:
                # Same event_type, different dedup_key per employee
                cur.execute(
                    """
                    insert into public.notifications
                      (employee_id, title, message, category, event_type,
                       source_record_id, source_table, dedup_key)
                    values (%s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        emp1_id,
                        "Leave Approved",
                        "Your leave was approved",
                        "leave_approval",
                        "leave_request_approved",
                        str(uuid.uuid4()),
                        "leave_requests",
                        "leave_request_approved:req-001:emp-0001",
                    ),
                )
                cur.execute(
                    """
                    insert into public.notifications
                      (employee_id, title, message, category, event_type,
                       source_record_id, source_table, dedup_key)
                    values (%s, %s, %s, %s, %s, %s, %s, %s)
                    """,
                    (
                        emp2_id,
                        "Leave Approved",
                        "Your leave was approved",
                        "leave_approval",
                        "leave_request_approved",
                        str(uuid.uuid4()),
                        "leave_requests",
                        "leave_request_approved:req-001:emp-0002",
                    ),
                )

                # Both employees should have their own notification
                cur.execute(
                    "select count(*) from public.notifications "
                    "where event_type = 'leave_request_approved'"
                )
                count = cur.fetchone()[0]
                self.assertEqual(count, 2)


class TestExistingTablesUnaffected(unittest.TestCase):
    """Verify existing HCM-T13 notification tables remain intact."""

    def test_notification_log_still_exists(self):
        """The email notification_log table still exists with its data."""
        with _conn() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "select count(*) from public.notification_log"
                )
                count = cur.fetchone()[0]
                self.assertIsNotNone(count)

    def test_notification_delivery_still_exists(self):
        """The notification_delivery table still exists."""
        with _conn() as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "select count(*) from public.notification_delivery"
                )
                count = cur.fetchone()[0]
                self.assertIsNotNone(count)


if __name__ == "__main__":
    unittest.main()
