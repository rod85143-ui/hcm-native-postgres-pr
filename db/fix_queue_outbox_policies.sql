-- Add missing RLS policies for job_queue and outbox_events on hcm_platform
DROP POLICY IF EXISTS "job_queue_select_worker" ON public.job_queue;
CREATE POLICY "job_queue_select_worker"
  ON public.job_queue FOR SELECT
  TO hcm_worker
  USING (status = 'pending' AND run_at <= now());

DROP POLICY IF EXISTS "job_queue_update_worker" ON public.job_queue;
CREATE POLICY "job_queue_update_worker"
  ON public.job_queue FOR UPDATE
  TO hcm_worker
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "job_queue_insert_app" ON public.job_queue;
CREATE POLICY "job_queue_insert_app"
  ON public.job_queue FOR INSERT
  TO hcm_app
  WITH CHECK (true);

DROP POLICY IF EXISTS "job_queue_select_readonly" ON public.job_queue;
CREATE POLICY "job_queue_select_readonly"
  ON public.job_queue FOR SELECT
  TO hcm_readonly
  USING (true);

DROP POLICY IF EXISTS "outbox_events_select_worker" ON public.outbox_events;
CREATE POLICY "outbox_events_select_worker"
  ON public.outbox_events FOR SELECT
  TO hcm_worker
  USING (status = 'pending' AND run_at <= now());

DROP POLICY IF EXISTS "outbox_events_update_worker" ON public.outbox_events;
CREATE POLICY "outbox_events_update_worker"
  ON public.outbox_events FOR UPDATE
  TO hcm_worker
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "outbox_events_insert_app" ON public.outbox_events;
CREATE POLICY "outbox_events_insert_app"
  ON public.outbox_events FOR INSERT
  TO hcm_app
  WITH CHECK (true);

DROP POLICY IF EXISTS "outbox_events_select_readonly" ON public.outbox_events;
CREATE POLICY "outbox_events_select_readonly"
  ON public.outbox_events FOR SELECT
  TO hcm_readonly
  USING (true);