"""HCM-T14: Attendance ingestion pipeline tests.

Covers: biometric import, web punch, duplicate taps, duplicate ingestion,
shift pairing (day + overnight), exception flags, mixed-source punches,
invalid employee/timestamps, and reprocessing idempotency.

No live database is used; all database interactions are mocked.
"""

from __future__ import annotations

import datetime
import json
import pathlib
import sys
import unittest
from datetime import date, time, timedelta, timezone
from decimal import Decimal
from unittest.mock import MagicMock, patch

import pandas as pd

# Ensure the project root is on the path so `etl.*` imports resolve.
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from etl.transform.attendance_clean import (
    clean_raw_punches,
    compute_work_date,
    pair_punches_into_daily,
    parse_punch_timestamp,
    parse_direction,
)
from etl.config import DATE_FORMATS


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _make_punch(employee_code: str, ts: str, direction: str,
                source: str = "web", terminal_id: str = "",
                device_serial: str = "") -> dict:
    return {
        "employee_code": employee_code,
        "punch_timestamp": ts,
        "direction": direction,
        "source": source,
        "terminal_id": terminal_id,
        "device_serial": device_serial,
    }


def _emp_map() -> dict[str, str]:
    return {
        "EMP-0001": "11111111-1111-1111-1111-111111111111",
        "EMP-0002": "22222222-2222-2222-2222-222222222222",
        "EMP-0003": "33333333-3333-3333-3333-333333333333",
    }


# ---------------------------------------------------------------------------
# parse_punch_timestamp
# ---------------------------------------------------------------------------

class TestParsePunchTimestamp(unittest.TestCase):
    def test_iso_8601_with_z(self):
        dt = parse_punch_timestamp("2026-12-15T08:55:00Z")
        self.assertIsNotNone(dt)
        self.assertEqual(dt.hour, 8)
        self.assertEqual(dt.minute, 55)

    def test_iso_8601_with_offset(self):
        dt = parse_punch_timestamp("2026-12-15T08:55:00+05:00")
        self.assertIsNotNone(dt)

    def test_date_only(self):
        dt = parse_punch_timestamp("2026-12-15")
        self.assertIsNotNone(dt)
        self.assertEqual(dt.hour, 0)
        self.assertEqual(dt.minute, 0)

    def test_legacy_day_first(self):
        dt = parse_punch_timestamp("15/12/2026")
        self.assertIsNotNone(dt)
        self.assertEqual(dt.day, 15)
        self.assertEqual(dt.month, 12)

    def test_invalid_timestamp(self):
        self.assertIsNone(parse_punch_timestamp("not-a-date"))
        self.assertIsNone(parse_punch_timestamp(""))


# ---------------------------------------------------------------------------
# parse_direction
# ---------------------------------------------------------------------------

class TestParseDirection(unittest.TestCase):
    def test_variants(self):
        self.assertEqual(parse_direction("in"), "in")
        self.assertEqual(parse_direction("IN"), "in")
        self.assertEqual(parse_direction("entry"), "in")
        self.assertEqual(parse_direction("clock_in"), "in")
        self.assertEqual(parse_direction("0"), "in")
        self.assertEqual(parse_direction("1"), "in")  # "1" maps to "in" per code
        self.assertEqual(parse_direction("out"), "out")
        self.assertEqual(parse_direction("OUT"), "out")
        self.assertEqual(parse_direction("exit"), "out")
        self.assertEqual(parse_direction("clock_out"), "out")

    def test_invalid(self):
        self.assertIsNone(parse_direction("lunch"))
        self.assertIsNone(parse_direction(""))


# ---------------------------------------------------------------------------
# compute_work_date (overnight shift support)
# ---------------------------------------------------------------------------

