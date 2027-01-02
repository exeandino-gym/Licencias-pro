-- Run only in an isolated Supabase test database after applying migrations.
-- This test rolls back all fixture and payment writes.
begin;

do $test$
declare
  v_app_id uuid;
  v_customer_id uuid;
  v_license_id uuid;
  v_key uuid := gen_random_uuid();
  v_paid_at timestamptz := now();
  v_first jsonb;
  v_retry jsonb;
  v_first_payment_id uuid;
  v_retry_payment_id uuid;
  v_payment_count integer;
  v_expiry_after_first timestamptz;
  v_expiry_after_retry timestamptz;
  v_reuse_rejected boolean := false;
begin
  insert into private.apps(app_key, name, status)
  values ('IDEMPOTENCY_' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)), 'Idempotency test', 'active')
  returning id into v_app_id;

  insert into private.customers(customer_name, status)
  values ('Idempotency test fixture', 'active')
  returning id into v_customer_id;

  insert into private.licenses(
    app_id, customer_id, code_hash, code_hint, status, starts_at, expires_at,
    installation_paid, currency, grace_days
  ) values (
    v_app_id, v_customer_id, md5(gen_random_uuid()::text), 'TEST', 'active',
    now() - interval '2 months', now() - interval '1 day', false, 'ARS', 0
  ) returning id into v_license_id;

  v_first := private.record_payment_idempotent(
    v_license_id, 12000, 'renewal', 'Transferencia', v_paid_at,
    'idempotency test', v_key
  );
  select (v_first->'payment'->>'id')::uuid into v_first_payment_id;
  select expires_at into v_expiry_after_first from private.licenses where id=v_license_id;

  v_retry := private.record_payment_idempotent(
    v_license_id, 12000, 'renewal', 'Transferencia', v_paid_at,
    'idempotency test', v_key
  );
  select (v_retry->'payment'->>'id')::uuid into v_retry_payment_id;
  select count(*) into v_payment_count from private.payments where idempotency_key=v_key;
  select expires_at into v_expiry_after_retry from private.licenses where id=v_license_id;

  if v_first_payment_id is distinct from v_retry_payment_id then
    raise exception 'FAIL: retry returned a different payment id';
  end if;
  if v_payment_count <> 1 then
    raise exception 'FAIL: retry inserted more than one payment';
  end if;
  if v_expiry_after_first is distinct from v_expiry_after_retry then
    raise exception 'FAIL: retry extended the license more than once';
  end if;
  if coalesce((v_retry->>'idempotent_replay')::boolean,false) is not true then
    raise exception 'FAIL: retry was not identified as an idempotent replay';
  end if;

  begin
    perform private.record_payment_idempotent(
      v_license_id, 13000, 'renewal', 'Transferencia', v_paid_at,
      'idempotency test', v_key
    );
  exception when others then
    if sqlerrm = 'idempotency_key_reused_with_different_payload' then
      v_reuse_rejected := true;
    else
      raise;
    end if;
  end;

  if not v_reuse_rejected then
    raise exception 'FAIL: key reuse with a different payload was not rejected';
  end if;

  raise notice 'PASS: one payment only, same payment returned on retry, expiry unchanged, payload mismatch rejected';
end;
$test$;

rollback;
