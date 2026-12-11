import logging
from pathlib import Path
import unittest

import pandas as pd

from etl.extract.profile_legacy import ExceptionLog, audit_master_roster
from etl.reconcile.report import run_reconciliation
from etl.run_etl import verify_signoff
from etl.transform.clean import clean_leave_balances, clean_roster, parse_date


def roster_row(code, email, hire_date, **overrides):
    row = {
        "employee_code": code,
        "work_email": email,
        "first_name": "Test",
        "last_name": "Employee",
        "personal_email": "",
        "phone": "",
        "title": "Analyst",
        "department_code": "OPS",
        "manager_code": "",
        "location_code": "KHI",
        "employment_status": "active",
        "hire_date": hire_date,
        "termination_date": "",
        "base_salary": "1000",
        "national_id": "",
        "bank_iban": "",
    }
    row.update(overrides)
    return row


class EtlIntegrityTests(unittest.TestCase):
    def test_load_signoff_is_mandatory(self):
        with self.assertRaisesRegex(ValueError, "Missing or invalid ETL sign-off"):
            verify_signoff(Path("not-a-real-signoff.json"), Path("."))

    def test_deduplication_uses_parsed_dates_and_quarantines_invalid_emails(self):
        roster = pd.DataFrame([
            roster_row("MGR", "manager@premiumbposolutions.com", "2020-01-01"),
            # A syntactically ISO-looking invalid date must not win deduplication.
            roster_row("DUP", "dup@premiumbposolutions.com", "2020-99-99"),
            roster_row("DUP", "dup@premiumbposolutions.com", "01/02/2020"),
            roster_row("BAD", "bad@example.com", "2021-01-01"),
            roster_row("NO-DATE", "nodate@premiumbposolutions.com", "not-a-date"),
            roster_row(
                "REPORT", "report@premiumbposolutions.com", "2022-01-01",
                manager_code="BAD",
            ),
            roster_row(
                "EXIT", "exit@premiumbposolutions.com", "2020-01-01",
                employment_status="resigned",
            ),
        ])

        clean, quarantine = clean_roster(roster)

        self.assertIn("DUP", set(clean["employee_code"]))
        self.assertEqual(
            clean.loc[clean["employee_code"] == "DUP", "hire_date"].iloc[0],
            "2020-02-01",
        )
        self.assertEqual(
            clean.loc[clean["employee_code"] == "REPORT", "manager_code"].iloc[0],
            "BAD",
        )
        self.assertEqual(
            clean.loc[clean["employee_code"] == "EXIT",
                      "employment_status"].iloc[0],
            "terminated",
        )
        reasons = dict(zip(quarantine["employee_code"], quarantine["quarantine_reason"]))
        self.assertEqual(reasons["BAD"], "invalid_corporate_email")
        self.assertTrue(
            quarantine.loc[quarantine["employee_code"] == "BAD",
                           "is_manager_in_source"].iloc[0]
        )
        self.assertEqual(reasons["NO-DATE"], "unparseable_hire_date")
        self.assertEqual(parse_date("01/02/2020"), "2020-02-01")

    def test_opening_balances_are_excluded_not_clamped(self):
        balances = pd.DataFrame([
            {
                "employee_code": "A", "leave_type_code": "AL", "year": "2026",
                "entitled_days": "10", "carried_over_days": "2", "used_days": "4",
            },
            {
                "employee_code": "B", "leave_type_code": "AL", "year": "2026",
                "entitled_days": "-5", "carried_over_days": "0", "used_days": "3",
            },
            {
                "employee_code": "C", "leave_type_code": "CL", "year": "2026",
                "entitled_days": "4", "carried_over_days": "0", "used_days": "5",
            },
        ])

        clean, excluded = clean_leave_balances(balances)

        self.assertEqual(len(clean), 1)
        self.assertEqual(float(clean.iloc[0]["entitled_days"]), 10)
        self.assertEqual(set(excluded["quarantine_reason"]), {
            "negative_opening_balance", "overused_opening_balance",
        })

    def test_audit_flags_ambiguous_dates_and_duplicate_confidential_ids(self):
        roster = pd.DataFrame([
            roster_row(
                "A", "a@premiumbposolutions.com", "03/04/2020",
                national_id="123456789", bank_iban="PK00ABC123456789",
            ),
            roster_row(
                "B", "b@premiumbposolutions.com", "2020-04-03",
                national_id="123456789", bank_iban="PK00ABC123456789",
            ),
        ])
        findings = ExceptionLog()

        audit_master_roster(roster, findings)

        issues = {entry["issue"] for entry in findings.rows}
        self.assertIn("ambiguous_day_month_date", issues)
        self.assertIn("duplicate_national_id", issues)
        self.assertIn("duplicate_bank_iban", issues)
        self.assertNotIn("123456789", str(findings.rows))
        self.assertNotIn("PK00ABC123456789", str(findings.rows))

    def test_reconciliation_compares_raw_source_and_discloses_no_clamps(self):
        class Cursor:
            def execute(self, query):
                self.query = query

            def fetchall(self):
                if "employment_status::text" in self.query:
                    return [("active", 1)]
                if "coalesce(d.code" in self.query:
                    return [("OPS", 1)]
                if "select lt.code" in self.query:
                    return [("AL", 10, 0, 0)]
                raise AssertionError(self.query)

            def fetchone(self):
                return (1, 1)

        class Connection:
            def cursor(self):
                return Cursor()

        raw_roster = pd.DataFrame([
            roster_row("A", "a@premiumbposolutions.com", "2020-01-01"),
            roster_row("A", "a@premiumbposolutions.com", "2020-01-01"),
        ])
        raw_balances = pd.DataFrame([{
            "employee_code": "A", "leave_type_code": "AL", "year": "2026",
            "entitled_days": "-5", "carried_over_days": "0", "used_days": "1",
        }])
        parity, report = run_reconciliation(
            Connection(), raw_roster, raw_balances,
            pd.DataFrame(), pd.DataFrame(), logging.getLogger("test-etl"),
        )

        self.assertFalse(parity)
        self.assertIn("| All roster rows | 2 | 1 | MISMATCH |", report)
        self.assertIn("Opening-balance clamps: **0**", report)
        self.assertIn("raw, unclamped", report)


if __name__ == "__main__":
    unittest.main()