class TestComputeWorkDate(unittest.TestCase):
    def test_day_shift_normal(self):
        ws = time(9, 0)
        we = time(17, 30)
        ts = datetime.datetime(2026, 12, 15, 8, 55, tzinfo=timezone.utc)
        self.assertEqual(compute_work_date(ts, ws, we), date(2026, 12, 15))

    def test_overnight_punch_after_midnight(self):
        # Shift 19:00-04:00 (overnight). Punch at 02:00 on Dec 16
        # belongs to shift started Dec 15.
        ws = time(19, 0)
        we = time(4, 0)
        ts = datetime.datetime(2026, 12, 16, 2, 0, tzinfo=timezone.utc)
        self.assertEqual(compute_work_date(ts, ws, we), date(2026, 12, 15))

    def test_overnight_punch_before_midnight(self):
        # Punch at 20:00 on Dec 15 → work date Dec 15
        ws = time(19, 0)
        we = time(4, 0)
        ts = datetime.datetime(2026, 12, 15, 20, 0, tzinfo=timezone.utc)
        self.assertEqual(compute_work_date(ts, ws, we), date(2026, 12, 15))

    def test_overnight_punch_exactly_at_shift_end(self):
        # Punch at 04:00 on Dec 16 → still previous day's shift
        ws = time(19, 0)
        we = time(4, 0)
        ts = datetime.datetime(2026, 12, 16, 4, 0, tzinfo=timezone.utc)
        self.assertEqual(compute_work_date(ts, ws, we), date(2026, 12, 15))

    def test_overnight_punch_after_shift_end(self):
        # Punch at 04:01 on Dec 16 → new day
        ws = time(19, 0)
        we = time(4, 0)
        ts = datetime.datetime(2026, 12, 16, 4, 1, tzinfo=timezone.utc)
        self.assertEqual(compute_work_date(ts, ws, we), date(2026, 12, 16))


# ---------------------------------------------------------------------------
# clean_raw_punches (dedup + quarantine)
# ---------------------------------------------------------------------------

