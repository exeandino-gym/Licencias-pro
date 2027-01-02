-- Idempotent payment recording. Validated in an isolated Supabase project; not applied to production.
begin;

alter table private.payments
  add column if not exists idempotency_key uuid;

create unique index if not exists payments_idempotency_key_uidx
  on private.payments (idempotency_key)
  where idempotency_key is not null;

create or replace function private.record_payment_idempotent(
  p_license_id uuid,
  p_amount numeric,
  p_payment_type text,
  p_payment_method text,
  p_paid_at timestamptz,
  p_notes text,
  p_idempotency_key uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_license private.licenses%rowtype;
  v_payment private.payments%rowtype;
  v_start timestamptz;
  v_end timestamptz;
  v_now timestamptz := coalesce(p_paid_at, now());
begin
  if p_idempotency_key is null then
    raise exception 'idempotency_key_required';
  end if;
  if p_license_id is null or p_amount is null or p_amount <= 0 or p_amount > 1000000000 then
    raise exception 'invalid_payment';
  end if;
  if p_payment_type not in ('installation','subscription','renewal','other') then
    raise exception 'invalid_payment_type';
  end if;

  select * into v_license
  from private.licenses
  where id = p_license_id
  for update;

  if not found then
    raise exception 'license_not_found';
  end if;

  if p_payment_type in ('subscription','renewal') then
    v_start := case when v_license.expires_at > now() then v_license.expires_at else now() end;
    v_end := v_start + interval '1 month';
  end if;

  begin
    insert into private.payments (
      license_id, amount, payment_type, payment_method, paid_at,
      period_start, period_end, notes, idempotency_key
    ) values (
      p_license_id, p_amount, p_payment_type, nullif(p_payment_method, ''),
      v_now,
      case when v_start is null then null else v_start::date end,
      case when v_end is null then null else v_end::date end,
      nullif(p_notes, ''), p_idempotency_key
    )
    returning * into v_payment;
  exception when unique_violation then
    select * into v_payment
    from private.payments
    where idempotency_key = p_idempotency_key;

    if not found then
      raise;
    end if;

    if v_payment.license_id is distinct from p_license_id
       or v_payment.amount is distinct from p_amount
       or v_payment.payment_type is distinct from p_payment_type
       or v_payment.payment_method is distinct from nullif(p_payment_method, '')
       or v_payment.paid_at is distinct from v_now
       or v_payment.notes is distinct from nullif(p_notes, '') then
      raise exception 'idempotency_key_reused_with_different_payload';
    end if;

    select * into v_license
    from private.licenses
    where id = v_payment.license_id;

    return jsonb_build_object(
      'payment', to_jsonb(v_payment),
      'license', jsonb_build_object('id',v_license.id,'status',v_license.status,'expires_at',v_license.expires_at,'installation_paid',v_license.installation_paid,'blocked_at',v_license.blocked_at,'block_reason',v_license.block_reason),
      'idempotent_replay', true
    );
  end;

  if p_payment_type in ('subscription','renewal') then
    update private.licenses
    set status = 'active',
        starts_at = coalesce(starts_at, now()),
        expires_at = v_end,
        trial_ends_at = null,
        blocked_at = null,
        block_reason = null,
        updated_at = now()
    where id = p_license_id
    returning * into v_license;
  elsif p_payment_type = 'installation' then
    update private.licenses
    set installation_paid = true,
        updated_at = now()
    where id = p_license_id
    returning * into v_license;
  end if;

  return jsonb_build_object(
    'payment', to_jsonb(v_payment),
    'license', jsonb_build_object('id',v_license.id,'status',v_license.status,'expires_at',v_license.expires_at,'installation_paid',v_license.installation_paid,'blocked_at',v_license.blocked_at,'block_reason',v_license.block_reason),
    'idempotent_replay', false
  );
end;
$function$;

revoke all on function private.record_payment_idempotent(uuid,numeric,text,text,timestamptz,text,uuid) from public, anon, authenticated;
grant execute on function private.record_payment_idempotent(uuid,numeric,text,text,timestamptz,text,uuid) to service_role;

commit;
