insert into public.locations (id, code, name, city, country)
values (
  '11111111-1111-4111-8111-111111111111',
  'KHI-HQ',
  'Karachi Head Office',
  'Karachi',
  'Pakistan'
)
on conflict (code) do update
set name = excluded.name,
    city = excluded.city,
    country = excluded.country,
    is_active = true;

update public.employees
set location_id = (select id from public.locations where code = 'KHI-HQ')
where location_id is distinct from (
  select id from public.locations where code = 'KHI-HQ'
);

update public.departments
set location_id = (select id from public.locations where code = 'KHI-HQ')
where location_id is distinct from (
  select id from public.locations where code = 'KHI-HQ'
);

delete from public.locations
where code = 'LHE-01';
