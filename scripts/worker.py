"""
HCM Platform — Python Worker Loop
Consumes job_queue and outbox_events using psycopg2.
Runs as a long-running process, claiming jobs with SELECT ... FOR UPDATE SKIP LOCKED.

Job handlers are registered in HANDLERS. Replace with your async workflows:
- accruals: leave balance accrual
- attendance_sync: sync raw punches to attendance_daily
- alerts_slack: send Slack notifications
- alerts_teams: send Teams notifications
- alerts_smtp: send email notifications
"""

import os
import sys
import json
import time
import logging
import traceback
import smtplib
import urllib.request
import urllib.error
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from datetime import datetime, timedelta

import psycopg2
import psycopg2.extras

from scripts.payroll.payslip_pdf import _build_payslip_pdf
from scripts.payroll.bank_csv_exporter import export_bank_csv, save_csv_to_disk

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
log = logging.getLogger("hcm-worker")

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
DATABASE_URL = os.getenv(
    "HCM_DATABASE_URL",
    "postgres://hcm_worker:hcm_worker_change_me@localhost:5432/hcm_platform?sslmode=disable",
)

POLL_INTERVAL = float(os.getenv("WORKER_POLL_INTERVAL", "2.0"))  # seconds
BATCH_LIMIT = int(os.getenv("WORKER_BATCH_LIMIT", "10"))
MAX_ATTEMPTS_DEFAULT = 5
BACKOFF_BASE = 60  # seconds; exponential backoff = base * 2^attempts

# Slack / Teams webhook URLs (per-channel or default)
SLACK_WEBHOOK_URL = os.getenv("SLACK_WEBHOOK_URL", "")
TEAMS_WEBHOOK_URL = os.getenv("TEAMS_WEBHOOK_URL", "")

# SMTP configuration
SMTP_HOST = os.getenv("SMTP_HOST", "localhost")
SMTP_PORT = int(os.getenv("SMTP_PORT", "25"))
SMTP_USERNAME = os.getenv("SMTP_USERNAME", "")
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")
SMTP_USE_TLS = os.getenv("SMTP_USE_TLS", "false").lower() == "true"
SMTP_FROM = os.getenv("SMTP_FROM", "noreply@hcm-platform.local")


def _post_webhook(webhook_url: str, body: dict) -> None:
    """POST a JSON payload to a Slack/Teams webhook URL."""
    data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(
        webhook_url,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            resp.read()
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Webhook POST failed: {exc}") from exc


def _send_smtp(recipient: str, subject: str, body: str) -> None:
    """Send an email via SMTP."""
    msg = MIMEMultipart()
    msg["From"] = SMTP_FROM
    msg["To"] = recipient
    msg["Subject"] = subject
    msg.attach(MIMEText(body, "plain"))

    with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=10) as server:
        if SMTP_USE_TLS:
            server.starttls()
        if SMTP_USERNAME and SMTP_PASSWORD:
            server.login(SMTP_USERNAME, SMTP_PASSWORD)
        server.send_message(msg)


def _build_expense_message(payload: dict) -> str:
    """Build a human-readable expense claim notification message."""
    claim_id = payload.get("claim_id", "unknown")
    employee_id = payload.get("employee_id", "unknown")
    status = payload.get("status", "unknown")
    amount = payload.get("amount", "0.00")
    currency = payload.get("currency", "PKR")
    description = payload.get("description", "")
    previous_status = payload.get("previous_status", "")

    return (
        f"Expense Claim Update\n"
        f"Claim ID: {claim_id}\n"
        f"Employee ID: {employee_id}\n"
        f"Status: {previous_status} → {status}\n"
        f"Amount: {currency} {amount}\n"
        f"Description: {description}"
    )


# ---------------------------------------------------------------------------
# Job Handlers
# ---------------------------------------------------------------------------
# Register your handlers here. Each handler receives (conn, job_id, payload)
# and should commit its own work or raise on failure.


