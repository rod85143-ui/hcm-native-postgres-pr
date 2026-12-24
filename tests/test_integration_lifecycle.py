"""HCM-T15 Phase 7: Cross-ticket integration audit.

Traces the complete leave lifecycle across all five tickets:
T11 (leave engine) → T13 (notifications) → T11 (balance update) → T13 (confirmation)
→ T15 (calendar) → T14 (attendance) → T15 (attendance exposure) → T12 (accrual)

This test verifies code-level integration without executing against live data.
TypeScript files are read as text; Python/database checks query the live DB.
"""

from __future__ import annotations

import importlib
import os
import sys
import unittest
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT_ROOT))

# Database connection (read-only queries)
DB_DSN = os.environ.get(
    "SUPABASE_DB_DSN",
    "postgresql://postgres.cnylyxxokfsudlhrlwdh:database_db.4566@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres?sslmode=require",
)

import psycopg2
from psycopg2.extras import RealDictCursor


def read_ts(rel_path: str) -> str:
    """Read a TypeScript file as text."""
    return (PROJECT_ROOT / rel_path).read_text()


class TestLeaveLifecycleIntegration(unittest.TestCase):
    """Verify end-to-end integration of the leave workflow across tickets."""

    def test_t11_leave_submission_route_exists(self):
        """T11: POST /api/leave-requests submits via submit_leave_request RPC."""
        src = read_ts("src/app/api/leave-requests/route.ts")
        self.assertIn("submit_leave_request", src)
        self.assertIn("POST", src)

    def test_t11_decide_route_exists(self):
        """T11: POST /api/leave-requests/decide uses approve_/reject RPC."""
        src = read_ts("src/app/api/leave-requests/decide/route.ts")
        self.assertIn("approve_leave_request", src)
        self.assertIn("reject_leave_request", src)
        self.assertIn("POST", src)

    def test_t13_notification_engine_exists(self):
        """T13: Notification functions exist in src/lib/notifications.ts."""
        src = read_ts("src/lib/notifications.ts")
        required = [
            "notifyLeaveSubmitted",
            "notifyLeaveApproved",
            "notifyLeaveRejected",
            "notifyHrEscalation",
            "sendResendEmail",
            "processPendingNotifications",
        ]
        for fn in required:
            self.assertIn(fn, src, f"Missing {fn} in notifications.ts")

    def test_t13_webhook_route_exists(self):
        """T13: POST /api/webhooks/leave-requests handles DB webhook events."""
        src = read_ts("src/app/api/webhooks/leave-requests/route.ts")
        self.assertIn("POST", src)
        self.assertIn("leave_requests", src)

    def test_t13_resend_webhook_route_exists(self):
        """T13: POST /api/webhooks/resend handles Resend delivery webhooks."""
        src = read_ts("src/app/api/webhooks/resend/route.ts")
        self.assertIn("POST", src)
        self.assertIn("resend", src.lower())

    def test_t13_cron_retry_route_exists(self):
        """T13: POST /api/cron/notifications/retry runs retry worker."""
        src = read_ts("src/app/api/cron/notifications/retry/route.ts")
        self.assertIn("POST", src)
        self.assertIn("processPendingNotifications", src)

    def test_t15_team_calendar_queries_leave(self):
        """T15: Team Calendar includes leave requests overlapping date range."""
        src = read_ts("src/lib/data.ts")
        self.assertIn("getTeamCalendar", src)
        self.assertIn("leave_requests", src)
        self.assertIn("end_date", src)
        self.assertIn("start_date", src)

    def test_t15_approval_dashboard_queries_pending(self):
        """T15: Approval Dashboard queries pending leave and attendance."""
        src = read_ts("src/lib/data.ts")
        self.assertIn("getPendingApprovals", src)
        self.assertIn("leave_requests", src)
        self.assertIn("attendance_adjustments", src)
        self.assertTrue("'pending'" in src or '"pending"' in src)

    def test_t14_attendance_punches_route_exists(self):
        """T14: POST /api/attendance/punches records clock-in/out."""
        src = read_ts("src/app/api/attendance/punches/route.ts")
        self.assertIn("POST", src)
        self.assertIn("attendance_raw_punches", src)

    def test_t12_accrual_cron_exists(self):
        """T12: POST /api/cron/leave-accrual runs monthly accrual."""
        src = read_ts("src/app/api/cron/leave-accrual/route.ts")
        self.assertIn("POST", src)

    def test_data_flow_leave_request_to_notification(self):
        """Data contract: leave_requests → notification_log → Resend."""
        src = read_ts("src/lib/notifications.ts")
        self.assertIn("notification_log", src)
        self.assertIn("source_event_id", src)
        self.assertIn("event_type", src)
        self.assertIn("api.resend.com/emails", src)

    def test_data_flow_leave_decision_to_balance(self):
        """Data contract: leave_requests → leave_balances.used_days."""
        src = read_ts("src/lib/data.ts")
        self.assertIn("leave_balances", src_code if False else src)

    def test_data_flow_attendance_to_calendar(self):
        """Data contract: attendance_daily → Team Calendar."""
        src = read_ts("src/lib/data.ts")
        self.assertIn("attendance_daily", src)
        self.assertIn("work_date", src)

    def test_database_tables_exist_for_integration(self):
        """Verify all tables used in the integration flow exist."""
        with psycopg2.connect(DB_DSN) as conn, conn.cursor() as cur:
            required_tables = [
                "employees", "leave_requests", "leave_balances", "leave_types",
                "attendance_daily", "attendance_raw_punches",
                "attendance_adjustments", "notification_log",
                "notification_delivery", "leave_accrual_ledger",
                "holidays", "directory_profiles", "user_roles",
            ]
            for table in required_tables:
                cur.execute("SELECT to_regclass(%s)", (f"public.{table}",))
                result = cur.fetchone()
                self.assertIsNotNone(
                    result[0], f"Table public.{table} does not exist"
                )

    def test_leave_request_has_required_columns(self):
        """leave_requests has all columns needed for integration flow."""
        with psycopg2.connect(DB_DSN) as conn, conn.cursor() as cur:
            required_columns = [
                "id", "employee_id", "leave_type_id", "start_date", "end_date",
                "days_requested", "status", "reason", "decided_by", "decided_at",
            ]
            cur.execute(
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_schema = 'public' AND table_name = 'leave_requests'"
            )
            existing = {row[0] for row in cur.fetchall()}
        for col in required_columns:
            self.assertIn(col, existing, f"Column leave_requests.{col} missing")

    def test_notification_log_has_idempotency_constraint(self):
        """notification_log has unique constraint for idempotency."""
        with psycopg2.connect(DB_DSN) as conn, conn.cursor() as cur:
            cur.execute(
                "SELECT conname FROM pg_constraint "
                "WHERE conrelid = 'public.notification_log'::regclass "
                "AND contype = 'u'"
            )
            constraints = {row[0] for row in cur.fetchall()}
        self.assertTrue(
            any("notification_log_unique" in c for c in constraints),
            f"notification_log missing unique constraint. Found: {constraints}",
        )


if __name__ == "__main__":
    unittest.main()
