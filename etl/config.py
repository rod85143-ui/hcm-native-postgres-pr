"""Shared ETL configuration: paths, env, and structured logging."""
import json
import logging
import os
import pathlib
import sys
from datetime import datetime, timezone

import pandas as pd

ETL_ROOT = pathlib.Path(__file__).resolve().parent
PROJECT_ROOT = ETL_ROOT.parent
DATA_DIR = pathlib.Path(
    os.environ.get("HCM_LEGACY_DATA_DIR", ETL_ROOT / "sample_legacy_data")
)
OUTPUT_DIR = pathlib.Path(os.environ.get("HCM_ETL_OUTPUT_DIR", ETL_ROOT / "outputs"))
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

CORPORATE_EMAIL_DOMAIN = os.environ.get(
    "HCM_CORPORATE_EMAIL_DOMAIN", "premiumbposolutions.com"
)

# Deterministic UUIDs for employees: uuid5 keeps re-runs idempotent even when
# the legacy file does not carry stable ids.
HCM_NAMESPACE = "6ba7b810-9dad-41d1-89b5-3d6c7b2a0000"

# Date formats observed in legacy exports. Day-first is the Pakistan convention
# and is tried before month-first; every non-ISO parse is flagged in the
# exception log.
DATE_FORMATS = ["%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%Y/%m/%d"]

TERMINATED_STATUSES = {"terminated", "resigned", "separated"}


def database_url() -> str:
    """Resolve the target Postgres connection string.

    Priority: HCM_DATABASE_URL > DATABASE_URL. On Supabase use the pooled
    connection string (Project Settings → Database → Connection pooling).
    """
    url = os.environ.get("HCM_DATABASE_URL") or os.environ.get("DATABASE_URL")
    if not url:
        raise SystemExit(
            "Set HCM_DATABASE_URL (or DATABASE_URL) to the Supabase Postgres "
            "connection string, e.g. "
            "postgresql://postgres.<ref>:<password>@aws-0-eu-central-1.pooler.supabase.com:6543/postgres"
        )
    return url


class JsonLineLogger(logging.Logger):
    """Structured run log: one JSON object per line, easy to ship/audit."""


def get_run_logger() -> logging.Logger:
    logger = logging.getLogger("hcm_etl")
    logger.setLevel(logging.INFO)
    if not logger.handlers:
        sh = logging.StreamHandler(sys.stdout)
        sh.setFormatter(logging.Formatter("%(levelname)s  %(message)s"))
        logger.addHandler(sh)
        run_id = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        fh = logging.FileHandler(OUTPUT_DIR / f"etl_run_{run_id}.log")
        fh.setFormatter(
            logging.Formatter(
                '{"ts":"%(asctime)s","level":"%(levelname)s","msg":%(message)s}',
                datefmt="%Y-%m-%dT%H:%M:%SZ",
            )
        )
        fh.converter = lambda *a: datetime.now(timezone.utc).timetuple()
        logger.addHandler(fh)
    return logger


def log_json(logger: logging.Logger, level: str, **fields) -> None:
    """Emit a structured, JSON-serializable record to file + stdout."""
    logger.log(getattr(logging, level.upper()), json.dumps(fields, default=str))


def read_csv(name: str, data_dir: pathlib.Path | None = None) -> pd.DataFrame:
    path = (data_dir or DATA_DIR) / name
    if not path.exists():
        raise FileNotFoundError(f"Legacy file missing: {path}")
    frame = pd.read_csv(path, dtype=str, keep_default_na=False)
    return frame