def handler_accruals(conn, job_id, payload):
    """Leave balance accrual handler."""
    employee_id = payload.get("employee_id")
    leave_type_id = payload.get("leave_type_id")
    accrual_month = payload.get("accrual_month")
    log.info("Processing accruals: employee=%s leave_type=%s month=%s",
             employee_id, leave_type_id, accrual_month)
    with conn.cursor() as cur:
        cur.execute(
            """
            INSERT INTO public.leave_accrual_ledger
              (employee_id, leave_type_id, accrual_month, accrued_days, prorated, created_at)
            VALUES (%s, %s, %s, %s, %s, now())
            ON CONFLICT (employee_id, leave_type_id, accrual_month) DO NOTHING
            """,
            (employee_id, leave_type_id, accrual_month, payload.get("accrued_days", 0),
             payload.get("prorated", False)),
        )
    return True


def handler_attendance_sync(conn, job_id, payload):
    """Sync raw punches to attendance_daily handler."""
    employee_id = payload.get("employee_id")
    work_date = payload.get("work_date")
    log.info("Processing attendance sync: employee=%s date=%s", employee_id, work_date)
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT id, first_in, last_out, minutes_worked, status
            FROM public.attendance_daily
            WHERE employee_id = %s AND work_date = %s
            """,
            (employee_id, work_date),
        )
        row = cur.fetchone()
        if row:
            log.info("Attendance record already exists: id=%s", row[0])
        else:
            log.info("Creating attendance record for %s on %s", employee_id, work_date)
    return True


def handler_alerts_slack(conn, job_id, payload):
    """Send Slack notification handler."""
    webhook_url = payload.get("webhook_url") or SLACK_WEBHOOK_URL
    message = payload.get("message")
    if not webhook_url:
        raise ValueError("No Slack webhook URL configured")
    _post_webhook(webhook_url, {"text": message})
    return True


def handler_alerts_teams(conn, job_id, payload):
    """Send Teams notification handler."""
    webhook_url = payload.get("webhook_url") or TEAMS_WEBHOOK_URL
    message = payload.get("message")
    if not webhook_url:
        raise ValueError("No Teams webhook URL configured")
    _post_webhook(webhook_url, {"text": message})
    return True


def handler_alerts_smtp(conn, job_id, payload):
    """Send email notification handler."""
    recipient = payload.get("recipient")
    subject = payload.get("subject")
    body = payload.get("body")
    if not recipient:
        raise ValueError("No SMTP recipient configured")
    _send_smtp(recipient, subject, body)
    return True


# ---------------------------------------------------------------------------
# T28: Payslip PDF generation handler
# ---------------------------------------------------------------------------

PAYSLIP_STORAGE_ROOT = os.getenv(
    "PAYSLIP_STORAGE_ROOT",
    "/var/data/hcm/payroll-payslips",
)

PAYSLIP_PUBLIC_BASE_URL = os.getenv(
    "PAYSLIP_PUBLIC_BASE_URL",
    "https://hcm.premiumbposolutions.com",
)


def _ensure_dir(path: str) -> None:
    """Create directory if it does not exist."""
    import os as _os

    _os.makedirs(path, exist_ok=True)


def _upload_with_retry(
    file_path: str,
    storage_key: str,
    max_attempts: int = 5,
    base_backoff_seconds: int = 30,
) -> str:
    """
    Upload a file to storage with exponential backoff retry.

    For local filesystem storage, this writes the file to disk.
    For cloud storage (S3/Azure), this would use the respective SDK.

    Returns the storage key on success.
    Raises RuntimeError if all attempts are exhausted.
    """
    last_error: str | None = None

    for attempt in range(max_attempts):
        try:
            _ensure_dir(
                __import__("os").path.dirname(
                    __import__("os").path.join(PAYSLIP_STORAGE_ROOT, storage_key)
                )
            )

            # Local filesystem: copy the generated file to the storage root
            import shutil

            dest = __import__("os").path.join(PAYSLIP_STORAGE_ROOT, storage_key)
            shutil.copy2(file_path, dest)

            log.info(
                "Payslip PDF stored: key=%s path=%s attempt=%d",
                storage_key,
                dest,
                attempt + 1,
            )
            return storage_key

        except Exception as exc:  # noqa: BLE001
            last_error = str(exc)
            log.warning(
                "Payslip upload attempt %d/%d failed for key=%s: %s",
                attempt + 1,
                max_attempts,
                storage_key,
                last_error,
            )
            if attempt < max_attempts - 1:
                backoff = base_backoff_seconds * (2**attempt)
                time.sleep(backoff)

    raise RuntimeError(
        f"Failed to store payslip PDF after {max_attempts} attempts: {last_error}"
    )


def handler_generate_payslips(conn, job_id, payload):
    """
    Generate payslip PDFs for all employees in a payroll run.

    Payload: { "run_id": "<uuid>" }

    For each payslip:
      1. Fetch employee details + payslip line_items
      2. Compute YTD totals from prior payslips in the same year
      3. Render branded PDF via ReportLab
      4. Upload to payroll-payslips/{yyyy}/{mm}/{employee_id}.pdf with retry
      5. Save pdf_storage_key back to payslips row (metadata-only update,
         bypassing the immutability trigger via column-level grant)
    """
    run_id = payload.get("run_id")
    if not run_id:
        raise ValueError("generate_payslips job requires 'run_id' in payload")

    log.info("Generating payslips for payroll run: %s", run_id)

    with conn.cursor() as cur:
        # Fetch all payslips for this run with employee details
        cur.execute(
            """
            SELECT
                p.id,
                p.employee_id,
                p.line_items,
                p.gross_pay,
                p.total_deductions,
                p.net_pay,
                e.employee_code,
                e.first_name,
                e.last_name,
                e.work_email,
                e.title,
                d.name AS department_name,
                r.pay_period_from,
                r.pay_period_to,
                r.pay_date
            FROM public.payslips p
            JOIN public.employees e ON e.id = p.employee_id
            LEFT JOIN public.departments d ON d.id = e.department_id
            JOIN public.payroll_runs r ON r.id = p.payroll_run_id
            WHERE p.payroll_run_id = %s
            ORDER BY e.employee_code
            """,
            (run_id,),
        )
        payslips = cur.fetchall()

    if not payslips:
        log.info("No payslips found for run %s, marking job complete", run_id)
        return True

    period_from = payslips[0][13]
    period_to = payslips[0][14]
    pay_date = payslips[0][15]
    year = period_from.year
    month = period_from.month

    generated = 0
    failed = 0

    for row in payslips:
        (
            payslip_id,
            employee_id,
            line_items,
            gross_pay,
            total_deductions,
            net_pay,
            employee_code,
            first_name,
            last_name,
            work_email,
            title,
            department_name,
            _pf,
            _pt,
            _pd,
        ) = row

        employee_name = f"{first_name} {last_name}".strip()

        # --- Compute YTD totals from prior payslips in same year ---
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    coalesce(sum(gross_pay), 0) as ytd_gross,
                    coalesce(sum(total_deductions), 0) as ytd_deductions,
                    coalesce(sum(net_pay), 0) as ytd_net
                FROM public.payslips
                WHERE employee_id = %s
                  AND payroll_run_id <> %s
                  AND EXISTS (
                      SELECT 1 FROM public.payroll_runs r2
                      WHERE r2.id = payslips.payroll_run_id
                        AND extract(year FROM r2.pay_period_from) = %s
                        AND r2.status IN ('locked', 'disbursed')
                  )
                """,
                (employee_id, payslip_id, year),
            )
            ytd_row = cur.fetchone()
            ytd_gross = Decimal(str(ytd_row[0])) if ytd_row else Decimal("0")
            ytd_deductions = Decimal(str(ytd_row[1])) if ytd_row else Decimal("0")
            ytd_net = Decimal(str(ytd_row[2])) if ytd_row else Decimal("0")

        # --- Render PDF ---
        try:
            pdf_bytes = _build_payslip_pdf(
                employee_name=employee_name,
                employee_code=employee_code or "",
                work_email=work_email or "",
                title=title or "",
                department=department_name,
                pay_period_from=period_from,
                pay_period_to=period_to,
                pay_date=pay_date,
                line_items=line_items if isinstance(line_items, dict) else {},
                gross_pay=Decimal(str(gross_pay)),
                total_deductions=Decimal(str(total_deductions)),
                net_pay=Decimal(str(net_pay)),
                ytd_gross=ytd_gross,
                ytd_deductions=ytd_deductions,
                ytd_net=ytd_net,
            )
        except Exception as exc:  # noqa: BLE001
            log.error(
                "Failed to render PDF for employee %s (%s): %s",
                employee_code,
                employee_id,
                exc,
            )
            failed += 1
            continue

        # --- Write PDF to temp file then upload with retry ---
        import tempfile

        storage_key = f"payroll-payslips/{year:04d}/{month:02d}/{employee_id}.pdf"

        try:
            with tempfile.NamedTemporaryFile(
                suffix=".pdf", delete=False
            ) as tmp:
                tmp.write(pdf_bytes)
                tmp_path = tmp.name

            _upload_with_retry(tmp_path, storage_key)

            # --- Save storage key back to payslip row ---
            # Column-level grant allows hcm_worker to update only pdf_storage_key
            with conn.cursor() as cur:
                cur.execute(
                    """
                    UPDATE public.payslips
                    SET pdf_storage_key = %s,
                        updated_at = now()
                    WHERE id = %s
                    """,
                    (storage_key, str(payslip_id)),
                )
            conn.commit()

            generated += 1
            log.info(
                "Payslip generated: employee=%s key=%s",
                employee_code,
                storage_key,
            )

        except Exception as exc:  # noqa: BLE001
            log.error(
                "Failed to store payslip for employee %s (%s): %s",
                employee_code,
                employee_id,
                exc,
            )
            failed += 1
            continue
        finally:
            # Clean up temp file
            try:
                __import__("os").unlink(tmp_path)
            except Exception:
                pass

    log.info(
        "Payslip generation complete for run %s: generated=%d failed=%d",
        run_id,
        generated,
        failed,
    )

    if failed > 0 and generated == 0:
        raise RuntimeError(
            f"All {failed} payslip generations failed for run {run_id}"
        )

    return True