class TestCleanRawPunches(unittest.TestCase):
    def setUp(self):
        self.emp_map = _emp_map()

    def test_normal_biometric_import(self):
        df = pd.DataFrame([
            _make_punch("EMP-0001", "2026-12-15T08:55:00Z", "in", "biometric:TERM-01", "TERM-01", "SN-1"),
            _make_punch("EMP-0001", "2026-12-15T17:40:00Z", "out", "biometric:TERM-01", "TERM-01", "SN-1"),
        ])
        clean, quarantined = clean_raw_punches(df, self.emp_map)
        self.assertEqual(len(clean), 2)
        self.assertEqual(len(quarantined), 0)
        self.assertIn("employee_id", clean.columns)
        self.assertIn("punch_timestamp_parsed", clean.columns)

    def test_duplicate_taps_under_60s(self):
        # Two taps 30s apart, same direction → second should be deduped
        df = pd.DataFrame([
            _make_punch("EMP-0001", "2026-12-15T08:55:00Z", "in"),
            _make_punch("EMP-0001", "2026-12-15T08:55:30Z", "in"),
        ])
        clean, quarantined = clean_raw_punches(df, self.emp_map)
        self.assertEqual(len(clean), 1)
        self.assertEqual(len(quarantined), 1)
        self.assertEqual(quarantined.iloc[0]["quarantine_reason"], "duplicate_tap_under_60s")

    def test_taps_exactly_60s_apart(self):
        # Exactly 60s apart → NOT deduped (strictly less than 60)
        df = pd.DataFrame([
            _make_punch("EMP-0001", "2026-12-15T08:55:00Z", "in"),
            _make_punch("EMP-0001", "2026-12-15T08:56:00Z", "in"),
        ])
        clean, _ = clean_raw_punches(df, self.emp_map)
        self.assertEqual(len(clean), 2)

    def test_taps_more_than_60s_apart(self):
        df = pd.DataFrame([
            _make_punch("EMP-0001", "2026-12-15T08:55:00Z", "in"),
            _make_punch("EMP-0001", "2026-12-15T08:56:01Z", "in"),
        ])
        clean, _ = clean_raw_punches(df, self.emp_map)
        self.assertEqual(len(clean), 2)

    def test_different_directions_not_deduped(self):
        # IN and OUT 30s apart → both kept (different direction key)
        df = pd.DataFrame([
            _make_punch("EMP-0001", "2026-12-15T08:55:00Z", "in"),
            _make_punch("EMP-0001", "2026-12-15T08:55:30Z", "out"),
        ])
        clean, _ = clean_raw_punches(df, self.emp_map)
        self.assertEqual(len(clean), 2)

    def test_same_employee_multiple_sources(self):
        # Same employee, different sources → both kept
        df = pd.DataFrame([
            _make_punch("EMP-0001", "2026-12-15T08:55:00Z", "in", "web"),
            _make_punch("EMP-0001", "2026-12-15T08:55:00Z", "in", "biometric:TERM-01"),
        ])
        clean, _ = clean_raw_punches(df, self.emp_map)
        self.assertEqual(len(clean), 2)

    def test_invalid_employee_quarantined(self):
        df = pd.DataFrame([
            _make_punch("EMP-9999", "2026-12-15T08:55:00Z", "in"),
        ])
        clean, quarantined = clean_raw_punches(df, self.emp_map)
        self.assertEqual(len(clean), 0)
        self.assertEqual(len(quarantined), 1)
        self.assertEqual(quarantined.iloc[0]["quarantine_reason"], "unknown_employee_code")

    def test_invalid_timestamp_quarantined(self):
        df = pd.DataFrame([
            _make_punch("EMP-0001", "not-a-date", "in"),
        ])
        clean, quarantined = clean_raw_punches(df, self.emp_map)
        self.assertEqual(len(clean), 0)
        self.assertEqual(len(quarantined), 1)
        self.assertEqual(quarantined.iloc[0]["quarantine_reason"], "unparseable_timestamp")

    def test_missing_employee_code_quarantined(self):
        df = pd.DataFrame([
            _make_punch("", "2026-12-15T08:55:00Z", "in"),
        ])
        clean, quarantined = clean_raw_punches(df, self.emp_map)
        self.assertEqual(len(clean), 0)
        self.assertEqual(len(quarantined), 1)
        self.assertEqual(quarantined.iloc[0]["quarantine_reason"], "missing_employee_code")

    def test_invalid_direction_quarantined(self):
        df = pd.DataFrame([
            _make_punch("EMP-0001", "2026-12-15T08:55:00Z", "lunch"),
        ])
        clean, quarantined = clean_raw_punches(df, self.emp_map)
        self.assertEqual(len(clean), 0)
        self.assertEqual(len(quarantined), 1)
        self.assertEqual(quarantined.iloc[0]["quarantine_reason"], "invalid_direction")


# ---------------------------------------------------------------------------
# pair_punches_into_daily (shift pairing + exceptions)
# ---------------------------------------------------------------------------

