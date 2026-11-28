-- Arbio MVP: source records, case coordination and provenance.
-- Client access is intentionally denied until explicit authorization is designed.

create table public.actors (
  id uuid primary key default gen_random_uuid(),
  external_id text unique,
  actor_type text not null check (actor_type in ('guest','staff','partner','organization','device','ai_agent')),
  display_name text not null,
  contact jsonb,
  metadata jsonb not null default '{}'::jsonb
);

create table public.locations (
  id uuid primary key default gen_random_uuid(),
  external_id text unique,
  type text not null check (type in ('city','property','building')),
  name text not null,
  parent_id uuid references public.locations(id),
  raw_data jsonb not null default '{}'::jsonb,
  check (parent_id is distinct from id)
);

create table public.units (
  id uuid primary key default gen_random_uuid(),
  external_id text unique,
  name text not null,
  location_id uuid references public.locations(id),
  raw_data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  external_id text unique,
  unit_id uuid not null references public.units(id),
  guest_actor_id uuid references public.actors(id),
  check_in_at timestamptz,
  check_out_at timestamptz,
  lifecycle_state text,
  payment_state text,
  channel_name text,
  raw_data jsonb not null default '{}'::jsonb,
  check (check_in_at is null or check_out_at is null or check_out_at > check_in_at)
);

create table public.knowledge_entries (
  id uuid primary key default gen_random_uuid(),
  external_id text unique,
  title text,
  body text not null,
  source_updated_at timestamptz,
  raw_data jsonb not null default '{}'::jsonb
);

create table public.knowledge_links (
  id uuid primary key default gen_random_uuid(),
  knowledge_entry_id uuid not null references public.knowledge_entries(id),
  source_resource_id text not null,
  unit_id uuid references public.units(id),
  location_id uuid references public.locations(id),
  check (unit_id is null or location_id is null),
  unique (knowledge_entry_id, source_resource_id)
);

create table public.cases (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  summary text,
  desired_outcome text,
  current_situation text,
  priority text not null default 'medium' check (priority in ('urgent','high','medium','low')),
  status text not null default 'new' check (status in ('new','investigating','in_progress','waiting','resolved','closed')),
  guest_outcome_status text not null default 'unknown' check (guest_outcome_status in ('unknown','unmet','workaround_available','achieved','not_applicable')),
  restoration_status text not null default 'unknown' check (restoration_status in ('unknown','needed','in_progress','restored','not_applicable')),
  owner_actor_id uuid references public.actors(id),
  location_id uuid references public.locations(id),
  next_update_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz
);

create table public.case_units (
  case_id uuid not null references public.cases(id),
  unit_id uuid not null references public.units(id),
  primary key (case_id, unit_id)
);

create table public.case_bookings (
  case_id uuid not null references public.cases(id),
  booking_id uuid not null references public.bookings(id),
  primary key (case_id, booking_id)
);

create table public.case_events (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id),
  event_type text not null,
  content text not null,
  actor_id uuid references public.actors(id),
  source_type text not null check (source_type in ('guest','arbio','third_party','device','ai','system')),
  source_reference text,
  evidence_status text not null default 'reported' check (evidence_status in ('reported','inferred','confirmed','disputed','superseded')),
  occurred_at timestamptz,
  recorded_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);

create table public.case_actions (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id),
  action_type text not null check (action_type in ('self_help','workaround','investigation','repair','guest_update','verification')),
  description text not null,
  status text not null default 'proposed' check (status in ('proposed','approved','in_progress','waiting','done','failed','cancelled')),
  assigned_actor_id uuid references public.actors(id),
  due_at timestamptz,
  result text,
  result_event_id uuid references public.case_events(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  external_id text unique,
  booking_id uuid references public.bookings(id),
  channel text,
  raw_data jsonb not null default '{}'::jsonb
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  external_id text unique,
  conversation_id uuid not null references public.conversations(id),
  sender_actor_id uuid references public.actors(id),
  sender_label text,
  body text not null,
  sent_at timestamptz,
  raw_data jsonb not null default '{}'::jsonb
);

create table public.case_message_links (
  case_id uuid not null references public.cases(id),
  message_id uuid not null references public.messages(id),
  primary key (case_id, message_id)
);

create index on public.locations(parent_id);
create index on public.units(location_id);
create index on public.bookings(unit_id);
create index on public.bookings(guest_actor_id);
create index on public.knowledge_links(source_resource_id);
create index on public.knowledge_links(unit_id);
create index on public.knowledge_links(location_id);
create index on public.cases(owner_actor_id);
create index on public.cases(location_id);
create index on public.case_units(unit_id);
create index on public.case_bookings(booking_id);
create index on public.case_events(case_id, recorded_at);
create index on public.case_actions(case_id);
create index on public.case_actions(assigned_actor_id);
create index on public.conversations(booking_id);
create index on public.messages(conversation_id, sent_at);
create index on public.case_message_links(message_id);

create function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
revoke all on function public.set_updated_at() from public, anon, authenticated;

create trigger units_updated_at before update on public.units for each row execute function public.set_updated_at();
create trigger cases_updated_at before update on public.cases for each row execute function public.set_updated_at();
create trigger case_actions_updated_at before update on public.case_actions for each row execute function public.set_updated_at();

do $$
declare t text;
begin
  foreach t in array array['actors','locations','units','bookings','knowledge_entries','knowledge_links','cases','case_units','case_bookings','case_events','case_actions','conversations','messages','case_message_links'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
end $$;
