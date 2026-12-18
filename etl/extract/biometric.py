"""HCM-T14: Biometric terminal export extraction.

Parses biometric terminal CSV exports into a normalized DataFrame of raw punches.

Expected biometric CSV format (columns may appear in any order):

    employee_code,punch_timestamp,direction,terminal_id,device_serial
    EMP-0003,2026-12-15 08:55:00,in,TERM-01,SN-12345
    EMP-0003,2026-12-15 17:40:00,out,TERM-01,SN-12345

Column mapping (case-insensitive, whitespace-tolerant):
    employee_code   -> employee code as used in master_roster.csv
    punch_timestamp -> timestamp of the punch (ISO 8601 or legacy date formats)
    direction       -> "in" / "out" (or entry/exit, clock_in/clock_out, 0/1)
    terminal_id     -> optional biometric terminal identifier
    device_serial   -> optional device serial number

Missing direction defaults to "in". Missing terminal_id/device_serial are
recorded as empty strings.

Re-importing the same file is safe: the loader uses (employee_id,
punch_timestamp, direction, source) as the natural dedup key, so repeated
imports produce 0 new rows.
"""

from __future__ import annotations

import csv
import io
import pathlib
from typing import Optional

import pandas as pd

# ---------------------------------------------------------------------------
# Column aliases (case-insensitive matching)
# ---------------------------------------------------------------------------

COLUMN_ALIASES = {
    "employee_code": {"employee_code", "emp_code", "employeeid", "emp id",
                      "badge_number", "badge", "userid", "user id"},
    "punch_timestamp": {"punch_timestamp", "timestamp", "punch_time", "time",
                        "datetime", "date_time", "punch datetime"},
    "direction": {"direction", "dir", "punch_type", "type", "in_out",
                  "in/out", "action"},
    "terminal_id": {"terminal_id", "terminal", "terminalid", "term_id"},
    "device_serial": {"device_serial", "serial", "device_id", "deviceserial",
                      "serial_number"},
}


def _normalize_column_name(name: str) -> str:
    return name.strip().lower().replace(" ", "_").replace("-", "_")


def _map_columns(df: pd.DataFrame) -> dict[str, str]:
    """Map raw CSV column names to canonical names. Returns {canonical: raw}."""
    mapping: dict[str, str] = {}
    for canonical, aliases in COLUMN_ALIASES.items():
        for col in df.columns:
            norm = _normalize_column_name(col)
            if norm == canonical or norm in aliases:
                mapping[canonical] = col
                break
    return mapping


# ---------------------------------------------------------------------------
# Parsers
# ---------------------------------------------------------------------------

def parse_biometric_csv(
    file_content: str | bytes,
    source_label: str | None = None,
) -> pd.DataFrame:
    """Parse a biometric terminal CSV export into a normalized DataFrame.

    Returns a DataFrame with columns:
        employee_code, punch_timestamp, direction, source, terminal_id,
        device_serial, _source_file

    Raises ValueError if required columns (employee_code, punch_timestamp)
    are missing.
    """
    if isinstance(file_content, bytes):
        file_content = file_content.decode("utf-8-sig")

    # Detect delimiter (comma, tab, semicolon)
    sample = io.StringIO(file_content)
    try:
        dialect = csv.Sniffer().sniff(file_content[:2048], delimiters=",;\t|")
        delimiter = dialect.delimiter
    except csv.Error:
        delimiter = ","

    df = pd.read_csv(io.StringIO(file_content), delimiter=delimiter,
                     dtype=str, keep_default_na=False, encoding="utf-8-sig")

    if df.empty:
        return pd.DataFrame(columns=[
            "employee_code", "punch_timestamp", "direction", "source",
            "terminal_id", "device_serial", "_source_file",
        ])

    col_map = _map_columns(df)

    missing = [c for c in ("employee_code", "punch_timestamp") if c not in col_map]
    if missing:
        raise ValueError(
            f"Biometric CSV missing required columns: {', '.join(missing)}. "
            f"Found columns: {list(df.columns)}"
        )

    result = pd.DataFrame()
    result["employee_code"] = df[col_map["employee_code"]].map(
        lambda v: "" if pd.isna(v) else str(v).strip()
    )
    result["punch_timestamp"] = df[col_map["punch_timestamp"]].map(
        lambda v: "" if pd.isna(v) else str(v).strip()
    )

    if "direction" in col_map:
        result["direction"] = df[col_map["direction"]].map(
            lambda v: "" if pd.isna(v) else str(v).strip()
        )
    else:
        result["direction"] = "in"

    if "terminal_id" in col_map:
        result["terminal_id"] = df[col_map["terminal_id"]].map(
            lambda v: "" if pd.isna(v) else str(v).strip()
        )
    else:
        result["terminal_id"] = ""

    if "device_serial" in col_map:
        result["device_serial"] = df[col_map["device_serial"]].map(
            lambda v: "" if pd.isna(v) else str(v).strip()
        )
    else:
        result["device_serial"] = ""

    # Build source string: biometric:<terminal_id or device_serial or 'unknown'>
    if source_label:
        result["source"] = source_label
    else:
        result["source"] = result.apply(
            lambda r: f"biometric:{r['terminal_id'] or r['device_serial'] or 'unknown'}",
            axis=1,
        )

    result["_source_file"] = source_label or "biometric_upload"

    return result[["employee_code", "punch_timestamp", "direction", "source",
                   "terminal_id", "device_serial", "_source_file"]]


def parse_biometric_file(
    file_path: pathlib.Path,
    source_label: str | None = None,
) -> pd.DataFrame:
    """Parse a biometric terminal export file from disk."""
    content = file_path.read_bytes()
    if source_label is None:
        source_label = f"biometric:{file_path.name}"
    return parse_biometric_csv(content, source_label=source_label)


# ---------------------------------------------------------------------------
# Web punch payload normalization
# ---------------------------------------------------------------------------

def normalize_web_punch(
    employee_code: str,
    punch_timestamp: str,
    direction: str,
    source: str = "web",
    terminal_id: str = "",
    device_serial: str = "",
) -> pd.DataFrame:
    """Create a single-row DataFrame for a web clock-in/out punch."""
    row = {
        "employee_code": employee_code.strip(),
        "punch_timestamp": punch_timestamp.strip(),
        "direction": direction.strip().lower(),
        "source": source,
        "terminal_id": terminal_id.strip(),
        "device_serial": device_serial.strip(),
        "_source_file": "web_api",
    }
    return pd.DataFrame([row])