# ---------------------------------------------------------------------------
# T29: Bank CSV export handler
# ---------------------------------------------------------------------------

BANK_CSV_STORAGE_ROOT = os.getenv(
    "BANK_CSV_STORAGE_ROOT",
    "/var/data/hcm/bank-payslips",
)


def handler_export_bank_csv(conn, job_id, payload):
    """
    Generate bank bulk-transfer CSV for a locked payroll run.

    Payload: { "run_id": "<uuid>" }

    Steps:
      1. Call export_bank_csv() which builds CSV with exact-cent checksum
      2. Save CSV to disk at BANK_CSV_STORAGE_ROOT
      3. Log completion
    """
    run_id = payload.get("run_id")
    if not run_id:
        raise ValueError("export_bank_csv job requires 'run_id' in payload")

    log.info("Exporting bank CSV for payroll run: %s", run_id)

    try:
        result = export_bank_csv(conn, run_id)
    except ValueError as exc:
        log.error(
            "Bank CSV export failed for run %s: %s",
            run_id,
            exc,
        )
        raise

    # Save to disk
    storage_path = save_csv_to_disk(
        result["csv_bytes"],
        result["file_name"],
        storage_root=BANK_CSV_STORAGE_ROOT,
    )

    log.info(
        "Bank CSV exported: run=%s rows=%d total=%s path=%s",
        run_id,
        result["row_count"],
        result["total_amount"],
        storage_path,
    )

    return True