class TestPairPunchesIntoDaily(unittest.TestCase):
    def setUp(self):
        self.emp_codes = {
            "11111111-1111-1111-1111-111111111111": "EMP-0001",
            "22222222-2222-2222-2222-222222222222": "EMP-0002",
        }
        self.day_shift_policy = {
            "shift_start": time(9, 0),
            "shift_end": time(17, 30),
            "grace_minutes": 15,
            "ot_threshold_hours": Decimal("9.00"),
            "weekend_days": {6, 7},
        }
        self.night_shift_policy = {
            "shift_start": time(19, 0),
            "shift_end": time(4, 0),
            "grace_minutes": 15,
            "ot_threshold_hours": Decimal("9.00"),
            "weekend_days": {6, 7},
        }

    def _make_punch_df(self, punches: list[dict]) -> pd.DataFrame:
        rows = []
        for p in punches:
            rows.append({
                "employee_id": p["employee_id"],
                "punch_timestamp_parsed": p["ts"],
                "direction": p["direction"],
                "source": p.get("source", "web"),
            })
        return pd.DataFrame(rows)

    def test_shift1_day_pairing(self):
        # Shift 09:00-17:30, IN at 08:55, OUT at 17:40
        df = self._make_punch_df([
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 8, 55, tzinfo=timezone.utc),
             "direction": "in"},
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 17, 40, tzinfo=timezone.utc),
             "direction": "out"},
        ])
        records = pair_punches_into_daily(df, self.emp_codes, shift_policy=self.day_shift_policy)
        self.assertEqual(len(records), 1)
        r = records[0]
        self.assertEqual(r["work_date"], "2026-12-15")
        self.assertEqual(r["first_in"], "08:55:00")
        self.assertEqual(r["last_out"], "17:40:00")
        self.assertEqual(r["status"], "present")
        self.assertEqual(r["exception_flags"], [])

    def test_overnight_shift_pairing(self):
        # Shift 19:00-04:00, IN at 20:00 Dec 15, OUT at 03:00 Dec 16
        df = self._make_punch_df([
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 20, 0, tzinfo=timezone.utc),
             "direction": "in"},
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 16, 3, 0, tzinfo=timezone.utc),
             "direction": "out"},
        ])
        records = pair_punches_into_daily(df, self.emp_codes, shift_policy=self.night_shift_policy)
        self.assertEqual(len(records), 1)
        r = records[0]
        # Both punches belong to Dec 15 shift
        self.assertEqual(r["work_date"], "2026-12-15")
        self.assertEqual(r["first_in"], "20:00:00")
        self.assertEqual(r["last_out"], "03:00:00")

    def test_missing_out_punch(self):
        df = self._make_punch_df([
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 8, 55, tzinfo=timezone.utc),
             "direction": "in"},
        ])
        records = pair_punches_into_daily(df, self.emp_codes, shift_policy=self.day_shift_policy)
        self.assertEqual(len(records), 1)
        self.assertIn("missing_out_punch", records[0]["exception_flags"])
        self.assertEqual(records[0]["status"], "exception")

    def test_late_arrival(self):
        # Shift starts 09:00, grace 15 min → latest 09:15. Punch at 09:20 → late
        df = self._make_punch_df([
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 9, 20, tzinfo=timezone.utc),
             "direction": "in"},
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 17, 30, tzinfo=timezone.utc),
             "direction": "out"},
        ])
        records = pair_punches_into_daily(df, self.emp_codes, shift_policy=self.day_shift_policy)
        self.assertIn("late_arrival", records[0]["exception_flags"])

    def test_not_late_within_grace(self):
        # Punch at 09:10 (within 15 min grace) → not late
        df = self._make_punch_df([
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 9, 10, tzinfo=timezone.utc),
             "direction": "in"},
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 17, 30, tzinfo=timezone.utc),
             "direction": "out"},
        ])
        records = pair_punches_into_daily(df, self.emp_codes, shift_policy=self.day_shift_policy)
        self.assertNotIn("late_arrival", records[0]["exception_flags"])

    def test_early_departure(self):
        # Shift ends 17:30, grace 15 min → earliest 17:15. Punch at 17:00 → early
        df = self._make_punch_df([
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 8, 55, tzinfo=timezone.utc),
             "direction": "in"},
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 17, 0, tzinfo=timezone.utc),
             "direction": "out"},
        ])
        records = pair_punches_into_daily(df, self.emp_codes, shift_policy=self.day_shift_policy)
        self.assertIn("early_departure", records[0]["exception_flags"])

    def test_overtime_pending(self):
        # 9 hour threshold. IN at 08:00, OUT at 18:00 = 10 hours → overtime
        df = self._make_punch_df([
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 8, 0, tzinfo=timezone.utc),
             "direction": "in"},
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 18, 0, tzinfo=timezone.utc),
             "direction": "out"},
        ])
        records = pair_punches_into_daily(df, self.emp_codes, shift_policy=self.day_shift_policy)
        self.assertIn("overtime_pending", records[0]["exception_flags"])
        self.assertEqual(records[0]["minutes_worked"], 600)

    def test_source_punch_ids_populated(self):
        punch_id_map = {
            ("11111111-1111-1111-1111-111111111111",
             "2026-12-15T08:55:00+00:00", "in", "web"): "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
            ("11111111-1111-1111-1111-111111111111",
             "2026-12-15T17:40:00+00:00", "out", "web"): "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
        }
        df = self._make_punch_df([
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 8, 55, tzinfo=timezone.utc),
             "direction": "in", "source": "web"},
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 17, 40, tzinfo=timezone.utc),
             "direction": "out", "source": "web"},
        ])
        records = pair_punches_into_daily(
            df, self.emp_codes,
            shift_policy=self.day_shift_policy,
            punch_id_map=punch_id_map,
        )
        self.assertEqual(len(records), 1)
        self.assertEqual(len(records[0]["source_punch_ids"]), 2)
        self.assertIn("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", records[0]["source_punch_ids"])
        self.assertIn("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", records[0]["source_punch_ids"])

    def test_multiple_shifts_same_day(self):
        # Two separate shift cycles same day → only one daily record (first IN, last OUT)
        df = self._make_punch_df([
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 8, 0, tzinfo=timezone.utc),
             "direction": "in"},
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 12, 0, tzinfo=timezone.utc),
             "direction": "out"},
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 13, 0, tzinfo=timezone.utc),
             "direction": "in"},
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 17, 0, tzinfo=timezone.utc),
             "direction": "out"},
        ])
        records = pair_punches_into_daily(df, self.emp_codes, shift_policy=self.day_shift_policy)
        self.assertEqual(len(records), 1)
        self.assertEqual(records[0]["first_in"], "08:00:00")
        self.assertEqual(records[0]["last_out"], "17:00:00")

    def test_mixed_source_punches(self):
        df = self._make_punch_df([
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 8, 55, tzinfo=timezone.utc),
             "direction": "in", "source": "web"},
            {"employee_id": "11111111-1111-1111-1111-111111111111",
             "ts": datetime.datetime(2026, 12, 15, 17, 40, tzinfo=timezone.utc),
             "direction": "out", "source": "biometric:TERM-01"},
        ])
        records = pair_punches_into_daily(df, self.emp_codes, shift_policy=self.day_shift_policy)
        self.assertEqual(len(records), 1)
        self.assertEqual(records[0]["status"], "present")

    def test_empty_input(self):
        df = pd.DataFrame(columns=["employee_id", "punch_timestamp_parsed", "direction", "source"])
        records = pair_punches_into_daily(df, self.emp_codes, shift_policy=self.day_shift_policy)
        self.assertEqual(len(records), 0)


