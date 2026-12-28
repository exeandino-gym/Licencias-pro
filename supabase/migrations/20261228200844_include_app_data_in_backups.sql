-- Extend daily logical snapshots to include per-license synchronized app data.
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
      'admin_users', coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at) from private.admin_users t), '[]'::jsonb),
      'app_data', coalesce((select jsonb_agg(to_jsonb(t) order by t.updated_at) from private.app_data t), '[]'::jsonb)
    ),
    jsonb_build_object(
      'apps', (select count(*) from private.apps),
      'customers', (select count(*) from private.customers),
      'licenses', (select count(*) from private.licenses),
      'payments', (select count(*) from private.payments),
      'audit_log', (select count(*) from private.audit_log),
      'admin_users', (select count(*) from private.admin_users),
      'app_data', (select count(*) from private.app_data)
    )
  )
  returning id into backup_id;

  delete from private.backup_snapshots
  where id not in (select id from private.backup_snapshots order by created_at desc limit 30);

  return backup_id;
end;
$$;
select private.create_backup_snapshot() as updated_backup_id;