HANDLERS = {
    "accruals": handler_accruals,
    "attendance_sync": handler_attendance_sync,
    "alerts_slack": handler_alerts_slack,
    "alerts_teams": handler_alerts_teams,
    "alerts_smtp": handler_alerts_smtp,
    "generate_payslips": handler_generate_payslips,
    "export_bank_csv": handler_export_bank_csv,
}

# ---------------------------------------------------------------------------
# Outbox handlers (for publishing to external systems)
# ---------------------------------------------------------------------------

def outbox_slack(conn, event_id, payload):
    """Dispatch Slack outbox event."""
    message = _build_expense_message(payload)
    webhook_url = payload.get("webhook_url") or SLACK_WEBHOOK_URL
    if not webhook_url:
        raise ValueError("No Slack webhook URL configured")
    _post_webhook(webhook_url, {"text": message})
    return True


def outbox_teams(conn, event_id, payload):
    """Dispatch Teams outbox event."""
    message = _build_expense_message(payload)
    webhook_url = payload.get("webhook_url") or TEAMS_WEBHOOK_URL
    if not webhook_url:
        raise ValueError("No Teams webhook URL configured")
    _post_webhook(webhook_url, {"text": message})
    return True


def outbox_smtp(conn, event_id, payload):
    """Dispatch SMTP outbox event."""
    recipient = payload.get("recipient") or payload.get("employee_email")
    subject = payload.get("subject") or f"Expense Claim {payload.get('status', 'updated')}"
    body = _build_expense_message(payload)
    if not recipient:
        raise ValueError("No SMTP recipient configured")
    _send_smtp(recipient, subject, body)
    return True


