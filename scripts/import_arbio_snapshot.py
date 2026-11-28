"""Import one Arbio source checkout into the configured Supabase project.

The source files and access token must stay outside the published repository.
Existing records are never overwritten. The import runs in one transaction.
"""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import urllib.error
import urllib.request

FILES = ("_meta", "properties", "units", "reservations", "people", "knowledge",
         "conversations", "cleaning_and_repairs", "smart_locks", "emails", "situations")


def quote(value):
    return "'" + value.replace("'", "''") + "'"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path, help="Path to Arbio source checkout")
    parser.add_argument("--project-ref", required=True)
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z0-9]{20}", args.project_ref):
        raise SystemExit("Invalid project reference")
    revision = subprocess.check_output(["git", "-C", str(args.source), "rev-parse", "HEAD"], text=True).strip()
    if not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise SystemExit("Invalid source revision")
    # Refuse local changes: the recorded revision must describe the imported data.
    status = subprocess.check_output(["git", "-C", str(args.source), "status", "--porcelain", "--untracked-files=all"], text=True)
    if status.strip():
        raise SystemExit("Source checkout has uncommitted or untracked changes")
    token = os.environ.get("SUPABASE_ACCESS_TOKEN")
    if not token:
        raise SystemExit("SUPABASE_ACCESS_TOKEN is not set")
    data = {name: json.loads((args.source / "data" / (name + ".json")).read_text(encoding="utf-8")) for name in FILES}
    snapshot_at = data["_meta"]["snapshotAt"]
    values = []
    for name, contents in data.items():
        payload = json.dumps(contents, ensure_ascii=False, separators=(",", ":"))
        values.append(f"({quote(revision)}, {quote(name + '.json')}, {quote(snapshot_at)}::timestamptz, {quote(payload)}::jsonb)")
    source_values = ",\n".join(values)
    sql = """
begin;
create temporary table import_files (source_revision text, file_name text, captured_at timestamptz, payload jsonb) on commit drop;
insert into import_files values __VALUES__;
do $$ begin
  if exists (select 1 from import_files i join public.source_snapshots s using(source_revision,file_name) where s.payload is distinct from i.payload) then
    raise exception 'Different source content already exists for this revision';
  end if;
end $$;
insert into public.source_snapshots (source_revision,file_name,captured_at,payload)
select source_revision,file_name,captured_at,payload from import_files on conflict (source_revision,file_name) do nothing;

-- Source hierarchy uses pmsId for parent references, not resourceId.
insert into public.locations(external_id,type,name,raw_data)
select x->>'resourceId',x->>'layer',coalesce(x->'profile'->>'name',x->>'city',x->>'idReference',x->>'resourceId'),x
from import_files f cross join lateral jsonb_array_elements(f.payload) x
where f.file_name='properties.json' and x->>'layer'='city' on conflict (external_id) do nothing;
insert into public.locations(external_id,type,name,parent_id,raw_data)
select x->>'resourceId',x->>'layer',coalesce(x->'profile'->>'name',x->>'idReference',x->>'resourceId'),p.id,x
from import_files f cross join lateral jsonb_array_elements(f.payload) x
join public.locations p on p.raw_data->>'pmsId'=x->>'parent'
where f.file_name='properties.json' and x->>'layer'='property' on conflict (external_id) do nothing;
insert into public.locations(external_id,type,name,parent_id,raw_data)
select x->>'resourceId',x->>'layer',coalesce(x->'profile'->>'name',x->>'idReference',x->>'resourceId'),p.id,x
from import_files f cross join lateral jsonb_array_elements(f.payload) x
join public.locations p on p.raw_data->>'pmsId'=x->>'parent'
where f.file_name='properties.json' and x->>'layer'='building' on conflict (external_id) do nothing;
insert into public.units(external_id,name,location_id,raw_data,updated_at)
select x->>'resourceId',coalesce(x->'profile'->>'name',x->>'idReference',x->>'resourceId'),p.id,x,coalesce((x->>'updatedAt')::timestamptz,now())
from import_files f cross join lateral jsonb_array_elements(f.payload) x
join public.locations p on p.raw_data->>'pmsId'=x->>'parent'
where f.file_name='units.json' on conflict (external_id) do nothing;

insert into public.actors(external_id,actor_type,display_name,contact,metadata)
select x->>'_id',case x->>'type' when 'Employee' then 'staff' when 'Team' then 'organization' when 'Tool' then 'device' when 'System' then 'device' else 'partner' end,
       x->>'name',x->'contacts',x
from import_files f cross join lateral jsonb_array_elements(f.payload) x
where f.file_name='people.json' on conflict (external_id) do nothing;
-- Guests are scoped to a reservation; no name-based deduplication.
insert into public.actors(external_id,actor_type,display_name,contact,metadata)
select 'booking-guest:' || (x->>'resourceId'),'guest',coalesce(nullif(x->'guest'->>'fullName',''),'Unknown guest'),
       jsonb_build_object('email',x->'guest'->'email','phone',x->'guest'->'phone'),
       jsonb_build_object('source_reservation_id',x->>'resourceId','guest',x->'guest')
from import_files f cross join lateral jsonb_array_elements(f.payload) x
where f.file_name='reservations.json' and jsonb_typeof(x->'guest')='object'
on conflict (external_id) do nothing;

insert into public.bookings(external_id,unit_id,guest_actor_id,check_in_at,check_out_at,lifecycle_state,payment_state,channel_name,raw_data)
select x->>'resourceId',u.id,a.id,
       ((x->>'arrivalDate') || ' ' || (x->>'checkInTime'))::timestamp at time zone 'Europe/Berlin',
       ((x->>'departureDate') || ' ' || (x->>'checkOutTime'))::timestamp at time zone 'Europe/Berlin',
       x->>'lifecycleState',x->>'paymentState',x->>'channelName',x
from import_files f cross join lateral jsonb_array_elements(f.payload) x
join public.units u on u.external_id=x->>'unitResourceId'
left join public.actors a on a.external_id='booking-guest:' || (x->>'resourceId')
where f.file_name='reservations.json' on conflict (external_id) do nothing;

insert into public.knowledge_entries(external_id,title,body,source_updated_at,raw_data)
select x->>'resourceId',x->'latestRevision'->>'title',x->'latestRevision'->>'bodyMarkdown',
       (x->'latestRevision'->>'createdAt')::timestamptz,x
from import_files f cross join lateral jsonb_array_elements(f.payload) x
where f.file_name='knowledge.json' on conflict (external_id) do nothing;
insert into public.knowledge_links(knowledge_entry_id,source_resource_id,unit_id,location_id)
select k.id,l->>'resourceId',u.id,p.id
from import_files f cross join lateral jsonb_array_elements(f.payload) x
cross join lateral jsonb_array_elements(x->'links') l
join public.knowledge_entries k on k.external_id=x->>'resourceId'
left join public.units u on u.external_id=l->>'resourceId'
left join public.locations p on p.external_id=l->>'resourceId'
where f.file_name='knowledge.json' on conflict (knowledge_entry_id,source_resource_id) do nothing;

insert into public.conversations(external_id,booking_id,channel,raw_data)
select x->>'id',b.id,x->>'source',x
from import_files f cross join lateral jsonb_array_elements(f.payload) x
left join public.bookings b on b.external_id=x->>'reservationResourceId'
where f.file_name='conversations.json' on conflict (external_id) do nothing;
insert into public.messages(external_id,conversation_id,sender_label,body,sent_at,raw_data)
select m->>'id',c.id,m->>'sentBy',m->>'body',(m->>'date')::timestamptz,m
from import_files f cross join lateral jsonb_array_elements(f.payload) x
cross join lateral jsonb_array_elements(x->'messages') m
join public.conversations c on c.external_id=x->>'id'
where f.file_name='conversations.json' and (m->>'date')::timestamptz <= f.captured_at
on conflict (external_id) do nothing;

-- Abort the entire import if any required source reference was not resolved.
do $$ begin
  if exists (select 1 from import_files f cross join lateral jsonb_array_elements(f.payload) x
    left join public.locations p on p.external_id=x->>'resourceId'
    where f.file_name='properties.json' and p.id is null) then raise exception 'Unresolved location'; end if;
  if exists (select 1 from import_files f cross join lateral jsonb_array_elements(f.payload) x
    left join public.units u on u.external_id=x->>'resourceId'
    where f.file_name='units.json' and u.id is null) then raise exception 'Unresolved unit'; end if;
  if exists (select 1 from import_files f cross join lateral jsonb_array_elements(f.payload) x
    left join public.bookings b on b.external_id=x->>'resourceId'
    where f.file_name='reservations.json' and b.id is null) then raise exception 'Unresolved booking'; end if;
  if exists (select 1 from import_files f cross join lateral jsonb_array_elements(f.payload) x
    left join public.conversations c on c.external_id=x->>'id'
    where f.file_name='conversations.json' and (c.id is null or (x->>'reservationResourceId' is not null and c.booking_id is null)))
    then raise exception 'Unresolved conversation or booking'; end if;
end $$;
commit;
""".replace("__VALUES__", source_values)
    request = urllib.request.Request(
        f"https://api.supabase.com/v1/projects/{args.project_ref}/database/query",
        data=json.dumps({"query": sql}, ensure_ascii=False).encode("utf-8"),
        headers={"Authorization": "Bearer " + token, "Content-Type": "application/json", "User-Agent": "arbio-import"},
        method="POST",
    )
    try:
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=120) as response:
            print(f"Imported revision {revision}; HTTP {response.status}")
    except urllib.error.HTTPError as exc:
        # Do not print response bodies: a database error may echo source records.
        raise SystemExit(f"Import failed: HTTP {exc.code}; no source records printed") from None


if __name__ == "__main__":
    main()
