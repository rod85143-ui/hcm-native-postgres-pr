# Legacy HR ETL sign-off

The ETL never writes to Postgres unless the source owner has approved the exact
CSV inputs. `--audit-only` is read-only with respect to the database and does
not require approval.

Create `etl_signoff.json` in the selected data directory, or pass its path with
`--signoff-file`. Approval must be a UTF-8 JSON object with this exact shape:

```json
{
  "status": "approved",
  "approved_by": "HR source owner",
  "approved_at": "2026-12-12T10:00:00+05:00",
  "source_sha256": {
    "master_roster.csv": "<64-character lowercase SHA-256>",
    "leave_balances.csv": "<64-character lowercase SHA-256>",
    "locations.csv": "<64-character lowercase SHA-256>",
    "departments.csv": "<64-character lowercase SHA-256>",
    "leave_types.csv": "<64-character lowercase SHA-256>",
    "holidays.csv": "<64-character lowercase SHA-256>"
  }
}
```

Generate each hash from the unmodified source file (for example,
`python -c "import hashlib,pathlib; p=pathlib.Path('master_roster.csv'); print(hashlib.sha256(p.read_bytes()).hexdigest())"`).
The ETL verifies the approval status, signer, ISO-8601 timestamp, and all six
hashes before opening a database connection. Any input change requires renewed
approval.

Invalid corporate-email records, invalid hire dates, and unusable opening
balances are quarantined and written to `outputs/roster_quarantine.csv` and
`outputs/leave_balance_quarantine.csv`. The exception log profiles ambiguous
day/month dates and duplicate national IDs/IBANs; full confidential identifier
values are not written to that log. Quarantined employees referenced as
managers are retained in the roster quarantine with an explicit manager flag;
reports reassigned to NULL are also called out. Leave opening balances are never clamped:
invalid rows are excluded and their raw totals remain visible in the T10
reconciliation report.

The T10 report compares raw source counts and raw balance totals with staging.
It lists each excluded row and never treats parity against a cleaned subset as
proof that the source reconciles.