# ---------------------------------------------------------------------------
# Reprocessing idempotency (conceptual test)
# ---------------------------------------------------------------------------

class TestReprocessingIdempotency(unittest.TestCase):
    def test_same_punch_produces_same_daily_record(self):
        """Running pairing twice on the same clean punches yields identical records."""
        df = pd.DataFrame([
            {
                "employee_id": "11111111-1111-1111-1111-111111111111",
                "punch_timestamp_parsed": datetime.datetime(2026, 12, 15, 8, 55, tzinfo=timezone.utc),
                "direction": "in",
                "source": "web",
            },
            {
                "employee_id": "11111111-1111-1111-1111-111111111111",
                "punch_timestamp_parsed": datetime.datetime(2026, 12, 15, 17, 40, tzinfo=timezone.utc),
                "direction": "out",
                "source": "web",
            },
        ])
        emp_codes = {"11111111-1111-1111-1111-111111111111": "EMP-0001"}
        policy = {
            "shift_start": time(9, 0),
            "shift_end": time(17, 30),
            "grace_minutes": 15,
            "ot_threshold_hours": Decimal("9.00"),
            "weekend_days": {6, 7},
        }
        r1 = pair_punches_into_daily(df, emp_codes, shift_policy=policy)
        r2 = pair_punches_into_daily(df, emp_codes, shift_policy=policy)
        self.assertEqual(r1, r2)


if __name__ == "__main__":
    unittest.main()
