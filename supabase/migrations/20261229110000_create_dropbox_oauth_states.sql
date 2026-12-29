-- One-time OAuth state for Dropbox authorization callback.
-- The callback uses service_role only; browser roles must never access this table.
create table if not exists private.dropbox_oauth_states (
  state text primary key check (state ~ '^[a-f0-9]{32}$'),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists dropbox_oauth_states_expires_at_idx
  on private.dropbox_oauth_states (expires_at);

alter table private.dropbox_oauth_states enable row level security;
revoke all on table private.dropbox_oauth_states from anon, authenticated;
grant all on table private.dropbox_oauth_states to service_role;
