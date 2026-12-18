"""HCM-T14: Attendance punch transformations.

Applies deterministic cleaning rules to raw attendance punches before loading:

1. Normalize timestamps (ISO 8601) and employee identifiers (employee_code → uuid).
2. Deterministic deduplication: ignore duplicate taps less than 60 seconds apart
   for the same employee and same direction.
3. Pair valid punches into shifts (first IN = first_in, last OUT = last_out per
   employee per work date).
4. Generate exception flags: missing_out_punch, late_arrival, early_departure,
   overtime_pending.

Returns (valid_rows, quarantined_rows) without silently discarding data.
"""

from __future__ import annotations

from datetime import datetime, time, timedelta, timezone
from decimal import Decimal
from uuid import uuid5, NAMESPACE_DNS

import pandas as pd

from etl.config import DATE_FORMATS, HCM_NAMESPACE

# ---------------------------------------------------------------------------
# Shift policy (company default; read from DB in production via shift_definitions)
# ---------------------------------------------------------------------------

DEFAULT_SHIFT_START = time(9, 0)      # 09:00
DEFAULT_SHIFT_END = time(17, 30)      # 17:30
DEFAULT_GRACE_MINUTES = 15            # 15 minute grace for late arrival
DEFAULT_OT_THRESHOLD_HOURS = Decimal("9.00")  # overtime after 9 hours
WEEKEND_DAYS = {6, 7}                 # Saturday=6, Sunday=7 (ISO weekday)

DEDUP_WINDOW_SECONDS = 60             # ignore taps < 60s apart (same emp, same direction)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _text(value) -> str:
    return "" if pd.isna(value) else str(value).strip()


def _uuid_from_email(email: str) -> str:
    """Deterministic uuid5 from corporate email (matches etl.transform.clean)."""
    return str(uuid5(NAMESPACE_DNS, f"hcm:premiumbposolutions.com:{email}"))


def parse_punch_timestamp(value: str) -> datetime | None:
    """Normalize a punch timestamp to an aware UTC datetime.

    Tries ISO 8601 first, then the legacy DATE_FORMATS with an assumed time
    component of 00:00:00 for date-only values.
    """
    value = "" if pd.isna(value) else str(value).strip()
    if not value:
        return None

    # ISO 8601 with optional timezone
    for fmt in ("%Y-%m-%dT%H:%M:%S%z", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M:%S",
                "%Y-%m-%d"):
        try:
            dt = datetime.strptime(value, fmt)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt
        except ValueError:
            continue

    # Legacy date formats (day-first Pakistan convention)
    for fmt in DATE_FORMATS:
        try:
            dt = datetime.strptime(value, fmt).replace(tzinfo=timezone.utc)
            return dt
        except ValueError:
            continue

    return None


def parse_direction(value: str) -> str | None:
    value = _text(value).lower()
    if value in ("in", "entry", "clock_in", "clock-in", "0", "1"):
        return "in"
    if value in ("out", "exit", "clock_out", "clock-out"):
        return "out"
    return None


def is_weekend(dt: datetime) -> bool:
    return dt.isoweekday() in WEEKEND_DAYS


# ---------------------------------------------------------------------------
# Cleaning
# ---------------------------------------------------------------------------