OUTBOX_HANDLERS = {
    "slack": outbox_slack,
    "teams": outbox_teams,
    "smtp": outbox_smtp,
}

# ---------------------------------------------------------------------------
# Worker core
# ---------------------------------------------------------------------------

def claim_jobs(conn):
    """Claim a batch of pending jobs due to run, using SKIP LOCKED."""
    with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
        cur.execute(
            """
            SELECT id, job_type, payload, attempts, max_attempts, run_at
            FROM public.job_queue
            WHERE status = 'pending' AND run_at <= now()
            ORDER BY run_at
            FOR UPDATE SKIP LOCKED
            LIMIT %s
            """,
            (BATCH_LIMIT,),
        )
        return cur.fetchall()


def claim_outbox_events(conn):
    """Claim a batch of pending outbox events due to run."""
    with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
        cur.execute(
            """
            SELECT id, event_type, payload, attempts, max_attempts, run_at
            FROM public.outbox_events
            WHERE status = 'pending' AND run_at <= now()
            ORDER BY run_at
            FOR UPDATE SKIP LOCKED
            LIMIT %s
            """,
            (BATCH_LIMIT,),
        )
        return cur.fetchall()


def complete_job(conn, job_id):
    with conn.cursor() as cur:
        cur.execute(
            """
            UPDATE public.job_queue
            SET status = 'completed', updated_at = now()
            WHERE id = %s
            """,
            (job_id,),
        )


def fail_job(conn, job_id, error_msg, attempts, max_attempts):
    new_attempts = attempts + 1
    if new_attempts >= max_attempts:
        status = 'failed'
        run_at = datetime.now()
    else:
        status = 'pending'
        # Exponential backoff: base * 2^attempts seconds
        backoff_seconds = BACKOFF_BASE * (2 ** attempts)
        run_at = datetime.now() + timedelta(seconds=backoff_seconds)
    with conn.cursor() as cur:
        cur.execute(
            """
            UPDATE public.job_queue
            SET status = %s, attempts = %s, run_at = %s, last_error = %s, updated_at = now()
            WHERE id = %s
            """,
            (status, new_attempts, run_at, error_msg[:1000], job_id),
        )


def complete_outbox_event(conn, event_id):
    with conn.cursor() as cur:
        cur.execute(
            """
            UPDATE public.outbox_events
            SET status = 'completed', updated_at = now()
            WHERE id = %s
            """,
            (event_id,),
        )


