\restrict dbmate

-- Dumped from database version 19.0
-- Dumped by pg_dump version 19.0

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: app; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA app;


--
-- Name: app_role; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.app_role AS ENUM (
    'super_admin',
    'hr_admin',
    'finance_admin',
    'manager',
    'employee'
);


--
-- Name: attendance_adjustment_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.attendance_adjustment_status AS ENUM (
    'pending',
    'approved',
    'rejected'
);


--
-- Name: document_type; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.document_type AS ENUM (
    'contract',
    'id_card',
    'certificate',
    'payslip',
    'other'
);


--
-- Name: employment_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.employment_status AS ENUM (
    'active',
    'probation',
    'on_leave',
    'terminated'
);


--
-- Name: leave_request_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.leave_request_status AS ENUM (
    'pending',
    'approved',
    'rejected',
    'cancelled'
);


--
-- Name: punch_direction; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.punch_direction AS ENUM (
    'in',
    'out'
);


--
-- Name: current_employee_id(); Type: FUNCTION; Schema: app; Owner: -
--

CREATE FUNCTION app.current_employee_id() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$
  select nullif(current_setting('app.employee_id', true), '')::uuid;
$$;


--
-- Name: FUNCTION current_employee_id(); Type: COMMENT; Schema: app; Owner: -
--

COMMENT ON FUNCTION app.current_employee_id() IS 'Returns the current employee_id from session setting app.employee_id (replaces auth.uid()).';


--
-- Name: current_employee_role(); Type: FUNCTION; Schema: app; Owner: -
--

CREATE FUNCTION app.current_employee_role() RETURNS public.app_role
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'app'
    AS $$
  select coalesce(
    nullif(app.current_user_role(), '')::public.app_role,
    (
      select ur.role
      from public.user_roles ur
      where ur.employee_id = app.current_employee_id()
    ),
    'employee'::public.app_role
  );
$$;


--
-- Name: current_user_role(); Type: FUNCTION; Schema: app; Owner: -
--

CREATE FUNCTION app.current_user_role() RETURNS text
    LANGUAGE sql STABLE
    AS $$
  select current_setting('app.user_role', true);
$$;


--
-- Name: FUNCTION current_user_role(); Type: COMMENT; Schema: app; Owner: -
--

COMMENT ON FUNCTION app.current_user_role() IS 'Returns the current user_role from session setting app.user_role (replaces auth.jwt() claims).';