def clean_raw_punches(
    raw_punches: pd.DataFrame,
    employee_codes_to_ids: dict[str, str],
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """Return (loadable punches, quarantined punches).

    Each input row must have: employee_code, punch_timestamp, direction.
    Optional: source (text), terminal_id (text).
    """
    df = raw_punches.copy().reset_index(drop=True)
    df["_source_row"] = df.index + 2

    for column in ("employee_code", "punch_timestamp", "direction", "source"):
        if column in df.columns:
            df[column] = df[column].map(_text)
        else:
            df[column] = ""

    # --- Parse timestamps ---------------------------------------------------
    df["_parsed_ts"] = df["punch_timestamp"].map(parse_punch_timestamp)

    # --- Parse directions ---------------------------------------------------
    df["_direction"] = df["direction"].map(parse_direction)

    # --- Resolve employee ids ----------------------------------------------
    df["_employee_id"] = df["employee_code"].map(
        lambda code: employee_codes_to_ids.get(code.strip())
    )

    # --- Quarantine invalid rows -------------------------------------------
    quarantined = []

    # Missing employee code
    missing_code = df["employee_code"] == ""
    for _, row in df[missing_code].iterrows():
        quarantined.append((row, "missing_employee_code"))

    # Unparseable timestamp
    bad_ts = df["_parsed_ts"].isna() & (df["punch_timestamp"] != "")
    for _, row in df[bad_ts].iterrows():
        quarantined.append((row, "unparseable_timestamp"))

    # Invalid direction (None means unparseable, including empty string)
    bad_dir = df["_direction"].isna()
    for _, row in df[bad_dir].iterrows():
        quarantined.append((row, "invalid_direction"))

    # Unknown employee (not in employees table)
    unknown_emp = df["_employee_id"].isna() & (df["employee_code"] != "")
    for _, row in df[unknown_emp].iterrows():
        quarantined.append((row, "unknown_employee_code"))

    excluded_indexes = {row.name for row, _ in quarantined}
    loadable = df.loc[~df.index.isin(excluded_indexes)].copy()

    # --- Deterministic deduplication ---------------------------------------
    # Sort by employee, timestamp; drop taps < 60s apart for same emp+direction.
    loadable = loadable.sort_values(
        ["_employee_id", "_parsed_ts", "_source_row"],
        kind="stable",
    )

    kept_rows = []
    deduped_rows = []
    last_seen: dict[tuple[str, str], datetime] = {}

    for _, row in loadable.iterrows():
        key = (str(row["_employee_id"]), str(row["_direction"]))
        ts = row["_parsed_ts"]
        if key in last_seen:
            delta = (ts - last_seen[key]).total_seconds()
            if abs(delta) < DEDUP_WINDOW_SECONDS:
                deduped_rows.append(row)
                continue
        last_seen[key] = ts
        kept_rows.append(row)

    # Replace loadable with only the kept (non-duplicate) rows.
    loadable = pd.DataFrame(kept_rows).reset_index(drop=True) if kept_rows else pd.DataFrame()
    dedup_df = pd.DataFrame(deduped_rows).reset_index(drop=True) if deduped_rows else pd.DataFrame()

    # Build quarantine records for deduped rows (not errors, just suppressed)
    for _, row in dedup_df.iterrows():
        record = row.drop(labels=[
            "_source_row", "_parsed_ts", "_direction", "_employee_id",
        ]).to_dict()
        record["quarantine_reason"] = "duplicate_tap_under_60s"
        quarantined.append((pd.Series(record), "duplicate_tap_under_60s"))

    quarantine_records = []
    for row, reason in quarantined:
        record = row.drop(labels=[
            "_source_row", "_parsed_ts", "_direction", "_employee_id",
        ], errors="ignore").to_dict()
        record["quarantine_reason"] = reason
        quarantine_records.append(record)
    quarantine = pd.DataFrame(quarantine_records)

    # Finalize loadable columns
    # Keep parsed timestamp and employee_id for downstream pairing;
    # they are renamed to proper column names.
    loadable = loadable.rename(columns={
        "_parsed_ts": "punch_timestamp_parsed",
        "_employee_id": "employee_id",
    })
    loadable = loadable.drop(columns=[
        "_source_row", "_direction",
    ], errors="ignore")
    loadable = loadable.reset_index(drop=True)

    return loadable, quarantine.reset_index(drop=True)


# ---------------------------------------------------------------------------
# Pairing into daily shifts
# ---------------------------------------------------------------------------

def pair_punches_into_daily(
    punches: pd.DataFrame,
    employee_ids_to_codes: dict[str, str],
) -> list[dict]:
    """Pair valid punches into attendance_daily records per employee per day.

    Returns a list of daily-record dicts with exception flags.

    Expects columns: employee_id, punch_timestamp_parsed, direction, id (optional).
    """
    if punches.empty:
        return []

    df = punches.copy()
    df["work_date"] = df["punch_timestamp_parsed"].dt.date

    # Group by employee_id + work_date
    daily_records = []

    for (emp_id, work_date), group in df.groupby(["employee_id", "work_date"]):
        group = group.sort_values("punch_timestamp_parsed", kind="stable")
        ins = group[group["direction"] == "in"]
        outs = group[group["direction"] == "out"]

        first_in = ins.iloc[0]["punch_timestamp_parsed"].time() if not ins.empty else None
        last_out = outs.iloc[-1]["punch_timestamp_parsed"].time() if not outs.empty else None

        # Calculate minutes worked (first IN to last OUT)
        minutes_worked = None
        if first_in is not None and last_out is not None:
            start_dt = datetime.combine(
                work_date, first_in, tzinfo=timezone.utc
            )
            end_dt = datetime.combine(
                work_date, last_out, tzinfo=timezone.utc
            )
            if end_dt > start_dt:
                minutes_worked = int((end_dt - start_dt).total_seconds() // 60)

        # Exception flags
        flags = []
        descriptions = []

        # missing_out_punch
        if not ins.empty and outs.empty:
            flags.append("missing_out_punch")
            descriptions.append("Employee clocked in but never clocked out.")

        # late_arrival
        if first_in is not None:
            grace_late = datetime.combine(
                work_date, DEFAULT_SHIFT_START, tzinfo=timezone.utc
            ) + timedelta(minutes=DEFAULT_GRACE_MINUTES)
            first_in_dt = datetime.combine(
                work_date, first_in, tzinfo=timezone.utc
            )
            if first_in_dt > grace_late:
                flags.append("late_arrival")
                descriptions.append(
                    f"Clocked in at {first_in.strftime('%H:%M')} "
                    f"(shift starts {DEFAULT_SHIFT_START.strftime('%H:%M')} "
                    f"+ {DEFAULT_GRACE_MINUTES} min grace)."
                )

        # early_departure
        if last_out is not None:
            early_cutoff = datetime.combine(
                work_date, DEFAULT_SHIFT_END, tzinfo=timezone.utc
            ) - timedelta(minutes=DEFAULT_GRACE_MINUTES)
            last_out_dt = datetime.combine(
                work_date, last_out, tzinfo=timezone.utc
            )
            if last_out_dt < early_cutoff:
                flags.append("early_departure")
                descriptions.append(
                    f"Clocked out at {last_out.strftime('%H:%M')} "
                    f"(shift ends {DEFAULT_SHIFT_END.strftime('%H:%M')} "
                    f"- {DEFAULT_GRACE_MINUTES} min grace)."
                )

        # overtime_pending
        if minutes_worked is not None and minutes_worked > DEFAULT_OT_THRESHOLD_HOURS * 60:
            flags.append("overtime_pending")
            descriptions.append(
                f"Worked {minutes_worked} minutes "
                f"({Decimal(minutes_worked) / 60:.1f} hours), "
                f"exceeds {DEFAULT_OT_THRESHOLD_HOURS} hour threshold."
            )

        daily_records.append({
            "employee_id": str(emp_id),
            "employee_code": employee_ids_to_codes.get(str(emp_id), ""),
            "work_date": work_date.isoformat(),
            "first_in": first_in.isoformat() if first_in else None,
            "last_out": last_out.isoformat() if last_out else None,
            "minutes_worked": minutes_worked,
            "status": "exception" if flags else "present",
            "exception_flags": flags,
            "exception_descriptions": descriptions,
            "source_punch_ids": [
                str(pid) for pid in group.get("id", pd.Series([], dtype=object))
                if pd.notna(pid)
            ],
        })

    return daily_records
