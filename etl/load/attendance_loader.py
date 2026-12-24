"""HCM-T14: Idempotent attendance punch loaders.

Loads cleaned attendance punches into ``attendance_raw_punches`` using a
deterministic natural key on (employee_id, punch_timestamp, direction, source)
so re-importing the same file produces 0 new rows and 0 errors.

Follows the same UPSERT pattern as ``etl.load.loaders.Loader``.
"""

from __future__ import annotations

from psycopg2.extras import execute_values

from etl.config import log_json


class AttendanceLoader:
    """Loads attendance punches and daily records idempotently."""

    def __init__(self, conn, logger):
        self.conn = conn
        self.cur = conn.cursor()
        self.logger = logger
        self.stats: dict[str, int] = {}

    # ------------------------------------------------------------------
    # Raw punch loading (idempotent)
    # ------------------------------------------------------------------

    def _log(self, table: str, rows: int):
        self.stats[table] = rows
        log_json(self.logger, "INFO", stage="attendance_load", table=table, rows=rows)

    def load_raw_punches(self, punches, employee_code_to_id: dict[str, str]):
        """UPSERT raw punches keyed by (employee_id, punch_timestamp, direction, source).

        Each punch row must have: employee_code, punch_timestamp, direction, source.
        Optional: terminal_id, device_serial.

        Returns (skipped_unknown_count, punch_id_map) where punch_id_map maps
        (employee_id, punch_timestamp_iso, direction, source) -> raw punch id (uuid str).
        """
        rows = []
        skipped_unknown = 0
        for _, r in punches.iterrows():
            emp_code = (r.get("employee_code") or "").strip()
            emp_id = employee_code_to_id.get(emp_code)
            if not emp_id:
                skipped_unknown += 1
                continue

            ts = (r.get("punch_timestamp") or "").strip()
            direction = (r.get("direction") or "in").strip().lower()
            source = (r.get("source") or "biometric:unknown").strip()
            terminal_id = (r.get("terminal_id") or "").strip() or None
            device_serial = (r.get("device_serial") or "").strip() or None

            rows.append((emp_id, ts, direction, source, terminal_id, device_serial))

        execute_values(
            self.cur,
            """
            insert into public.attendance_raw_punches
              (employee_id, punch_timestamp, direction, source,
               terminal_id, device_serial)
            values %s
            on conflict (employee_id, punch_timestamp, direction, source) do nothing
            """,
            rows,
        )
        self._log("attendance_raw_punches", len(rows))

        # --- Build punch_id_map for traceability ---------------------------
        # Query back all raw punches for the employees we just loaded so we
        # can map (employee_id, timestamp, direction, source) -> id.
        punch_id_map: dict[tuple[str, str, str, str], str] = {}
        if rows:
            emp_ids = list({r[0] for r in rows})
            self.cur.execute(
                """
                SELECT id, employee_id, punch_timestamp, direction, source
                FROM public.attendance_raw_punches
                WHERE employee_id = ANY(%s)
                """,
                (emp_ids,),
            )
            for row in self.cur.fetchall():
                key = (
                    str(row[1]),
                    row[2].isoformat(),
                    row[3],
                    row[4] or "web",
                )
                punch_id_map[key] = str(row[0])

        if skipped_unknown:
            log_json(
                self.logger, "WARNING", stage="attendance_load",
                issue="unknown_employee_code_in_punches", skipped=skipped_unknown,
            )
        return skipped_unknown, punch_id_map

    # ------------------------------------------------------------------
    # Daily record loading (idempotent)
    # ------------------------------------------------------------------

    def upsert_attendance_daily(self, daily_records):
        """UPSERT attendance_daily keyed by (employee_id, work_date)."""
        rows = []
        for r in daily_records:
            rows.append((
                r["employee_id"],
                r["work_date"],
                r.get("first_in"),
                r.get("last_out"),
                r.get("minutes_worked"),
                r.get("status") or "present",
                r.get("exception_flags") or [],
                r.get("source_punch_ids") or [],
            ))

        execute_values(
            self.cur,
            """
            insert into public.attendance_daily
              (employee_id, work_date, first_in, last_out,
               minutes_worked, status, exception_flags, source_punch_ids)
            values %s
            on conflict (employee_id, work_date) do update set
              first_in = excluded.first_in,
              last_out = excluded.last_out,
              minutes_worked = excluded.minutes_worked,
              status = excluded.status,
              exception_flags = excluded.exception_flags,
              source_punch_ids = excluded.source_punch_ids,
              updated_at = now()
            where (attendance_daily.first_in, attendance_daily.last_out,
                   attendance_daily.minutes_worked, attendance_daily.status,
                   attendance_daily.exception_flags,
                   attendance_daily.source_punch_ids)
              is distinct from
                  (excluded.first_in, excluded.last_out,
                   excluded.minutes_worked, excluded.status,
                   excluded.exception_flags,
                   excluded.source_punch_ids)
            """,
            rows,
        )
        self._log("attendance_daily", len(rows))

    # ------------------------------------------------------------------
    # Exception loading (idempotent)
    # ------------------------------------------------------------------

    def upsert_attendance_exceptions(self, exception_records):
        """UPSERT attendance_exceptions keyed by (employee_id, work_date, exception_flag)."""
        rows = []
        for r in exception_records:
            rows.append((
                r["employee_id"],
                r["work_date"],
                r["exception_flag"],
                r.get("description") or "",
                r.get("severity") or "medium",
                r.get("source_punch_ids") or [],
                r.get("resolved", False),
                r.get("resolved_by"),
                r.get("resolved_at"),
            ))

        execute_values(
            self.cur,
            """
            insert into public.attendance_exceptions
              (employee_id, work_date, exception_flag, description,
               severity, source_punch_ids, resolved, resolved_by, resolved_at)
            values %s
            on conflict (employee_id, work_date, exception_flag) do update set
              description = excluded.description,
              severity = excluded.severity,
              source_punch_ids = excluded.source_punch_ids,
              resolved = excluded.resolved,
              resolved_by = excluded.resolved_by,
              resolved_at = excluded.resolved_at,
              updated_at = now()
            """,
            rows,
        )
        self._log("attendance_exceptions", len(rows))
