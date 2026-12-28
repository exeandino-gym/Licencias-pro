-- Restore a validated logical snapshot. The Edge Function restricts execution
-- to the authenticated administrator and creates a fresh snapshot first.
-- The admin_users table is deliberately preserved to avoid locking out the owner.
create or replace function private.restore_backup_snapshot(p_snapshot jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  restored_counts jsonb;
begin
  if p_snapshot is null
     or jsonb_typeof(p_snapshot->'apps') <> 'array'
     or jsonb_typeof(p_snapshot->'customers') <> 'array'
     or jsonb_typeof(p_snapshot->'licenses') <> 'array'
     or jsonb_typeof(p_snapshot->'payments') <> 'array'
     or jsonb_typeof(p_snapshot->'audit_log') <> 'array' then
    raise exception 'Formato de respaldo incompleto o no válido';
  end if;

  delete from private.app_data;
  delete from private.payments;
  delete from private.licenses;
  delete from private.customers;
  delete from private.apps;
  delete from private.audit_log;

  insert into private.apps
  select * from jsonb_populate_recordset(null::private.apps, p_snapshot->'apps');
  insert into private.customers
  select * from jsonb_populate_recordset(null::private.customers, p_snapshot->'customers');
  insert into private.licenses
  select * from jsonb_populate_recordset(null::private.licenses, p_snapshot->'licenses');
  insert into private.payments
  select * from jsonb_populate_recordset(null::private.payments, p_snapshot->'payments');
  insert into private.audit_log overriding system value
  select * from jsonb_populate_recordset(null::private.audit_log, p_snapshot->'audit_log');

  if jsonb_typeof(p_snapshot->'app_data') = 'array' then
    insert into private.app_data
    select * from jsonb_populate_recordset(null::private.app_data, p_snapshot->'app_data');
  end if;

  restored_counts := jsonb_build_object(
    'apps', (select count(*) from private.apps),
    'customers', (select count(*) from private.customers),
    'licenses', (select count(*) from private.licenses),
    'payments', (select count(*) from private.payments),
    'audit_log', (select count(*) from private.audit_log),
    'app_data', (select count(*) from private.app_data),
    'admin_users_preserved', (select count(*) from private.admin_users)
  );
  return restored_counts;
end;
$$;
revoke all on function private.restore_backup_snapshot(jsonb) from public, anon, authenticated;
grant execute on function private.restore_backup_snapshot(jsonb) to postgres, service_role;
