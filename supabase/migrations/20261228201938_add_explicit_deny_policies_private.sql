-- Explicit deny policies: service_role uses server-side functions and bypasses RLS.
-- Browser roles can never directly read or mutate private business tables.
do $$
declare t text;
begin
  foreach t in array array['admin_users','app_data','apps','audit_log','backup_snapshots','customers','licenses','payments']
  loop
    execute format('create policy deny_direct_api_access on private.%I for all to anon, authenticated using (false) with check (false)', t);
  end loop;
end $$;