def fail_outbox_event(conn, event_id, error_msg, attempts, max_attempts):
    new_attempts = attempts + 1
    if new_attempts >= max_attempts:
        status = 'failed'
        run_at = datetime.now()
    else:
        status = 'pending'
        backoff_seconds = BACKOFF_BASE * (2 ** attempts)
        run_at = datetime.now() + timedelta(seconds=backoff_seconds)
    with conn.cursor() as cur:
        cur.execute(
            """
            UPDATE public.outbox_events
            SET status = %s, attempts = %s, run_at = %s, last_error = %s, updated_at = now()
            WHERE id = %s
            """,
            (status, new_attempts, run_at, error_msg[:1000], event_id),
        )


def process_job(conn, job):
    job_type = job["job_type"]
    handler = HANDLERS.get(job_type)
    if handler is None:
        raise ValueError(f"Unknown job_type: {job_type}")

    handler(conn, str(job["id"]), job["payload"] if isinstance(job["payload"], dict)
            else json.loads(job["payload"]))


def process_outbox_event(conn, event):
    event_type = event["event_type"]
    handler = OUTBOX_HANDLERS.get(event_type)
    if handler is None:
        raise ValueError(f"Unknown outbox event_type: {event_type}")

    handler(conn, str(event["id"]), event["payload"] if isinstance(event["payload"], dict)
            else json.loads(event["payload"]))


def set_system_context(conn):
    """Set session context for system worker operations (hr_admin scope)."""
    with conn.cursor() as cur:
        cur.execute("SET LOCAL app.employee_id = '00000000-0000-0000-0000-000000000000'")
        cur.execute("SET LOCAL app.user_role = 'hr_admin'")


def run_worker_loop(conn):
    """Main worker loop: claim, process, complete/fail jobs and outbox events."""
    log.info("Worker loop started. Poll interval: %ss, Batch limit: %d",
             POLL_INTERVAL, BATCH_LIMIT)

    while True:
        try:
            # Process jobs
            jobs = claim_jobs(conn)
            for job in jobs:
                job_id = str(job["id"])
                max_attempts = job["max_attempts"] or MAX_ATTEMPTS_DEFAULT
                try:
                    set_system_context(conn)
                    process_job(conn, job)
                    complete_job(conn, job_id)
                    conn.commit()
                    log.info("Job %s (%s) completed", job_id, job["job_type"])
                except Exception as exc:
                    tb = traceback.format_exc()
                    log.error("Job %s (%s) failed: %s", job_id, job["job_type"], exc)
                    conn.rollback()
                    set_system_context(conn)
                    fail_job(conn, job_id, tb,
                             job["attempts"] or 0, max_attempts)
                    conn.commit()

            # Process outbox events
            events = claim_outbox_events(conn)
            for event in events:
                event_id = str(event["id"])
                max_attempts = event["max_attempts"] or MAX_ATTEMPTS_DEFAULT
                try:
                    set_system_context(conn)
                    process_outbox_event(conn, event)
                    complete_outbox_event(conn, event_id)
                    conn.commit()
                    log.info("Outbox event %s (%s) completed", event_id, event["event_type"])
                except Exception as exc:
                    tb = traceback.format_exc()
                    log.error("Outbox event %s (%s) failed: %s", event_id, event["event_type"], exc)
                    conn.rollback()
                    set_system_context(conn)
                    fail_outbox_event(conn, event_id, tb,
                                      event["attempts"] or 0, max_attempts)
                    conn.commit()

            if not jobs and not events:
                time.sleep(POLL_INTERVAL)

        except KeyboardInterrupt:
            log.info("Worker shutting down...")
            break
        except Exception as exc:
            log.error("Worker loop error: %s", exc)
            try:
                conn.rollback()
            except Exception:
                pass
            time.sleep(POLL_INTERVAL)


def main():
    conn = psycopg2.connect(DATABASE_URL)
    conn.autocommit = False
    try:
        run_worker_loop(conn)
    finally:
        conn.close()


if __name__ == "__main__":
    main()