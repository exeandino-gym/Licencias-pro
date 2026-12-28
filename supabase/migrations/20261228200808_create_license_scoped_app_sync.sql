-- Shared cloud data for every licensed application.
-- One versioned JSON document per license keeps the first integration simple.
create table if not exists private.app_data (
  license_id uuid primary key references private.licenses(id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  version bigint not null default 1 check (version >= 1),
  updated_at timestamptz not null default now()
);
alter table private.app_data enable row level security;
revoke all on table private.app_data from public, anon, authenticated;
grant select, insert, update, delete on table private.app_data to service_role;
