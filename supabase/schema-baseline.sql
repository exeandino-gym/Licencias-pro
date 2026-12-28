-- BASELINE DE REFERENCIA PARA UN PROYECTO SUPABASE NUEVO.
-- No ejecutar sobre el proyecto activo: sus tablas originales ya existen.
-- En un proyecto nuevo: ejecutar este archivo primero y luego las migraciones
-- numeradas de supabase/migrations en orden ascendente.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create table if not exists private.apps (
  id uuid primary key default gen_random_uuid(),
  app_key text not null unique,
  name text not null,
  description text,
  status text not null default 'active' check (status in ('active','inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists private.customers (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null,
  contact_name text,
  email text,
  phone text,
  notes text,
  status text not null default 'active' check (status in ('active','inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists private.licenses (
  id uuid primary key default gen_random_uuid(),
  app_id uuid not null references private.apps(id),
  customer_id uuid not null references private.customers(id),
  code_hash text not null unique,
  code_hint text not null,
  status text not null default 'pending' check (status in ('trial','active','blocked','expired','cancelled','pending')),
  starts_at timestamptz,
  expires_at timestamptz,
  trial_ends_at timestamptz,
  installation_paid boolean not null default false,
  monthly_price numeric,
  currency char(3) not null default 'ARS',
  grace_days integer not null default 0 check (grace_days between 0 and 30),
  blocked_at timestamptz,
  block_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists private.payments (
  id uuid primary key default gen_random_uuid(),
  license_id uuid not null references private.licenses(id),
  amount numeric not null check (amount > 0),
  currency char(3) not null default 'ARS',
  payment_type text not null check (payment_type in ('installation','subscription','renewal','other')),
  payment_method text,
  paid_at timestamptz not null default now(),
  period_start date,
  period_end date,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists private.audit_log (
  id bigint generated always as identity primary key,
  actor text not null default 'admin',
  action text not null,
  entity_type text not null,
  entity_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists private.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  notes text
);

alter table private.apps enable row level security;
alter table private.customers enable row level security;
alter table private.licenses enable row level security;
alter table private.payments enable row level security;
alter table private.audit_log enable row level security;
alter table private.admin_users enable row level security;

revoke all on all tables in schema private from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema private to service_role;
grant usage, select on all sequences in schema private to service_role;

-- Explicit deny policies for browser roles; server functions use service_role.
do $$
declare t text;
begin
  foreach t in array array['admin_users','apps','customers','licenses','payments','audit_log']
  loop
    execute format('create policy deny_direct_api_access on private.%I for all to anon, authenticated using (false) with check (false)', t);
  end loop;
end $$;
