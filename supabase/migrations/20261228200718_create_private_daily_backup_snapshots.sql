-- Supabase migration: daily logical snapshots for Licencias Pro admin data.
-- These in-database snapshots complement Supabase-managed database backups;
-- they are not an off-project disaster-recovery copy.
create extension if not exists pg_cron with schema pg_catalog;

create table if not exists private.backup_snapshots (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  snapshot jsonb not null,
  row_counts jsonb not null default '{}'::jsonb
);

alter table private.backup_snapshots enable row level security;
revoke all on table private.backup_snapshots from public, anon, authenticated;
grant select, insert, delete on table private.backup_snapshots to service_role;

create or replace function private.create_backup_snapshot()
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  backup_id bigint;
begin
  insert into private.backup_snapshots (snapshot, row_counts)
  values (
    jsonb_build_object(
      'apps', coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at) from private.apps t), '[]'::jsonb),
      'customers', coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at) from private.customers t), '[]'::jsonb),
      'licenses', coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at) from private.licenses t), '[]'::jsonb),
      'payments', coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at) from private.payments t), '[]'::jsonb),
      'audit_log', coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at) from private.audit_log t), '[]'::jsonb),
      'admin_users', coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at) from private.admin_users t), '[]'::jsonb)
    ),
    jsonb_build_object(
      'apps', (select count(*) from private.apps),
      'customers', (select count(*) from private.customers),
      'licenses', (select count(*) from private.licenses),
      'payments', (select count(*) from private.payments),
      'audit_log', (select count(*) from private.audit_log),
      'admin_users', (select count(*) from private.admin_users)
    )
  )
  returning id into backup_id;

  delete from private.backup_snapshots
  where id not in (select id from private.backup_snapshots order by created_at desc limit 30);

  return backup_id;
end;
$$;

revoke all on function private.create_backup_snapshot() from public, anon, authenticated;
grant execute on function private.create_backup_snapshot() to postgres, service_role;

select cron.schedule(
  'licencias-pro-daily-backup',
  '30 4 * * *',
  'select private.create_backup_snapshot();'
);

select private.create_backup_snapshot() as initial_backup_id;