--
-- Name: can_decide_for(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.can_decide_for(target_employee uuid) RETURNS boolean
    LANGUAGE plpgsql
    AS $$
declare
  actor_emp uuid := app.current_employee_id();
begin
  if actor_emp = target_employee then
    return false;
  end if;

  if public.is_hr_admin() or public.is_org_full_access() then
    return true;
  end if;

  return public.is_reporting_line(target_employee);
end;
$$;


--
-- Name: decide_leave_request(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.decide_leave_request(p_request_id uuid, p_decision text) RETURNS void
    LANGUAGE plpgsql
    AS $$
begin
  update public.leave_requests
  set status = p_decision::public.leave_request_status,
      decided_by = app.current_employee_id(),
      decided_at = now()
  where id = p_request_id;
end;
$$;


--
-- Name: guard_employee_protected_columns(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_employee_protected_columns() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public'
    AS $$
declare
  is_privileged boolean;
begin
  if app.current_employee_id() is null then
    return new;
  end if;

  select exists (
    select 1 from public.user_roles ur
    where ur.employee_id = app.current_employee_id()
      and ur.role in ('hr_admin', 'super_admin')
  ) into is_privileged;

  if not is_privileged and (
       new.employee_code     is distinct from old.employee_code
    or new.work_email        is distinct from old.work_email
    or new.first_name        is distinct from old.first_name
    or new.last_name         is distinct from old.last_name
    or new.date_of_birth     is distinct from old.date_of_birth
    or new.title             is distinct from old.title
    or new.department_id     is distinct from old.department_id
    or new.manager_id        is distinct from old.manager_id
    or new.location_id       is distinct from old.location_id
    or new.employment_status is distinct from old.employment_status
    or new.hire_date         is distinct from old.hire_date
    or new.termination_date  is distinct from old.termination_date
  ) then
    raise exception 'HR-0403: protected employee columns may only be changed by hr_admin'
      using errcode = '42501';
  end if;

  return new;
end;
$$;


--
-- Name: is_finance_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_finance_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
  select app.current_employee_role() = 'finance_admin';
$$;


--
-- Name: is_hr_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_hr_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
  select app.current_employee_role() in ('hr_admin', 'super_admin');
$$;


--
-- Name: is_org_full_access(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_org_full_access() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
  select app.current_employee_role() = 'super_admin';
$$;


--
-- Name: is_reporting_line(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_reporting_line(target_employee uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public'
    AS $$
declare
  session_emp uuid := app.current_employee_id();
begin
  if session_emp is null then
    return false;
  end if;

  if public.is_hr_admin() then
    return true;
  end if;

  if session_emp = target_employee then
    return true;
  end if;

  return exists (
    with recursive chain as (
      select id from public.employees where id = session_emp
      union all
      select e.id
      from public.employees e
      join chain c on e.manager_id = c.id
    )
    select 1
    from chain
    where id = target_employee
  );
end;
$$;


--
-- Name: log_row_changes(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.log_row_changes() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_old jsonb;
  v_new jsonb;
  v_id  text;
begin
  v_old := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;

  if tg_table_name = 'employee_confidential' then
    v_old := v_old - 'national_id' - 'bank_iban' - 'base_salary';
    v_new := v_new - 'national_id' - 'bank_iban' - 'base_salary';
  end if;

  if v_new is not null then
    v_id := coalesce(v_new ->> 'id', v_new ->> 'employee_id');
  else
    v_id := coalesce(v_old ->> 'id', v_old ->> 'employee_id');
  end if;

  insert into public.audit_logs (table_name, record_id, action, old_data, new_data, changed_by)
  values (tg_table_name, coalesce(v_id, '<no-pk>'), tg_op, v_old, v_new, app.current_employee_id());

  return null;
end;
$$;


--
-- Name: set_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;


--
-- Name: submit_leave_request(uuid, date, date, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.submit_leave_request(p_leave_type_id uuid, p_start_date date, p_end_date date, p_reason text) RETURNS uuid
    LANGUAGE plpgsql
    AS $$
declare
  v_request_id uuid;
  v_days numeric(4,1);
begin
  v_days := (p_end_date - p_start_date + 1)::numeric(4,1);
  insert into public.leave_requests (employee_id, leave_type_id, start_date, end_date, days_requested, reason, status)
  values (app.current_employee_id(), p_leave_type_id, p_start_date, p_end_date, v_days, p_reason, 'pending')
  returning id into v_request_id;
  return v_request_id;
end;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: attendance_adjustments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attendance_adjustments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    employee_id uuid NOT NULL,
    work_date date NOT NULL,
    current_status text,
    requested_status text NOT NULL,
    requested_first_in time without time zone,
    requested_last_out time without time zone,
    requested_minutes_worked integer,
    reason text NOT NULL,
    status public.attendance_adjustment_status DEFAULT 'pending'::public.attendance_adjustment_status NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT attendance_adjustments_requested_minutes_worked_check CHECK (((requested_minutes_worked IS NULL) OR (requested_minutes_worked >= 0)))
);


--
-- Name: attendance_daily; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attendance_daily (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    employee_id uuid NOT NULL,
    work_date date NOT NULL,
    first_in time without time zone,
    last_out time without time zone,
    minutes_worked integer,
    status text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT attendance_daily_minutes_worked_check CHECK (((minutes_worked IS NULL) OR (minutes_worked >= 0)))
);


--
-- Name: attendance_raw_punches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attendance_raw_punches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    employee_id uuid NOT NULL,
    punch_timestamp timestamp with time zone NOT NULL,
    direction public.punch_direction DEFAULT 'in'::public.punch_direction NOT NULL,
    source text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    table_name text NOT NULL,
    record_id text NOT NULL,
    action text NOT NULL,
    old_data jsonb,
    new_data jsonb,
    changed_by uuid,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT audit_logs_action_check CHECK ((action = ANY (ARRAY['INSERT'::text, 'UPDATE'::text, 'DELETE'::text])))
);

ALTER TABLE ONLY public.audit_logs FORCE ROW LEVEL SECURITY;


--
-- Name: departments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.departments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    parent_id uuid,
    location_id uuid,
    head_employee_id uuid,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: employees; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.employees (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    employee_code text NOT NULL,
    first_name text NOT NULL,
    last_name text NOT NULL,
    work_email text NOT NULL,
    personal_email text,
    phone text,
    title text NOT NULL,
    department_id uuid,
    manager_id uuid,
    location_id uuid,
    employment_status public.employment_status DEFAULT 'active'::public.employment_status NOT NULL,
    hire_date date NOT NULL,
    termination_date date,
    date_of_birth date,
    avatar_url text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT employees_termination_check CHECK (((termination_date IS NULL) OR (termination_date >= hire_date)))
);


--
-- Name: locations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.locations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    city text NOT NULL,
    country text DEFAULT 'Pakistan'::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: directory_profiles; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.directory_profiles WITH (security_invoker='false', security_barrier='true') AS
 SELECT e.id,
    e.employee_code,
    ((e.first_name || ' '::text) || e.last_name) AS full_name,
    e.title,
    d.name AS department,
    e.department_id,
    (((l.city || ' ('::text) || l.code) || ')'::text) AS location,
    ((m.first_name || ' '::text) || m.last_name) AS manager_name,
    e.manager_id,
    e.work_email,
    e.avatar_url,
    e.employment_status
   FROM (((public.employees e
     LEFT JOIN public.departments d ON ((d.id = e.department_id)))
     LEFT JOIN public.locations l ON ((l.id = e.location_id)))
     LEFT JOIN public.employees m ON ((m.id = e.manager_id)))
  WHERE ((e.employment_status <> 'terminated'::public.employment_status) AND (app.current_employee_id() IS NOT NULL));


--
-- Name: employee_confidential; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.employee_confidential (
    employee_id uuid NOT NULL,
    national_id text,
    bank_iban text,
    base_salary numeric(12,2),
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: employee_documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.employee_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    employee_id uuid NOT NULL,
    document_type public.document_type DEFAULT 'other'::public.document_type NOT NULL,
    file_name text NOT NULL,
    storage_path text NOT NULL,
    mime_type text DEFAULT 'application/pdf'::text NOT NULL,
    size_bytes bigint DEFAULT 0 NOT NULL,
    uploaded_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: holidays; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.holidays (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    holiday_date date NOT NULL,
    is_optional boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: job_queue; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.job_queue (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_type text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    max_attempts integer DEFAULT 5 NOT NULL,
    run_at timestamp with time zone DEFAULT now() NOT NULL,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT job_queue_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'completed'::text, 'failed'::text])))
);


--
-- Name: TABLE job_queue; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.job_queue IS 'Durable task queue for async workers. Workers claim rows with SELECT ... FOR UPDATE SKIP LOCKED.';


--
-- Name: leave_accrual_ledger; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leave_accrual_ledger (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    employee_id uuid NOT NULL,
    leave_type_id uuid NOT NULL,
    accrual_month date NOT NULL,
    accrued_days numeric(5,1) NOT NULL,
    prorated boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT leave_accrual_ledger_accrued_days_check CHECK ((accrued_days >= (0)::numeric))
);


--
-- Name: leave_balances; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leave_balances (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    employee_id uuid NOT NULL,
    leave_type_id uuid NOT NULL,
    year integer DEFAULT EXTRACT(year FROM now()) NOT NULL,
    entitled_days numeric(5,1) DEFAULT 0 NOT NULL,
    carried_over_days numeric(5,1) DEFAULT 0 NOT NULL,
    used_days numeric(5,1) DEFAULT 0 NOT NULL,
    pending_days numeric(5,1) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT leave_balances_carried_over_days_check CHECK ((carried_over_days >= (0)::numeric)),
    CONSTRAINT leave_balances_entitled_days_check CHECK ((entitled_days >= (0)::numeric)),
    CONSTRAINT leave_balances_overuse_check CHECK ((used_days <= (entitled_days + carried_over_days))),
    CONSTRAINT leave_balances_pending_days_check CHECK ((pending_days >= (0)::numeric)),
    CONSTRAINT leave_balances_used_days_check CHECK ((used_days >= (0)::numeric))
);


--
-- Name: leave_policies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leave_policies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    leave_type_id uuid NOT NULL,
    department_id uuid,
    annual_entitlement_days numeric(5,1) NOT NULL,
    max_carryover_days numeric(5,1) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT leave_policies_annual_entitlement_days_check CHECK ((annual_entitlement_days >= (0)::numeric)),
    CONSTRAINT leave_policies_max_carryover_days_check CHECK ((max_carryover_days >= (0)::numeric))
);


--
-- Name: leave_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leave_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    employee_id uuid NOT NULL,
    leave_type_id uuid NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    days_requested numeric(4,1) NOT NULL,
    status public.leave_request_status DEFAULT 'pending'::public.leave_request_status NOT NULL,
    reason text,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT leave_requests_days_requested_check CHECK ((days_requested > (0)::numeric)),
    CONSTRAINT leave_requests_range_check CHECK ((end_date >= start_date))
);


--
-- Name: leave_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leave_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    key text NOT NULL,
    value text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: leave_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.leave_types (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    is_paid boolean DEFAULT true NOT NULL,
    accrual_rate_days_per_month numeric(4,2) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: notification_delivery; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_delivery (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    notification_log_id uuid NOT NULL,
    recipient_email text NOT NULL,
    resend_message_id text,
    status text NOT NULL,
    template_type text NOT NULL,
    sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: notification_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_type text NOT NULL,
    source_event_id text NOT NULL,
    source_event_table text NOT NULL,
    recipient_email text NOT NULL,
    recipient_role text NOT NULL,
    template_type text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    retry_count integer DEFAULT 0 NOT NULL,
    max_retries integer DEFAULT 3 NOT NULL,
    next_retry_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    employee_id uuid NOT NULL,
    title text NOT NULL,
    message text NOT NULL,
    category text NOT NULL,
    dedup_key text NOT NULL,
    is_read boolean DEFAULT false NOT NULL,
    expires_at timestamp with time zone,
    source_table text,
    source_record_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: outbox_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.outbox_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    event_type text NOT NULL,
    aggregate_id uuid NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    max_attempts integer DEFAULT 5 NOT NULL,
    run_at timestamp with time zone DEFAULT now() NOT NULL,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT outbox_events_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'completed'::text, 'failed'::text])))
);


