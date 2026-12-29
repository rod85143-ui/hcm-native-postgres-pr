import sys
sys.path.insert(0, 'scripts')
from worker import claim_jobs, process_job, complete_job, fail_job, set_system_context
import psycopg2

DATABASE_URL = "postgres://hcm_worker:hcm_worker_change_me@localhost:5432/hcm_platform?sslmode=disable"

conn = psycopg2.connect(DATABASE_URL)
conn.autocommit = False

# Claim and process all pending jobs
jobs = claim_jobs(conn)
print("Claimed {} jobs".format(len(jobs)))
for job in jobs:
    job_id = str(job["id"])
    max_attempts = job["max_attempts"] or 5
    try:
        set_system_context(conn)
        process_job(conn, job)
        complete_job(conn, job_id)
        conn.commit()
        print("Job {} ({}) completed".format(job_id, job["job_type"]))
    except Exception as exc:
        conn.rollback()
        set_system_context(conn)
        fail_job(conn, job_id, str(exc), job["attempts"] or 0, max_attempts)
        conn.commit()
        print("Job {} ({}) failed: {}".format(job_id, job["job_type"], exc))

conn.close()
print("Worker test complete")