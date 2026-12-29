"""Auditable transformations applied before loading legacy HR data."""
from datetime import datetime
from uuid import NAMESPACE_DNS, uuid5

import pandas as pd

from etl.config import CORPORATE_EMAIL_DOMAIN, DATE_FORMATS
from etl.extract.profile_legacy import EMAIL_RE


def parse_date(value: str) -> str | None:
    """Normalize a valid legacy date to ISO yyyy-mm-dd (day-first)."""
    value = "" if pd.isna(value) else str(value).strip()
    if not value:
        return None
    for fmt in DATE_FORMATS:
        try:
            return datetime.strptime(value, fmt).date().isoformat()
        except ValueError:
            continue
    return None


def date_is_ambiguous(value: str) -> bool:
    """Whether a numeric day/month date permits both interpretations."""
    value = (value or "").strip()
    for separator in ("/", "-", "."):
        parts = value.split(separator)
        if len(parts) != 3 or len(parts[2]) != 4:
            continue
        try:
            first, second = int(parts[0]), int(parts[1])
        except ValueError:
            continue
        if 1 <= first <= 12 and 1 <= second <= 12:
            return True
    return False


def normalize_boolean(frame: pd.DataFrame, column: str) -> pd.DataFrame:
    frame = frame.copy()
    frame[column] = (
        frame[column].str.strip().str.lower()
        .isin({"yes", "y", "true", "1"})
    )
    return frame


def _text(value) -> str:
    return "" if pd.isna(value) else str(value).strip()


def clean_roster(roster: pd.DataFrame):
    """Return (loadable rows, quarantined rows) without silently discarding data."""
    df = roster.copy().reset_index(drop=True)
    df["_source_row"] = df.index + 2
    for column in ("employee_code", "work_email", "hire_date", "termination_date",
                   "manager_code", "employment_status"):
        df[column] = df[column].map(_text)
    df["employee_code"] = df["employee_code"].str.strip()
    df["work_email"] = df["work_email"].str.lower()
    df["_email_valid"] = df["work_email"].map(
        lambda value: bool(EMAIL_RE.match(value))
    )
    df["_parsed_hire_date"] = df["hire_date"].map(parse_date)
    df["_parsed_termination_date"] = df["termination_date"].map(parse_date)

    quarantined = []
    duplicate_mask = df["employee_code"].duplicated(keep=False)
    # Select deterministically by valid corporate email, successfully parsed hire
    # date, then the latest parsed hire date. This is based on actual dates, not
    # on whether the raw string merely resembles ISO.
    df["_hire_sort"] = pd.to_datetime(df["_parsed_hire_date"], errors="coerce")
    ordered = df.sort_values(
        ["_email_valid", "_hire_sort", "_source_row"],
        ascending=[False, False, True],
        kind="stable",
    )
    winners = ordered.drop_duplicates("employee_code", keep="first")
    winner_indexes = set(winners.index)
    for index, row in df[duplicate_mask].iterrows():
        if index not in winner_indexes:
            quarantined.append((row, "duplicate_employee_code"))

    chosen = winners.copy()
    for _, row in chosen.iterrows():
        reason = None
        if not row["employee_code"]:
            reason = "missing_employee_code"
        elif not row["_email_valid"]:
            reason = "invalid_corporate_email"
        elif pd.isna(row["_parsed_hire_date"]):
            reason = "unparseable_hire_date"
        if reason:
            quarantined.append((row, reason))

    excluded_indexes = {
        row.name for row, _ in quarantined
    }
    loadable = chosen.loc[~chosen.index.isin(excluded_indexes)].copy()

    quarantine_rows = []
    referenced_manager_codes = set(df["manager_code"]) - {""}
    for row, reason in quarantined:
        record = row.drop(labels=[
            "_email_valid", "_parsed_hire_date", "_parsed_termination_date",
            "_hire_sort",
        ]).to_dict()
        record["quarantine_reason"] = reason
        record["is_manager_in_source"] = (
            _text(row["employee_code"]) in referenced_manager_codes
        )
        quarantine_rows.append(record)
    quarantine = pd.DataFrame(quarantine_rows)

    loadable["hire_date"] = loadable["_parsed_hire_date"]
    loadable["termination_date"] = loadable["_parsed_termination_date"]
    loadable["personal_email"] = loadable["personal_email"].map(
        lambda value: _text(value) or None
    )
    loadable["phone"] = loadable["phone"].map(lambda value: _text(value) or None)
    loadable["employment_status"] = loadable["employment_status"].str.lower()
    loadable["employment_status"] = loadable["employment_status"].replace(
        {"resigned": "terminated", "separated": "terminated"}
    )
    loadable["base_salary"] = pd.to_numeric(loadable["base_salary"], errors="coerce")

    # Missing managers in this source are represented as NULL in the load.
    source_codes = set(df["employee_code"])
    loadable["manager_code"] = loadable["manager_code"].map(
        lambda code: code if code in source_codes else ""
    )
    loadable = loadable.drop(columns=[
        "_source_row", "_email_valid", "_parsed_hire_date",
        "_parsed_termination_date", "_hire_sort",
    ])
    return loadable.reset_index(drop=True), quarantine.reset_index(drop=True)


def clean_leave_balances(balances: pd.DataFrame):
    """Return valid opening balances plus explicit exclusions; never clamp data."""
    df = balances.copy().reset_index(drop=True)
    df["_source_row"] = df.index + 2
    for column in ("employee_code", "leave_type_code"):
        df[column] = df[column].map(_text)
    for column in ("year", "entitled_days", "carried_over_days", "used_days"):
        df[column] = pd.to_numeric(df[column], errors="coerce")

    excluded = []
    for index, row in df.iterrows():
        reason = None
        if pd.isna(row["employee_code"]) or not row["employee_code"]:
            reason = "missing_employee_code"
        elif pd.isna(row["leave_type_code"]) or not row["leave_type_code"]:
            reason = "missing_leave_type_code"
        elif any(pd.isna(row[column]) for column in (
            "year", "entitled_days", "carried_over_days", "used_days"
        )):
            reason = "non_numeric_balance"
        elif any(row[column] < 0 for column in (
            "entitled_days", "carried_over_days", "used_days"
        )):
            reason = "negative_opening_balance"
        elif row["used_days"] > row["entitled_days"] + row["carried_over_days"]:
            reason = "overused_opening_balance"
        if reason:
            record = row.to_dict()
            record["quarantine_reason"] = reason
            excluded.append(record)

    excluded_indexes = {record["_source_row"] - 2 for record in excluded}
    valid = df.loc[~df.index.isin(excluded_indexes)].copy()
    duplicate_mask = valid.duplicated(
        ["employee_code", "leave_type_code", "year"], keep="first"
    )
    for index, row in valid[duplicate_mask].iterrows():
        record = row.to_dict()
        record["quarantine_reason"] = "duplicate_opening_balance"
        excluded.append(record)
    valid = valid.loc[~duplicate_mask].copy()
    return valid.reset_index(drop=True), pd.DataFrame(excluded).reset_index(drop=True)


def stable_employee_uuid(corporate_email: str) -> str:
    """uuid5 keeps ETL re-runs idempotent even on fresh databases."""
    return str(uuid5(NAMESPACE_DNS, f"hcm:{CORPORATE_EMAIL_DOMAIN}:{corporate_email}"))