--
-- Name: TABLE outbox_events; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.outbox_events IS 'Outbox event log for reliable external message publishing (Slack, Teams, SMTP, etc.).';


--
-- Name: schema_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schema_migrations (
    version character varying NOT NULL
);


--
-- Name: user_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    employee_id uuid NOT NULL,
    role public.app_role DEFAULT 'employee'::public.app_role NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: attendance_adjustments attendance_adjustments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_adjustments
    ADD CONSTRAINT attendance_adjustments_pkey PRIMARY KEY (id);


--
-- Name: attendance_daily attendance_daily_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_daily
    ADD CONSTRAINT attendance_daily_pkey PRIMARY KEY (id);


--
-- Name: attendance_daily attendance_daily_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_daily
    ADD CONSTRAINT attendance_daily_unique UNIQUE (employee_id, work_date);


--
-- Name: attendance_raw_punches attendance_raw_punches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_raw_punches
    ADD CONSTRAINT attendance_raw_punches_pkey PRIMARY KEY (id);


--
-- Name: audit_logs audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_logs
    ADD CONSTRAINT audit_logs_pkey PRIMARY KEY (id);


--
-- Name: departments departments_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.departments
    ADD CONSTRAINT departments_code_key UNIQUE (code);


--
-- Name: departments departments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.departments
    ADD CONSTRAINT departments_pkey PRIMARY KEY (id);


