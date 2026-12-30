-- MAXFLIX TV — automação Mercado Pago: estados, taxas, auditoria.
-- Rodar uma vez no SQL Editor do Supabase. Preços/planos não mudam.
-- Conta admin vitalícia não é tocada por esta migração.

alter table public.orders drop constraint if exists orders_state_check;
alter table public.orders add constraint orders_state_check
  check(state in ('pending','processing','paid','rejected','cancelled',
                  'expired','refunded','contested'));
alter table public.orders
  add column if not exists provider_status text,
  add column if not exists status_detail text,
  add column if not exists payment_method text,
  add column if not exists payer_email text,
  add column if not exists fee_cents int not null default 0,
  add column if not exists net_cents int,
  add column if not exists expires_at timestamptz;
create index if not exists orders_user_idx on public.orders(user_id, created_at desc);
create index if not exists orders_state_idx on public.orders(state, created_at desc);

alter table public.purchases
  add column if not exists fee_cents int not null default 0,
  add column if not exists net_cents int,
  add column if not exists payment_method text,
  add column if not exists provider_status text;
update public.purchases set net_cents = amount_cents where net_cents is null;

alter table public.provider_events
  add column if not exists payload jsonb;

create table if not exists public.audit_log(
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references auth.users(id) on delete set null,
  target_user_id uuid,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now());
create index if not exists audit_created_idx on public.audit_log(created_at desc);
alter table public.audit_log enable row level security;
drop policy if exists audit_admin_read on public.audit_log;
create policy audit_admin_read on public.audit_log for select
  using(public.is_admin());
grant select on public.audit_log to authenticated;
-- escrita só Edge Function service_role (webhook/status/admin-financeiro)

-- Assinante lê os próprios pedidos/histórico; admin lê tudo (policies já existem,
-- reforça grants de leitura para o frontend).
grant select on public.orders, public.purchases, public.subscriptions to authenticated;

insert into public.settings(key,value) values
  ('payments_config','{"provider":"mercadopago","mode":"sandbox","live_approved":false}')
on conflict(key) do nothing;
