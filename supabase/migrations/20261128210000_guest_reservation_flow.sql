-- Guest flow behind the apartment QR code: /reservation/{id}.
-- {id} is an apartment (units.external_id like "unt-...", or units.id) or a booking (bookings.id UUID only).
--
-- Like arbio_dashboard_overview, these functions are callable with the publishable key, so the
-- static site works without a server. They return only guest-safe fields built here in SQL:
-- raw source data, team notes, lock codes, Wi-Fi password, contacts and knowledge notes never leave
-- the database. A stay page needs the booking UUID, which only the apartment QR code reveals,
-- and only while that booking is current. Tables stay closed to anon/authenticated.
begin;

-- Drop an earlier draft of this flow (it took a p_now argument), if it was ever applied.
drop function if exists public.guest_resolve(text, timestamptz);
drop function if exists public.guest_booking(uuid, timestamptz);
drop function if exists public.guest_report_issue(uuid, text, text, timestamptz);
drop function if exists public.guest_booking_is_current(public.bookings, timestamptz);

-- "Now" for the guest flow. To replay the source snapshot, the project owner can run:
--   alter database postgres set arbio.now = '2026-11-28T10:00:00+01:00';
-- and undo it with: alter database postgres reset arbio.now;
create or replace function public.guest_now()
returns timestamptz
language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('arbio.now', true), '')::timestamptz, now());
$$;

-- A booking counts as current from 12 hours before check-in to 3 hours after check-out.
create or replace function public.guest_booking_is_current(b public.bookings)
returns boolean
language sql stable set search_path = '' as $$
  select b.check_in_at is not null
     and b.check_out_at is not null
     and public.guest_now() >= b.check_in_at - interval '12 hours'
     and public.guest_now() <  b.check_out_at + interval '3 hours'
     and coalesce(b.lifecycle_state, '') !~* 'cancel|declin|reject|no.?show';
$$;