--
-- Name: employee_confidential employee_confidential_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_confidential
    ADD CONSTRAINT employee_confidential_pkey PRIMARY KEY (employee_id);


--
-- Name: employee_documents employee_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_documents
    ADD CONSTRAINT employee_documents_pkey PRIMARY KEY (id);


--
-- Name: employees employees_employee_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employees
    ADD CONSTRAINT employees_employee_code_key UNIQUE (employee_code);


--
-- Name: employees employees_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employees
    ADD CONSTRAINT employees_pkey PRIMARY KEY (id);


--
-- Name: employees employees_work_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employees
    ADD CONSTRAINT employees_work_email_key UNIQUE (work_email);


--
-- Name: holidays holidays_holiday_date_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.holidays
    ADD CONSTRAINT holidays_holiday_date_key UNIQUE (holiday_date);


--
-- Name: holidays holidays_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.holidays
    ADD CONSTRAINT holidays_pkey PRIMARY KEY (id);


--
-- Name: job_queue job_queue_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_queue
    ADD CONSTRAINT job_queue_pkey PRIMARY KEY (id);


--
-- Name: leave_accrual_ledger leave_accrual_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_accrual_ledger
    ADD CONSTRAINT leave_accrual_ledger_pkey PRIMARY KEY (id);


--
-- Name: leave_accrual_ledger leave_accrual_ledger_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_accrual_ledger
    ADD CONSTRAINT leave_accrual_ledger_unique UNIQUE (employee_id, leave_type_id, accrual_month);


--
-- Name: leave_balances leave_balances_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_balances
    ADD CONSTRAINT leave_balances_pkey PRIMARY KEY (id);


--
-- Name: leave_balances leave_balances_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_balances
    ADD CONSTRAINT leave_balances_unique UNIQUE (employee_id, leave_type_id, year);


--
-- Name: leave_policies leave_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_policies
    ADD CONSTRAINT leave_policies_pkey PRIMARY KEY (id);


--
-- Name: leave_policies leave_policies_scope; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_policies
    ADD CONSTRAINT leave_policies_scope UNIQUE (leave_type_id, department_id);


--
-- Name: leave_requests leave_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_requests
    ADD CONSTRAINT leave_requests_pkey PRIMARY KEY (id);


--
-- Name: leave_settings leave_settings_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_settings
    ADD CONSTRAINT leave_settings_key_key UNIQUE (key);


--
-- Name: leave_settings leave_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_settings
    ADD CONSTRAINT leave_settings_pkey PRIMARY KEY (id);


--
-- Name: leave_types leave_types_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_types
    ADD CONSTRAINT leave_types_code_key UNIQUE (code);


--
-- Name: leave_types leave_types_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_types
    ADD CONSTRAINT leave_types_pkey PRIMARY KEY (id);


--
-- Name: locations locations_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.locations
    ADD CONSTRAINT locations_code_key UNIQUE (code);


--
-- Name: locations locations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.locations
    ADD CONSTRAINT locations_pkey PRIMARY KEY (id);


--
-- Name: notification_delivery notification_delivery_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_delivery
    ADD CONSTRAINT notification_delivery_pkey PRIMARY KEY (id);


--
-- Name: notification_delivery notification_delivery_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_delivery
    ADD CONSTRAINT notification_delivery_unique UNIQUE (notification_log_id);


--
-- Name: notification_log notification_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_log
    ADD CONSTRAINT notification_log_pkey PRIMARY KEY (id);


--
-- Name: notification_log notification_log_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_log
    ADD CONSTRAINT notification_log_unique UNIQUE (event_type, source_event_id);


--
-- Name: notifications notifications_dedup_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_dedup_unique UNIQUE (employee_id, dedup_key);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: outbox_events outbox_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.outbox_events
    ADD CONSTRAINT outbox_events_pkey PRIMARY KEY (id);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (version);


--
-- Name: user_roles user_roles_employee_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_employee_id_key UNIQUE (employee_id);


--
-- Name: user_roles user_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_pkey PRIMARY KEY (id);


--
-- Name: attendance_adjustments_one_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX attendance_adjustments_one_pending ON public.attendance_adjustments USING btree (employee_id, work_date) WHERE (status = 'pending'::public.attendance_adjustment_status);


--
-- Name: idx_attendance_daily_employee; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_attendance_daily_employee ON public.attendance_daily USING btree (employee_id, work_date);


--
-- Name: idx_audit_logs_changed_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_logs_changed_at ON public.audit_logs USING btree (changed_at DESC);


--
-- Name: idx_audit_logs_table_record; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_logs_table_record ON public.audit_logs USING btree (table_name, record_id, changed_at DESC);


--
-- Name: idx_documents_employee; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_documents_employee ON public.employee_documents USING btree (employee_id);


--
-- Name: idx_employees_department; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_employees_department ON public.employees USING btree (department_id);


--
-- Name: idx_employees_first_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_employees_first_name ON public.employees USING btree (first_name);


--
-- Name: idx_employees_last_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_employees_last_name ON public.employees USING btree (last_name);


--
-- Name: idx_employees_manager_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_employees_manager_id ON public.employees USING btree (manager_id);


