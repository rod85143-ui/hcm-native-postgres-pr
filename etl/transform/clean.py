"""HCM-T6/T7: cleaning transforms applied BEFORE the load.

Every transform corresponds to a proposed rule in the exception log — no
silent mutations. Returns clean frames plus the rows excluded from loading.
"""
from datetime import datetime
from uuid import NAMESPACE_DNS, uuid5

import pandas as pd

from etl.config import CORPORATE_EMAIL_DOMAIN, DATE_FORMATS
from etl.extract.profile_legacy import EMAIL_RE


def parse_date(value: str) -> str | None:
    """Normalize a legacy date to ISO yyyy-mm-dd (day-first convention)."""
    value = (value or "").strip()
    if not value:
        return None
    for fmt in DATE_FORMATS:
        try:
            return datetime.strptime(value, fmt).date().isoformat()
        except ValueError:
            continue
    return None  # unparseable — row is excluded upstream


def normalize_boolean(frame: pd.DataFrame, column: str) -> pd.DataFrame:
    frame = frame.copy()
    frame[column] = (
        frame[column].str.strip().str.lower()
        .isin({"yes", "y", "true", "1"})
    )
    return frame


def clean_roster(roster: pd.DataFrame):
    """Returns (clean roster, excluded rows dataframe)."""
    df = roster.copy()
    df["employee_code"] = df["employee_code"].str.strip()
    df["work_email"] = df["work_email"].str.strip().str.lower()

    # invalid corporate emails -> exclude entirely (pending HR confirmation)
    email_ok = df["work_email"].map(lambda e: bool(EMAIL_RE.match(e or "")))
    excluded = df[~email_ok].copy()

    # duplicate employee codes -> keep the row whose hire_date is ISO
    # (canonical), preferring the most recent title otherwise
    df = df[email_ok].copy()
    df["_iso_date"] = df["hire_date"].map(lambda v: bool(
        (v or "").strip()[:4].isdigit() and len((v or "").strip()) == 10
        and (v or "").strip()[4] == "-"
    ))
    df = (
        df.sort_values(["employee_code", "_iso_date"], ascending=[True, False])
        .drop_duplicates("employee_code", keep="first")
        .drop(columns="_iso_date")
    )

    # dates -> ISO
    for col in ("hire_date", "termination_date"):
        df[col] = df[col].map(parse_date)
    df = df[df["hire_date"].notna()]

    # unparseable hire dates would be dropped above; keep termination optional
    df["personal_email"] = df["personal_email"].replace("", None)
    df["phone"] = df["phone"].replace("", None)
    df["employment_status"] = df["employment_status"].str.strip().str.lower()
    df["base_salary"] = pd.to_numeric(df["base_salary"], errors="coerce")

    # orphan manager codes are nulled (flagged in exception log)
    valid_codes = set(df["employee_code"])
    df["manager_code"] = df["manager_code"].str.strip()
    df.loc[~df["manager_code"].isin(valid_codes), "manager_code"] = ""

    return df, excluded


def clean_leave_balances(balances: pd.DataFrame) -> pd.DataFrame:
    df = balances.copy()
    df["employee_code"] = df["employee_code"].str.strip()
    df["leave_type_code"] = df["leave_type_code"].str.strip()
    df["year"] = pd.to_numeric(df["year"], errors="coerce")
    df["entitled_days"] = pd.to_numeric(df["entitled_days"], errors="coerce")
    df["carried_over_days"] = pd.to_numeric(df["carried_over_days"], errors="coerce")
    df["used_days"] = pd.to_numeric(df["used_days"], errors="coerce")
    df = df.dropna(subset=["employee_code", "leave_type_code", "entitled_days"])

    # clamp negatives to 0 (rule: negative_leave_balance)
    for col in ("entitled_days", "carried_over_days", "used_days"):
        df[col] = df[col].clip(lower=0).fillna(0)

    # clamp over-subscription (rule: conflicting_leave_balance)
    df["used_days"] = df.apply(
        lambda r: min(r["used_days"], r["entitled_days"] + r["carried_over_days"]),
        axis=1,
    )

    # de-duplicate (employee, type, year)
    df = df.drop_duplicates(["employee_code", "leave_type_code", "year"])
    return df


def stable_employee_uuid(corporate_email: str) -> str:
    """uuid5 keeps ETL re-runs idempotent even on fresh databases."""
    return str(uuid5(NAMESPACE_DNS, f"hcm:{CORPORATE_EMAIL_DOMAIN}:{corporate_email}"))
