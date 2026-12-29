-- =============================================================================
-- HCM-T11 follow-up: Correct weekend days to Saturday/Sunday.
--
-- Migration 00022 seeded weekend_days as '[5,6]' (Friday/Saturday). The
-- intended company weekend is Saturday/Sunday ('[6,7]'). Because 00022 used
-- `on conflict (key) do nothing`, existing staging rows keep the old value.
--
-- This migration updates the existing leave_settings row and the fallback
-- default in get_weekend_days().
-- =============================================================================

-- Update existing weekend_days from Fri/Sat to Sat/Sun
update public.leave_settings
   set value = '[6,7]'::jsonb,
       description = 'ISO-8601 day numbers treated as weekends (1=Mon .. 7=Sun). Default: Sat/Sun.',
       updated_at = now()
 where key = 'weekend_days'
   and value <> '[6,7]'::jsonb;

-- If the row was never inserted (should not happen after 00022), insert it now.
insert into public.leave_settings (key, value, description)
select 'weekend_days', '[6,7]'::jsonb,
       'ISO-8601 day numbers treated as weekends (1=Mon .. 7=Sun). Default: Sat/Sun.'
where not exists (
  select 1 from public.leave_settings where key = 'weekend_days'
);

-- Update fallback default in get_weekend_days()
create or replace function public.get_weekend_days()
returns int[]
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(
    (select array_agg(elem::int)
     from jsonb_array_elements_text((select value from public.leave_settings where key = 'weekend_days')) as elem),
    '{6,7}'::int[]
  );
$$;

revoke execute on function public.get_weekend_days() from public, anon;
grant execute on function public.get_weekend_days() to authenticated, service_role;

comment on function public.get_weekend_days() is
  'Returns configured weekend days (ISO-8601: 1=Mon .. 7=Sun). Default: Sat/Sun {6,7}.';