--
-- Name: idx_employees_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_employees_status ON public.employees USING btree (employment_status);


--
-- Name: idx_employees_work_email; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_employees_work_email ON public.employees USING btree (work_email);


--
-- Name: idx_job_queue_failed; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_job_queue_failed ON public.job_queue USING btree (status, job_type) WHERE (status = 'failed'::text);


--
-- Name: idx_job_queue_pending_run_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_job_queue_pending_run_at ON public.job_queue USING btree (status, run_at) WHERE (status = 'pending'::text);


--
-- Name: idx_leave_balances_employee; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_leave_balances_employee ON public.leave_balances USING btree (employee_id);


--
-- Name: idx_leave_balances_year; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_leave_balances_year ON public.leave_balances USING btree (year);


--
-- Name: idx_leave_requests_employee; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_leave_requests_employee ON public.leave_requests USING btree (employee_id);


--
-- Name: idx_leave_requests_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_leave_requests_status ON public.leave_requests USING btree (status);


--
-- Name: idx_notification_log_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notification_log_created_idx ON public.notification_log USING btree (created_at DESC);


--
-- Name: idx_notifications_employee_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_employee_created_idx ON public.notifications USING btree (employee_id, created_at DESC);


--
-- Name: idx_notifications_employee_unread_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_employee_unread_idx ON public.notifications USING btree (employee_id, is_read) WHERE (is_read = false);


--
-- Name: idx_outbox_events_completed; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_outbox_events_completed ON public.outbox_events USING btree (status, created_at DESC) WHERE (status = 'completed'::text);


--
-- Name: idx_outbox_events_pending_run_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_outbox_events_pending_run_at ON public.outbox_events USING btree (status, run_at) WHERE (status = 'pending'::text);


--
-- Name: idx_punches_employee_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_punches_employee_time ON public.attendance_raw_punches USING btree (employee_id, punch_timestamp);


--
-- Name: leave_accrual_ledger_employee_month_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_accrual_ledger_employee_month_idx ON public.leave_accrual_ledger USING btree (employee_id, accrual_month);


--
-- Name: leave_accrual_ledger_month_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX leave_accrual_ledger_month_idx ON public.leave_accrual_ledger USING btree (accrual_month);


--
-- Name: attendance_adjustments trg_attendance_adjustments_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_attendance_adjustments_set_updated_at BEFORE UPDATE ON public.attendance_adjustments FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: attendance_daily trg_attendance_daily_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_attendance_daily_set_updated_at BEFORE UPDATE ON public.attendance_daily FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: attendance_adjustments trg_audit_attendance_adjustments; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_audit_attendance_adjustments AFTER INSERT OR DELETE OR UPDATE ON public.attendance_adjustments FOR EACH ROW EXECUTE FUNCTION public.log_row_changes();


--
-- Name: departments trg_departments_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_departments_set_updated_at BEFORE UPDATE ON public.departments FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: employee_confidential trg_employee_confidential_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_employee_confidential_set_updated_at BEFORE UPDATE ON public.employee_confidential FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: employees trg_employees_guard_columns; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_employees_guard_columns BEFORE UPDATE ON public.employees FOR EACH ROW EXECUTE FUNCTION public.guard_employee_protected_columns();


--
-- Name: employees trg_employees_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_employees_set_updated_at BEFORE UPDATE ON public.employees FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: job_queue trg_job_queue_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_job_queue_set_updated_at BEFORE UPDATE ON public.job_queue FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: leave_balances trg_leave_balances_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_leave_balances_set_updated_at BEFORE UPDATE ON public.leave_balances FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: leave_policies trg_leave_policies_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_leave_policies_set_updated_at BEFORE UPDATE ON public.leave_policies FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: leave_requests trg_leave_requests_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_leave_requests_set_updated_at BEFORE UPDATE ON public.leave_requests FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: leave_settings trg_leave_settings_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_leave_settings_set_updated_at BEFORE UPDATE ON public.leave_settings FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: leave_types trg_leave_types_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_leave_types_set_updated_at BEFORE UPDATE ON public.leave_types FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: locations trg_locations_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_locations_set_updated_at BEFORE UPDATE ON public.locations FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: notification_delivery trg_notification_delivery_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_notification_delivery_set_updated_at BEFORE UPDATE ON public.notification_delivery FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: notification_log trg_notification_log_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_notification_log_set_updated_at BEFORE UPDATE ON public.notification_log FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: notifications trg_notifications_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_notifications_set_updated_at BEFORE UPDATE ON public.notifications FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: outbox_events trg_outbox_events_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_outbox_events_set_updated_at BEFORE UPDATE ON public.outbox_events FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: user_roles trg_user_roles_set_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_user_roles_set_updated_at BEFORE UPDATE ON public.user_roles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: attendance_adjustments attendance_adjustments_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_adjustments
    ADD CONSTRAINT attendance_adjustments_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: attendance_adjustments attendance_adjustments_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_adjustments
    ADD CONSTRAINT attendance_adjustments_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: attendance_daily attendance_daily_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_daily
    ADD CONSTRAINT attendance_daily_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: attendance_raw_punches attendance_raw_punches_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_raw_punches
    ADD CONSTRAINT attendance_raw_punches_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: departments departments_head_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.departments
    ADD CONSTRAINT departments_head_employee_id_fkey FOREIGN KEY (head_employee_id) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: departments departments_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.departments
    ADD CONSTRAINT departments_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE SET NULL;