-- Trimmed text of a JSON string, or null.
create or replace function public.guest_text(v jsonb)
returns text
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(v) = 'string' then nullif(btrim(v #>> '{}'), '') end;
$$;

-- "- name: description" lines for a list of {name, description} items.
create or replace function public.guest_bullets(items jsonb)
returns text
language sql immutable set search_path = '' as $$
  select string_agg('- ' || concat_ws(': ', public.guest_text(i->'name'), public.guest_text(i->'description')), E'\n' order by n)
  from jsonb_array_elements(case when jsonb_typeof(items) = 'array' then items else '[]'::jsonb end) with ordinality t(i, n)
  where public.guest_text(i->'name') is not null or public.guest_text(i->'description') is not null;
$$;

create or replace function public.guest_resolve(p_ref text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_unit uuid;
  v_booking uuid;
begin
  if p_ref is null or length(p_ref) > 200 then
    return jsonb_build_object('kind', 'unknown');
  end if;

  select u.id into v_unit from public.units u
  where u.external_id = p_ref or u.id::text = lower(p_ref)
  limit 1;

  if v_unit is not null then
    select b.id into v_booking from public.bookings b
    where b.unit_id = v_unit and public.guest_booking_is_current(b)
    order by b.check_in_at desc
    limit 1;
    return jsonb_build_object('kind', 'apartment', 'booking_id', v_booking);
  end if;

  select b.id into v_booking from public.bookings b where b.id::text = lower(p_ref);
  if v_booking is not null then
    return jsonb_build_object('kind', 'booking', 'booking_id', v_booking);
  end if;

  return jsonb_build_object('kind', 'unknown');
end;
$$;

-- The stay page. Source layout (Arbio starter pack): city -> property -> building -> unit; a unit
-- inherits fields from the levels above and its own values win. Shown: address and position
-- (profile.address), check-in steps (accessInfo.checkInSteps: name, description,
-- accessMethods[].instructions), location in the building, parking and elevator instructions,
-- guest FAQs (operationalInfo.faqs with category "guest"), Wi-Fi network name and router location,
-- house rules, facilities and the fuse box location.
create or replace function public.guest_stay(p_booking uuid)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  b public.bookings;
  u public.units;
  v_levels jsonb;
  v_property jsonb;
  v_city jsonb;
  v_address text;
  v_coords jsonb;
  v_zone text;
  v_steps jsonb;
  v_access jsonb := '[]'::jsonb;
  v_faq jsonb := '[]'::jsonb;
  v_text text;
  v_rules jsonb;
  v_wifi jsonb;
  v_elevator jsonb;
  v_guest text;
begin
  select * into b from public.bookings where id = p_booking;
  if not found then
    return jsonb_build_object('kind', 'unknown');
  end if;
  if not public.guest_booking_is_current(b) then
    if public.guest_now() < b.check_in_at then
      return jsonb_build_object('kind', 'not_started', 'check_in_at', b.check_in_at);
    end if;
    return jsonb_build_object('kind', 'expired');
  end if;
  select * into u from public.units where id = b.unit_id;

  -- Levels, nearest first: unit, building, property, city.
  with recursive chain as (
    select l.id, l.parent_id, l.type, l.name, l.raw_data, 1 as depth, array[l.id] as seen
    from public.locations l where l.id = u.location_id
    union all
    select l.id, l.parent_id, l.type, l.name, l.raw_data, c.depth + 1, c.seen || l.id
    from public.locations l join chain c on l.id = c.parent_id
    where not l.id = any(c.seen) and c.depth < 10
  )
  select jsonb_build_array(jsonb_build_object('type', 'unit', 'name', u.name, 'raw', coalesce(u.raw_data, '{}'::jsonb)))
         || coalesce(jsonb_agg(jsonb_build_object('type', type, 'name', name, 'raw', coalesce(raw_data, '{}'::jsonb)) order by depth), '[]'::jsonb)
  into v_levels from chain;

  select x into v_property from jsonb_array_elements(v_levels) x where x->>'type' = 'property' limit 1;
  select x into v_city from jsonb_array_elements(v_levels) x where x->>'type' = 'city' limit 1;

  -- Address: full address, public address, or street + number, zip + city.
  select coalesce(
           public.guest_text(a),
           public.guest_text(a->'fullAddress'),
           public.guest_text(a->'publicAddress'),
           nullif(concat_ws(', ',
             nullif(concat_ws(' ', public.guest_text(a->'street'), public.guest_text(a->'houseNumber')), ''),
             nullif(concat_ws(' ', coalesce(public.guest_text(a->'zipCode'), public.guest_text(a->'postalCode')), public.guest_text(a->'city')), '')), ''))
  into v_address
  from jsonb_array_elements(v_levels) with ordinality t(x, n), lateral (select x#>'{raw,profile,address}' as a) s
  where a is not null and jsonb_typeof(a) in ('object', 'string')
    and coalesce(public.guest_text(a), public.guest_text(a->'fullAddress'), public.guest_text(a->'publicAddress'),
                 public.guest_text(a->'street'), public.guest_text(a->'city')) is not null
  order by n limit 1;

  -- Position: only explicit lat/lng values, never invented.
  select jsonb_build_object('lat', (g->>'lat')::float8, 'lng', (g->>'lng')::float8)
  into v_coords
  from jsonb_array_elements(v_levels) with ordinality t(x, n),
       lateral (select coalesce(x#>'{raw,profile,address,geoLocation}', x#>'{raw,profile,geoLocation}', x#>'{raw,geoLocation}') as g) s
  where jsonb_typeof(g->'lat') = 'number' and jsonb_typeof(g->'lng') = 'number'
    and abs((g->>'lat')::float8) <= 90 and abs((g->>'lng')::float8) <= 180
    and ((g->>'lat')::float8 <> 0 or (g->>'lng')::float8 <> 0)
  order by n limit 1;

  select case coalesce(public.guest_text(x#>'{raw,country}'), public.guest_text(x#>'{raw,profile,address,country}'))
           when 'AT' then 'Europe/Vienna' else 'Europe/Berlin' end
  into v_zone
  from jsonb_array_elements(v_levels) with ordinality t(x, n)
  where coalesce(public.guest_text(x#>'{raw,country}'), public.guest_text(x#>'{raw,profile,address,country}')) is not null
  order by n limit 1;

  -- Check-in steps from every level, in the source's order (gate, building door, apartment door).
  -- Steps whose lock is hidden are skipped; lock codes and maintenance notes are never read.
  with steps as (
    select distinct on (coalesce(step->>'resourceId', n::text || '/' || m::text))
           step, n, m
    from jsonb_array_elements(v_levels) with ordinality t(x, n),
         jsonb_array_elements(case when jsonb_typeof(x#>'{raw,accessInfo,checkInSteps}') = 'array'
                                   then x#>'{raw,accessInfo,checkInSteps}' else '[]'::jsonb end) with ordinality s(step, m)
    where coalesce(step#>>'{lock,isVisible}', 'true') <> 'false'
    order by coalesce(step->>'resourceId', n::text || '/' || m::text), n
  ), shaped as (
    select coalesce(case when jsonb_typeof(step->'order') = 'number' then (step->>'order')::numeric end, 99) as ord, n, m,
           jsonb_build_object(
             'name', coalesce(public.guest_text(step->'name'), 'Step'),
             'description', public.guest_text(step->'description'),
             'instructions', coalesce((select jsonb_agg(public.guest_text(am->'instructions') order by k)
                                       from jsonb_array_elements(case when jsonb_typeof(step->'accessMethods') = 'array' then step->'accessMethods' else '[]'::jsonb end) with ordinality q(am, k)
                                       where public.guest_text(am->'instructions') is not null), '[]'::jsonb),
             'backup', coalesce(step#>>'{lock,classification}', '') = 'backup') as item
    from steps
  )
  select coalesce(jsonb_agg(item order by ord, n, m), '[]'::jsonb) into v_steps
  from shaped
  where jsonb_array_length(item->'instructions') > 0 or item->>'description' is not null;

  -- Access notes.
  v_text := public.guest_text(u.raw_data#>'{profile,locationInBuilding}');
  if v_text is not null then
    v_access := v_access || jsonb_build_array(jsonb_build_object('title', 'Where is your apartment', 'body', v_text));
  end if;
  select public.guest_text(x#>'{raw,accessInfo,parking,instructions}') into v_text
  from jsonb_array_elements(v_levels) with ordinality t(x, n)
  where public.guest_text(x#>'{raw,accessInfo,parking,instructions}') is not null order by n limit 1;
  if found then
    v_access := v_access || jsonb_build_array(jsonb_build_object('title', 'Parking', 'body', v_text));
  end if;
  select x#>'{raw,otherDetails,elevator}' into v_elevator
  from jsonb_array_elements(v_levels) with ordinality t(x, n)
  where jsonb_typeof(x#>'{raw,otherDetails,elevator}') = 'object' order by n limit 1;
  if v_elevator is not null and coalesce(v_elevator->>'available', 'true') <> 'false' and public.guest_text(v_elevator->'instructions') is not null then
    v_access := v_access || jsonb_build_array(jsonb_build_object('title', 'Elevator', 'body', public.guest_text(v_elevator->'instructions')));
  end if;

  -- FAQ: guest-facing FAQs first (nearest level wins on equal titles), then house information.
  select coalesce(jsonb_agg(jsonb_build_object('title', title, 'body', body) order by n, m), '[]'::jsonb) into v_faq
  from (
    select distinct on (title) title, body, n, m
    from (
      select public.guest_text(f->'title') as title, public.guest_text(f->'description') as body, n, m
      from jsonb_array_elements(v_levels) with ordinality t(x, n),
           jsonb_array_elements(case when jsonb_typeof(x#>'{raw,operationalInfo,faqs}') = 'array'
                                     then x#>'{raw,operationalInfo,faqs}' else '[]'::jsonb end) with ordinality s(f, m)
      where lower(coalesce(f->>'category', '')) = 'guest'
    ) all_faqs
    where title is not null and body is not null
    order by title, n, m
  ) picked;

  select x#>'{raw,profile,wifiDetails}' into v_wifi
  from jsonb_array_elements(v_levels) with ordinality t(x, n)
  where public.guest_text(x#>'{raw,profile,wifiDetails,ssid}') is not null order by n limit 1;
  if v_wifi is not null then
    v_faq := v_faq || jsonb_build_array(jsonb_build_object('title', 'Wi-Fi', 'body', concat_ws(E'\n',
      'Network: **' || public.guest_text(v_wifi->'ssid') || '**',
      'Router: ' || public.guest_text(v_wifi->'routerLocation'),
      public.guest_text(v_wifi->'instructions'))));
  end if;

  select x#>'{raw,houseRules}' into v_rules
  from jsonb_array_elements(v_levels) with ordinality t(x, n)
  where jsonb_typeof(x#>'{raw,houseRules}') = 'object' order by n limit 1;
  if v_rules is not null then
    v_text := nullif(concat_ws(E'\n\n', 'Check-out is by ' || public.guest_text(v_rules->'checkOutTime') || '.', public.guest_bullets(v_rules->'checkOutInstructions')), '');
    if v_text is not null then v_faq := v_faq || jsonb_build_array(jsonb_build_object('title', 'Check-out', 'body', v_text)); end if;
    v_text := nullif(concat_ws(E'\n\n', public.guest_text(v_rules#>'{garbageDisposal,wasteSeparationInfo}'),
                               'Collection: ' || public.guest_text(v_rules#>'{garbageDisposal,collectionSchedule}'),
                               public.guest_bullets(v_rules#>'{garbageDisposal,trashLocationInstructions}')), '');
    if v_text is not null then v_faq := v_faq || jsonb_build_array(jsonb_build_object('title', 'Rubbish and recycling', 'body', v_text)); end if;
    v_text := public.guest_bullets(v_rules->'fireSafetyInstructions');
    if v_text is not null then v_faq := v_faq || jsonb_build_array(jsonb_build_object('title', 'Fire safety', 'body', v_text)); end if;
    v_text := public.guest_bullets(v_rules->'firstAidInstructions');
    if v_text is not null then v_faq := v_faq || jsonb_build_array(jsonb_build_object('title', 'First aid', 'body', v_text)); end if;
  end if;

  select string_agg('- ' || label || ': ' || value, E'\n' order by k) into v_text
  from (values (1, 'Rubbish', public.guest_text(u.raw_data#>'{profile,facilities,trash}')),
               (2, 'Laundry', public.guest_text(u.raw_data#>'{profile,facilities,laundry}')),
               (3, 'Storage', public.guest_text(u.raw_data#>'{profile,facilities,storage}')),
               (4, 'Parking', public.guest_text(u.raw_data#>'{profile,facilities,parking}'))) f(k, label, value)
  where value is not null;
  if v_text is not null then v_faq := v_faq || jsonb_build_array(jsonb_build_object('title', 'Facilities', 'body', v_text)); end if;
  v_text := public.guest_text(u.raw_data#>'{profile,technical,electrical}');
  if v_text is not null then
    v_faq := v_faq || jsonb_build_array(jsonb_build_object('title', 'The power went off',
      'body', case when v_text ~* 'fuse' then v_text else 'Fuse box: ' || v_text end));
  end if;

  select a.display_name into v_guest from public.actors a where a.id = b.guest_actor_id;
  v_guest := nullif(btrim(v_guest), '');

  return jsonb_build_object(
    'kind', 'booking',
    'booking', jsonb_build_object(
      'id', b.id, 'check_in_at', b.check_in_at, 'check_out_at', b.check_out_at,
      'guest_first_name', case when v_guest is null or v_guest ~* '^unknown guest$' then null else split_part(v_guest, ' ', 1) end),
    'apartment', jsonb_build_object(
      'name', coalesce(public.guest_text(u.raw_data#>'{profile,name}'), nullif(btrim(u.name), ''), 'Your apartment'),
      'property', coalesce(public.guest_text(v_property#>'{raw,profile,name}'), nullif(btrim(v_property->>'name'), '')),
      'city', coalesce(public.guest_text(v_city#>'{raw,city}'), nullif(btrim(v_city->>'name'), '')),
      'address', v_address,
      'coordinates', v_coords,
      'time_zone', coalesce(v_zone, 'Europe/Berlin')),
    'check_in_steps', coalesce(v_steps, '[]'::jsonb),
    'access', v_access,
    'faq', v_faq
  );
end;
$$;

-- A guest problem report becomes a new case linked to the apartment and the booking,
-- with the guest's words kept as the first case event (source "guest", evidence "reported").
create or replace function public.guest_report_issue(p_booking uuid, p_category text, p_description text)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  b public.bookings;
  v_location uuid;
  v_case uuid;
  v_title text;
  v_priority text;
  v_text text := btrim(coalesce(p_description, ''));
  v_category text := coalesce(nullif(btrim(p_category), ''), 'other');
begin
  select * into b from public.bookings where id = p_booking;
  if not found or not public.guest_booking_is_current(b) then
    raise exception 'guest_report_issue: booking is not active' using errcode = 'P0002';
  end if;
  if length(v_text) < 3 or length(v_text) > 2000 then
    raise exception 'guest_report_issue: description must be 3-2000 characters' using errcode = '22023';
  end if;
  if v_category not in ('access', 'broken', 'cleanliness', 'noise', 'other') then
    v_category := 'other';
  end if;
  -- Flood protection: at most 10 reports per booking per hour.
  if (select count(*) from public.case_bookings cb
        join public.cases c on c.id = cb.case_id
       where cb.booking_id = b.id and c.created_at > now() - interval '1 hour'
         and c.title like 'Guest report:%') >= 10 then
    raise exception 'guest_report_issue: too many reports' using errcode = '54000';
  end if;

  select location_id into v_location from public.units where id = b.unit_id;
  v_priority := case v_category when 'access' then 'high' else 'medium' end;
  v_title := 'Guest report: ' || case v_category
      when 'access' then 'cannot get in'
      when 'broken' then 'something is broken'
      when 'cleanliness' then 'cleanliness'
      when 'noise' then 'noise'
      else left(regexp_replace(v_text, '\s+', ' ', 'g'), 60) end;

  insert into public.cases (title, summary, current_situation, priority, status, guest_outcome_status, location_id)
  values (v_title, v_text, v_text, v_priority, 'new', 'unmet', v_location)
  returning id into v_case;
  insert into public.case_units (case_id, unit_id) values (v_case, b.unit_id);
  insert into public.case_bookings (case_id, booking_id) values (v_case, b.id);
  insert into public.case_events (case_id, event_type, content, actor_id, source_type, source_reference,
                                  evidence_status, occurred_at, metadata)
  values (v_case, 'guest_report', v_text, b.guest_actor_id, 'guest', 'guest-page:/reservation/' || b.id,
          'reported', now(), jsonb_build_object('category', v_category));

  return jsonb_build_object('case_id', v_case, 'priority', v_priority);
end;
$$;

revoke all on function public.guest_now() from public;
revoke all on function public.guest_booking_is_current(public.bookings) from public;
revoke all on function public.guest_text(jsonb) from public;
revoke all on function public.guest_bullets(jsonb) from public;
revoke all on function public.guest_resolve(text) from public;
revoke all on function public.guest_stay(uuid) from public;
revoke all on function public.guest_report_issue(uuid, text, text) from public;
grant execute on function public.guest_resolve(text) to anon, authenticated, service_role;
grant execute on function public.guest_stay(uuid) to anon, authenticated, service_role;
grant execute on function public.guest_report_issue(uuid, text, text) to anon, authenticated, service_role;

commit;
