-- Keep original source files separate from observed case events.
create table public.source_snapshots (
  id uuid primary key default gen_random_uuid(),
  source_revision text not null,
  file_name text not null,
  captured_at timestamptz,
  imported_at timestamptz not null default now(),
  payload jsonb not null,
  unique (source_revision, file_name)
);
alter table public.source_snapshots enable row level security;
revoke all on public.source_snapshots from public, anon, authenticated;
grant select, insert on public.source_snapshots to service_role;