--
-- Name: departments departments_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.departments
    ADD CONSTRAINT departments_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.departments(id) ON DELETE SET NULL;


--
-- Name: employee_confidential employee_confidential_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_confidential
    ADD CONSTRAINT employee_confidential_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: employee_documents employee_documents_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_documents
    ADD CONSTRAINT employee_documents_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: employee_documents employee_documents_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employee_documents
    ADD CONSTRAINT employee_documents_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: employees employees_department_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employees
    ADD CONSTRAINT employees_department_id_fkey FOREIGN KEY (department_id) REFERENCES public.departments(id) ON DELETE SET NULL;


--
-- Name: employees employees_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employees
    ADD CONSTRAINT employees_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE SET NULL;


--
-- Name: employees employees_manager_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.employees
    ADD CONSTRAINT employees_manager_id_fkey FOREIGN KEY (manager_id) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: leave_accrual_ledger leave_accrual_ledger_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_accrual_ledger
    ADD CONSTRAINT leave_accrual_ledger_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: leave_accrual_ledger leave_accrual_ledger_leave_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_accrual_ledger
    ADD CONSTRAINT leave_accrual_ledger_leave_type_id_fkey FOREIGN KEY (leave_type_id) REFERENCES public.leave_types(id) ON DELETE CASCADE;


--
-- Name: leave_balances leave_balances_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_balances
    ADD CONSTRAINT leave_balances_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: leave_balances leave_balances_leave_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_balances
    ADD CONSTRAINT leave_balances_leave_type_id_fkey FOREIGN KEY (leave_type_id) REFERENCES public.leave_types(id) ON DELETE CASCADE;


--
-- Name: leave_policies leave_policies_department_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_policies
    ADD CONSTRAINT leave_policies_department_id_fkey FOREIGN KEY (department_id) REFERENCES public.departments(id) ON DELETE CASCADE;


--
-- Name: leave_policies leave_policies_leave_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_policies
    ADD CONSTRAINT leave_policies_leave_type_id_fkey FOREIGN KEY (leave_type_id) REFERENCES public.leave_types(id) ON DELETE CASCADE;


--
-- Name: leave_requests leave_requests_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_requests
    ADD CONSTRAINT leave_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.employees(id) ON DELETE SET NULL;


--
-- Name: leave_requests leave_requests_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_requests
    ADD CONSTRAINT leave_requests_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: leave_requests leave_requests_leave_type_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.leave_requests
    ADD CONSTRAINT leave_requests_leave_type_id_fkey FOREIGN KEY (leave_type_id) REFERENCES public.leave_types(id) ON DELETE RESTRICT;


