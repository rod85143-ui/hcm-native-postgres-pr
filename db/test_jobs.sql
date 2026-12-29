-- Insert test accrual job
INSERT INTO public.job_queue (job_type, payload, status, run_at)
VALUES 
  ('accruals', '{"employee_id": "5ce19a2f-950a-52b0-8695-89370ef7c0c3", "leave_type_id": "bbbb0001-0000-4000-8000-000000000001", "accrual_month": "2026-12-01", "accrued_days": 1.5, "prorated": false}', 'pending', now()),
  ('alerts_slack', '{"message": "Test slack alert", "webhook_url": "https://hooks.slack.com/test"}', 'pending', now()),
  ('alerts_teams', '{"message": "Test teams alert", "webhook_url": "https://outlook.office.com/webhook/test"}', 'pending', now()),
  ('alerts_smtp', '{"recipient": "test@example.com", "subject": "Test", "body": "Hello"}', 'pending', now());
SELECT id, job_type, status FROM public.job_queue ORDER BY id;