"""HCM-T7: Idempotent loaders.

Loads in strict referential order:
  locations -> departments -> employees -> employee_confidential
  -> leave_types -> leave_balances -> holidays

Every statement is an UPSERT with a deterministic conflict key
(employee_code / code / natural key), so re-running the full script
immediately produces 0 errors and 0 duplicate records.
"""
import psycopg2
from psycopg2.extras import execute_values

from etl.transform.clean import stable_employee_uuid
from etl.config import log_json

LOAD_ORDER = [
    "locations", "departments", "employees", "employee_confidential",
    "leave_types", "leave_balances", "holidays",
]


class Loader:
    def __init__(self, conn, logger):
        self.conn = conn
        self.cur = conn.cursor()
        self.logger = logger
        self.stats: dict[str, int] = {}

    def _log(self, table: str, rows: int):
        self.stats[table] = rows
        log_json(self.logger, "INFO", stage="load", table=table, rows=rows)

    def load_locations(self, locations):
        rows = [
            (r["location_code"].strip(), r["location_name"].strip(),
             r["city"].strip(), r["country"].strip())
            for _, r in locations.iterrows()
        ]
        execute_values(
            self.cur,
            """
            insert into public.locations (code, name, city, country)
            values %s
            on conflict (code) do update set
              name = excluded.name, city = excluded.city,
              country = excluded.country
            where (locations.name, locations.city, locations.country)
              is distinct from
              (excluded.name, excluded.city, excluded.country)
            """,
            rows,
        )
        self._log("locations", len(rows))

    def load_departments(self, departments, location_codes: dict):
        rows = [
            (r["department_code"].strip(), r["department_name"].strip(),
             location_codes.get(r["location_code"].strip()))
            for _, r in departments.iterrows()
        ]
        # parent links are resolved in a second pass (self-referencing table)
        execute_values(
            self.cur,
            """
            insert into public.departments (code, name, location_id)
            values %s
            on conflict (code) do update set
              name = excluded.name, location_id = excluded.location_id
            where (departments.name, departments.location_id)
              is distinct from (excluded.name, excluded.location_id)
            """,
            rows,
        )
        parents = [
            (r["parent_department_code"].strip(), r["department_code"].strip())
            for _, r in departments.iterrows()
            if (r["parent_department_code"] or "").strip()
        ]
        if parents:
            execute_values(
                self.cur,
                """
                update public.departments d
                   set parent_id = p.id
                from (values %s) as v(parent_code, child_code)
                join public.departments p on p.code = v.parent_code
                where d.code = v.child_code
                  and d.parent_id is distinct from p.id
                """,
                parents,
            )
        self._log("departments", len(rows))

    def load_employees(self, roster, dept_codes: dict, location_codes: dict):
        def nn(value):
            """Return None for NaN/None/empty string, otherwise the value."""
            if not pd_not_null(value):
                return None
            if isinstance(value, str) and not value.strip():
                return None
            return value
        
        rows = []
        for _, r in roster.iterrows():
            rows.append((
                stable_employee_uuid(r["work_email"]),
                r["employee_code"], r["first_name"].strip(), r["last_name"].strip(),
                r["work_email"], nn(r["personal_email"]), nn(r["phone"]),
                r["title"].strip(),
                dept_codes.get((r["department_code"] or "").strip()),
                None,  # manager_id set in second pass
                location_codes.get((r["location_code"] or "").strip()),
                r["employment_status"], nn(r["hire_date"]), nn(r["termination_date"]),
            ))
        execute_values(
            self.cur,
            """
            insert into public.employees
              (id, employee_code, first_name, last_name, work_email,
               personal_email, phone, title, department_id, manager_id,
               location_id, employment_status, hire_date, termination_date)
            values %s
            on conflict (employee_code) do update set
              first_name = excluded.first_name, last_name = excluded.last_name,
              work_email = excluded.work_email, personal_email = excluded.personal_email,
              phone = excluded.phone, title = excluded.title,
              department_id = excluded.department_id,
              location_id = excluded.location_id,
              employment_status = excluded.employment_status,
              hire_date = excluded.hire_date,
              termination_date = excluded.termination_date
            where (employees.first_name, employees.last_name,
                   employees.work_email, employees.personal_email,
                   employees.phone, employees.title, employees.department_id,
                   employees.location_id, employees.employment_status,
                   employees.hire_date, employees.termination_date)
              is distinct from
                  (excluded.first_name, excluded.last_name,
                   excluded.work_email, excluded.personal_email,
                   excluded.phone, excluded.title, excluded.department_id,
                   excluded.location_id, excluded.employment_status,
                   excluded.hire_date, excluded.termination_date)
            """,
            rows,
        )
        # resolve manager links by employee_code (self-referencing FK)
        source_codes = set(roster["employee_code"].astype(str).str.strip())
        mgr_rows = []
        for _, r in roster.iterrows():
            manager_code = (r["manager_code"] or "").strip()
            if manager_code and manager_code not in source_codes:
                log_json(
                    self.logger, "WARNING", stage="load",
                    issue="manager_not_present_in_loadable_source",
                    employee_code=r["employee_code"], manager_code=manager_code,
                    action="manager_id cleared",
                )
                manager_code = ""
            mgr_rows.append((manager_code or None, r["employee_code"].strip()))
        if mgr_rows:
            execute_values(
                self.cur,
                """
                update public.employees e
                   set manager_id = m.id
                from (values %s) as v(manager_code, employee_code)
                left join public.employees m
                  on m.employee_code = v.manager_code
                where e.employee_code = v.employee_code
                  and e.manager_id is distinct from m.id
                """,
                mgr_rows,
            )
        self._log("employees", len(rows))

    def load_employee_confidential(self, roster, employee_ids: dict):
        rows = [
            (employee_ids[r["employee_code"]],
             (r["national_id"] or "").strip() or None,
             (r["bank_iban"] or "").strip() or None,
             r["base_salary"] if pd_not_null(r["base_salary"]) else None)
            for _, r in roster.iterrows()
            if r["employee_code"] in employee_ids
        ]
        execute_values(
            self.cur,
            """
            insert into public.employee_confidential
              (employee_id, national_id, bank_iban, base_salary)
            values %s
            on conflict (employee_id) do update set
              national_id = excluded.national_id,
              bank_iban = excluded.bank_iban,
              base_salary = excluded.base_salary
            where (employee_confidential.national_id,
                   employee_confidential.bank_iban,
                   employee_confidential.base_salary)
              is distinct from
                  (excluded.national_id, excluded.bank_iban,
                   excluded.base_salary)
            """,
            rows,
        )
        self._log("employee_confidential", len(rows))

    def load_leave_types(self, leave_types, is_paid):
        rows = [
            (r["leave_type_code"].strip(), r["leave_type_name"].strip(),
             bool(is_paid.get(r["leave_type_code"].strip(), True)))
            for _, r in leave_types.iterrows()
        ]
        execute_values(
            self.cur,
            """
            insert into public.leave_types (code, name, is_paid)
            values %s
            on conflict (code) do update set
              name = excluded.name, is_paid = excluded.is_paid
            where (leave_types.name, leave_types.is_paid)
              is distinct from (excluded.name, excluded.is_paid)
            """,
            rows,
        )
        self._log("leave_types", len(rows))

    def load_leave_balances(self, balances, employee_ids: dict, leave_type_ids: dict):
        rows = []
        for _, r in balances.iterrows():
            if r["employee_code"] not in employee_ids:
                raise ValueError(
                    f"Opening balance references unloaded employee "
                    f"{r['employee_code']}"
                )
            type_id = leave_type_ids.get(r["leave_type_code"])
            if not type_id:
                raise ValueError(
                    f"Opening balance references unknown leave type "
                    f"{r['leave_type_code']}"
                )
            rows.append((
                employee_ids[r["employee_code"]], type_id,
                int(r["year"]), float(r["entitled_days"]),
                float(r["carried_over_days"]), float(r["used_days"]), 0.0,
            ))
        execute_values(
            self.cur,
            """
            insert into public.leave_balances
              (employee_id, leave_type_id, year, entitled_days,
               carried_over_days, used_days, pending_days)
            values %s
            on conflict (employee_id, leave_type_id, year) do update set
              entitled_days = excluded.entitled_days,
              carried_over_days = excluded.carried_over_days,
              used_days = excluded.used_days,
              pending_days = excluded.pending_days
            where (leave_balances.entitled_days,
                   leave_balances.carried_over_days,
                   leave_balances.used_days, leave_balances.pending_days)
              is distinct from
                  (excluded.entitled_days, excluded.carried_over_days,
                   excluded.used_days, excluded.pending_days)
            """,
            rows,
        )
        self._log("leave_balances", len(rows))

    def load_holidays(self, holidays):
        rows = [
            (r["holiday_name"].strip(), r["holiday_date"].strip(),
             (r["is_optional"] or "").strip().lower() in {"yes", "y", "true", "1"})
            for _, r in holidays.iterrows()
        ]
        execute_values(
            self.cur,
            """
            insert into public.holidays (name, holiday_date, is_optional)
            values %s
            on conflict (holiday_date) do update set
              name = excluded.name, is_optional = excluded.is_optional
            where (holidays.name, holidays.is_optional)
              is distinct from (excluded.name, excluded.is_optional)
            """,
            rows,
        )
        self._log("holidays", len(rows))


def pd_not_null(value) -> bool:
    return value is not None and value == value  # noqa: PLR0124 (NaN check)