--
-- Name: notification_delivery notification_delivery_notification_log_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_delivery
    ADD CONSTRAINT notification_delivery_notification_log_id_fkey FOREIGN KEY (notification_log_id) REFERENCES public.notification_log(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: user_roles user_roles_employee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_employee_id_fkey FOREIGN KEY (employee_id) REFERENCES public.employees(id) ON DELETE CASCADE;


--
-- Name: attendance_adjustments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.attendance_adjustments ENABLE ROW LEVEL SECURITY;

--
-- Name: attendance_adjustments attendance_adjustments_delete_hr_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY attendance_adjustments_delete_hr_admin ON public.attendance_adjustments FOR DELETE TO authenticated USING (public.is_hr_admin());


--
-- Name: attendance_adjustments attendance_adjustments_insert_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY attendance_adjustments_insert_self ON public.attendance_adjustments FOR INSERT TO authenticated WITH CHECK ((employee_id = app.current_employee_id()));


--
-- Name: attendance_adjustments attendance_adjustments_select_scoped; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY attendance_adjustments_select_scoped ON public.attendance_adjustments FOR SELECT TO authenticated USING (public.is_reporting_line(employee_id));


--
-- Name: attendance_adjustments attendance_adjustments_update_decider; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY attendance_adjustments_update_decider ON public.attendance_adjustments FOR UPDATE TO authenticated USING ((public.is_hr_admin() OR (public.is_reporting_line(employee_id) AND (employee_id <> app.current_employee_id())))) WITH CHECK ((public.is_hr_admin() OR (public.is_reporting_line(employee_id) AND (employee_id <> app.current_employee_id()))));


--
-- Name: attendance_daily; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.attendance_daily ENABLE ROW LEVEL SECURITY;

--
-- Name: attendance_daily attendance_daily_select_scoped; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY attendance_daily_select_scoped ON public.attendance_daily FOR SELECT TO authenticated USING (public.is_reporting_line(employee_id));


--
-- Name: attendance_daily attendance_daily_write_hr_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY attendance_daily_write_hr_admin ON public.attendance_daily TO authenticated USING (public.is_hr_admin()) WITH CHECK (public.is_hr_admin());


--
-- Name: attendance_raw_punches; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.attendance_raw_punches ENABLE ROW LEVEL SECURITY;

--
-- Name: audit_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: audit_logs audit_logs_select_hr_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY audit_logs_select_hr_admin ON public.audit_logs FOR SELECT TO authenticated USING ((app.current_employee_role() = ANY (ARRAY['hr_admin'::public.app_role, 'super_admin'::public.app_role])));


--
-- Name: employee_confidential confidential_select_hr_finance_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY confidential_select_hr_finance_self ON public.employee_confidential FOR SELECT TO authenticated USING ((public.is_hr_admin() OR public.is_finance_admin() OR (employee_id = app.current_employee_id())));


--
-- Name: employee_confidential confidential_write_hr_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY confidential_write_hr_admin ON public.employee_confidential TO authenticated USING (public.is_hr_admin()) WITH CHECK (public.is_hr_admin());


--
-- Name: departments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;

--
-- Name: departments departments_select_authenticated; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY departments_select_authenticated ON public.departments FOR SELECT TO authenticated USING (true);


--
-- Name: departments departments_write_hr_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY departments_write_hr_admin ON public.departments TO authenticated USING (public.is_hr_admin()) WITH CHECK (public.is_hr_admin());


--
-- Name: employee_documents documents_delete_hr_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY documents_delete_hr_admin ON public.employee_documents FOR DELETE TO authenticated USING (public.is_hr_admin());


--
-- Name: employee_documents documents_insert_owner_or_hr; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY documents_insert_owner_or_hr ON public.employee_documents FOR INSERT TO authenticated WITH CHECK ((public.is_hr_admin() OR (employee_id = app.current_employee_id())));


--
-- Name: employee_documents documents_select_owner_or_hr; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY documents_select_owner_or_hr ON public.employee_documents FOR SELECT TO authenticated USING ((public.is_hr_admin() OR (employee_id = app.current_employee_id())));


--
-- Name: employee_confidential; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.employee_confidential ENABLE ROW LEVEL SECURITY;

--
-- Name: employee_documents; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.employee_documents ENABLE ROW LEVEL SECURITY;

--
-- Name: employees; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;

--
-- Name: employees employees_delete_hr_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY employees_delete_hr_admin ON public.employees FOR DELETE TO authenticated USING (public.is_hr_admin());


--
-- Name: employees employees_insert_hr_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY employees_insert_hr_admin ON public.employees FOR INSERT TO authenticated WITH CHECK (public.is_hr_admin());


--
-- Name: employees employees_select_authenticated; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY employees_select_authenticated ON public.employees FOR SELECT TO authenticated USING ((public.is_reporting_line(id) OR public.is_hr_admin() OR public.is_finance_admin()));


--
-- Name: employees employees_update_hr_admin_or_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY employees_update_hr_admin_or_self ON public.employees FOR UPDATE TO authenticated USING ((public.is_hr_admin() OR (id = app.current_employee_id()))) WITH CHECK ((public.is_hr_admin() OR (id = app.current_employee_id())));


--
-- Name: holidays; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.holidays ENABLE ROW LEVEL SECURITY;

--
-- Name: holidays holidays_select_authenticated; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY holidays_select_authenticated ON public.holidays FOR SELECT TO authenticated USING (true);


--
-- Name: holidays holidays_write_hr_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY holidays_write_hr_admin ON public.holidays TO authenticated USING (public.is_hr_admin()) WITH CHECK (public.is_hr_admin());


--
-- Name: job_queue; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.job_queue ENABLE ROW LEVEL SECURITY;

--
-- Name: job_queue job_queue_insert_app; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY job_queue_insert_app ON public.job_queue FOR INSERT TO hcm_app WITH CHECK (true);


--
-- Name: job_queue job_queue_select_readonly; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY job_queue_select_readonly ON public.job_queue FOR SELECT TO hcm_readonly USING (true);


--
-- Name: job_queue job_queue_worker_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY job_queue_worker_all ON public.job_queue TO hcm_worker USING (true) WITH CHECK (true);


--
-- Name: leave_accrual_ledger; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.leave_accrual_ledger ENABLE ROW LEVEL SECURITY;

--
-- Name: leave_accrual_ledger leave_accrual_ledger_select_hr; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY leave_accrual_ledger_select_hr ON public.leave_accrual_ledger FOR SELECT TO authenticated USING ((public.is_hr_admin() OR public.is_finance_admin()));


--
-- Name: leave_accrual_ledger leave_accrual_ledger_write_hr; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY leave_accrual_ledger_write_hr ON public.leave_accrual_ledger TO authenticated USING (public.is_hr_admin()) WITH CHECK (public.is_hr_admin());


--
-- Name: leave_balances; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.leave_balances ENABLE ROW LEVEL SECURITY;

--
-- Name: leave_balances leave_balances_select_scoped; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY leave_balances_select_scoped ON public.leave_balances FOR SELECT TO authenticated USING ((public.is_reporting_line(employee_id) OR public.is_finance_admin()));


--
-- Name: leave_balances leave_balances_write_hr_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY leave_balances_write_hr_admin ON public.leave_balances TO authenticated USING (public.is_hr_admin()) WITH CHECK (public.is_hr_admin());


--
-- Name: leave_policies; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.leave_policies ENABLE ROW LEVEL SECURITY;

--
-- Name: leave_policies leave_policies_select_authenticated; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY leave_policies_select_authenticated ON public.leave_policies FOR SELECT TO authenticated USING (true);


--
-- Name: leave_policies leave_policies_write_hr_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY leave_policies_write_hr_admin ON public.leave_policies TO authenticated USING (public.is_hr_admin()) WITH CHECK (public.is_hr_admin());


--
-- Name: leave_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.leave_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: leave_requests leave_requests_delete_hr_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY leave_requests_delete_hr_admin ON public.leave_requests FOR DELETE TO authenticated USING (public.is_hr_admin());


--
-- Name: leave_requests leave_requests_insert_self; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY leave_requests_insert_self ON public.leave_requests FOR INSERT TO authenticated WITH CHECK ((employee_id = app.current_employee_id()));


--
-- Name: leave_requests leave_requests_select_scoped; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY leave_requests_select_scoped ON public.leave_requests FOR SELECT TO authenticated USING (public.is_reporting_line(employee_id));


--
-- Name: leave_requests leave_requests_update_decider; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY leave_requests_update_decider ON public.leave_requests FOR UPDATE TO authenticated USING ((public.is_hr_admin() OR (public.is_reporting_line(employee_id) AND (employee_id <> app.current_employee_id())))) WITH CHECK ((public.is_hr_admin() OR (public.is_reporting_line(employee_id) AND (employee_id <> app.current_employee_id()))));


--
-- Name: leave_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.leave_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: leave_settings leave_settings_select_authenticated; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY leave_settings_select_authenticated ON public.leave_settings FOR SELECT TO authenticated USING (true);


--
-- Name: leave_settings leave_settings_write_hr_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY leave_settings_write_hr_admin ON public.leave_settings TO authenticated USING (public.is_hr_admin()) WITH CHECK (public.is_hr_admin());


--
-- Name: leave_types; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.leave_types ENABLE ROW LEVEL SECURITY;

--
-- Name: leave_types leave_types_select_authenticated; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY leave_types_select_authenticated ON public.leave_types FOR SELECT TO authenticated USING (true);


--
-- Name: leave_types leave_types_write_hr_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY leave_types_write_hr_admin ON public.leave_types TO authenticated USING (public.is_hr_admin()) WITH CHECK (public.is_hr_admin());


--
-- Name: locations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;

--
-- Name: locations locations_select_authenticated; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY locations_select_authenticated ON public.locations FOR SELECT TO authenticated USING (true);


--
-- Name: locations locations_write_hr_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY locations_write_hr_admin ON public.locations TO authenticated USING (public.is_hr_admin()) WITH CHECK (public.is_hr_admin());


--
-- Name: notification_delivery; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notification_delivery ENABLE ROW LEVEL SECURITY;

--
-- Name: notification_delivery notification_delivery_select_hr; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notification_delivery_select_hr ON public.notification_delivery FOR SELECT TO authenticated USING (public.is_hr_admin());


--
-- Name: notification_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notification_log ENABLE ROW LEVEL SECURITY;

--
-- Name: notification_log notification_log_select_hr; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notification_log_select_hr ON public.notification_log FOR SELECT TO authenticated USING (public.is_hr_admin());


--
-- Name: notifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: notifications notifications_delete_service; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notifications_delete_service ON public.notifications FOR DELETE TO authenticated USING (true);


--
-- Name: notifications notifications_insert_service; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notifications_insert_service ON public.notifications FOR INSERT TO authenticated WITH CHECK (true);


--
-- Name: notifications notifications_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notifications_select_own ON public.notifications FOR SELECT TO authenticated USING ((employee_id = app.current_employee_id()));


--
-- Name: notifications notifications_update_own_read_status; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notifications_update_own_read_status ON public.notifications FOR UPDATE TO authenticated USING ((employee_id = app.current_employee_id())) WITH CHECK ((employee_id = app.current_employee_id()));


--
-- Name: notifications notifications_update_service; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notifications_update_service ON public.notifications FOR UPDATE TO authenticated USING (true) WITH CHECK (true);


--
-- Name: outbox_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.outbox_events ENABLE ROW LEVEL SECURITY;

--
-- Name: outbox_events outbox_events_insert_app; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY outbox_events_insert_app ON public.outbox_events FOR INSERT TO hcm_app WITH CHECK (true);


--
-- Name: outbox_events outbox_events_select_readonly; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY outbox_events_select_readonly ON public.outbox_events FOR SELECT TO hcm_readonly USING (true);


--
-- Name: outbox_events outbox_events_worker_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY outbox_events_worker_all ON public.outbox_events TO hcm_worker USING (true) WITH CHECK (true);


--
-- Name: attendance_raw_punches punches_select_scoped; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY punches_select_scoped ON public.attendance_raw_punches FOR SELECT TO authenticated USING (public.is_reporting_line(employee_id));


--
-- Name: attendance_raw_punches punches_write_hr_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY punches_write_hr_admin ON public.attendance_raw_punches TO authenticated USING (public.is_hr_admin()) WITH CHECK (public.is_hr_admin());


--
-- Name: user_roles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

--
-- Name: user_roles user_roles_select_self_or_hr; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY user_roles_select_self_or_hr ON public.user_roles FOR SELECT TO authenticated USING (((employee_id = app.current_employee_id()) OR public.is_hr_admin()));


--
-- Name: user_roles user_roles_write_hr_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY user_roles_write_hr_admin ON public.user_roles TO authenticated USING (public.is_hr_admin()) WITH CHECK (public.is_hr_admin());


--
-- PostgreSQL database dump complete
--

\unrestrict dbmate


--
-- Dbmate schema migrations
--

INSERT INTO public.schema_migrations (version) VALUES
    ('20261228232025'),
    ('20261228232729');
