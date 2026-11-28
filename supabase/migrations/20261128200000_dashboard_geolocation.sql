-- Public, read-only projection for the open operations dashboard.
-- Raw source payloads and other tables remain inaccessible to anon.
begin;
create or replace function public.arbio_dashboard_overview()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'locations', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'name', l.name, 'type', l.type, 'parent_id', l.parent_id,
      'raw_data', jsonb_build_object('coordinates', case
        when jsonb_typeof(c.value) = 'array' then jsonb_build_array(c.value->0, c.value->1)
        when jsonb_typeof(c.value) = 'object' then jsonb_strip_nulls(jsonb_build_object(
          'latitude', coalesce(c.value->'latitude', c.value->'lat'),
          'longitude', coalesce(c.value->'longitude', c.value->'lng', c.value->'lon')))
        else null end))) , '[]'::jsonb)
      from (select id,name,type,parent_id,raw_data from public.locations limit 10000) l
      cross join lateral (select coalesce(l.raw_data#>'{profile,address,geoLocation}', l.raw_data->'coordinates', l.raw_data#>'{location,coordinates}', l.raw_data#>'{address,coordinates}', l.raw_data#>'{profile,coordinates}', l.raw_data#>'{profile,location,coordinates}', l.raw_data->'geo', l.raw_data->'location', l.raw_data->'address', l.raw_data#>'{profile,address}', l.raw_data) as value) c),
    'units', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from (select id,name,location_id from public.units limit 10000) t),
    'cases', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from (select id,title,priority,status,location_id,updated_at from public.cases limit 10000) t),
    'case_units', (select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) from (select case_id,unit_id from public.case_units limit 10000) t),
    'fetched_at', now()
  )
$$;
revoke all on function public.arbio_dashboard_overview() from public;
grant execute on function public.arbio_dashboard_overview() to anon, authenticated;
commit;
