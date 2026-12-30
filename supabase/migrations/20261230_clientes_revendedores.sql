-- MaxFlix: clientes que compraram + revendedores (rodar DEPOIS do schema base)
create table if not exists public.settings(
  key text primary key, value text not null, updated_at timestamptz not null default now());
insert into public.settings(key,value) values
 ('reseller_percent','30'),('owner_percent','70')
on conflict(key) do nothing;

create table if not exists public.resellers(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  code text not null unique check(code ~ '^[a-z0-9-]{3,30}$'),
  pix_key text not null default '',
  percent_override int check(percent_override between 0 and 90),
  status text not null default 'pending' check(status in ('pending','approved','suspended')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());

alter table public.orders add column if not exists reseller_id uuid references public.resellers(id);
alter table public.orders add column if not exists ref_code text;

-- Histórico permanente de quem comprou (snapshot: não some se perfil mudar)
create table if not exists public.purchases(
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id),
  user_id uuid not null, customer_name text not null default '',
  customer_email text not null default '', plan_id text not null,
  amount_cents int not null, reseller_id uuid references public.resellers(id),
  ref_code text, reseller_percent int not null default 0,
  commission_cents int not null default 0, owner_cents int not null default 0,
  status text not null default 'paid' check(status in ('paid','refunded')),
  commission_status text not null default 'pending'
    check(commission_status in ('none','pending','paid','void')),
  paid_at timestamptz not null default now(), refunded_at timestamptz,
  commission_paid_at timestamptz);
create index if not exists purchases_paid_idx on public.purchases(paid_at desc);
create index if not exists purchases_reseller_idx on public.purchases(reseller_id,commission_status);

alter table public.settings enable row level security;
alter table public.resellers enable row level security;
alter table public.purchases enable row level security;

drop policy if exists settings_read on public.settings;
create policy settings_read on public.settings for select using(true);
drop policy if exists settings_admin on public.settings;
create policy settings_admin on public.settings for update
  using(public.is_admin()) with check(public.is_admin());

drop policy if exists resellers_read on public.resellers;
create policy resellers_read on public.resellers for select
  using(user_id=auth.uid() or public.is_admin());
drop policy if exists resellers_insert_own on public.resellers;
create policy resellers_insert_own on public.resellers for insert
  with check(user_id=auth.uid() and status='pending' and percent_override is null);
drop policy if exists resellers_admin_update on public.resellers;
create policy resellers_admin_update on public.resellers for update
  using(public.is_admin()) with check(public.is_admin());

drop policy if exists purchases_read on public.purchases;
create policy purchases_read on public.purchases for select using(
  user_id=auth.uid() or public.is_admin()
  or exists(select 1 from public.resellers r where r.id=reseller_id and r.user_id=auth.uid()));
drop policy if exists purchases_admin_update on public.purchases;
create policy purchases_admin_update on public.purchases for update
  using(public.is_admin()) with check(public.is_admin());
-- purchases/settings/resellers: criação de venda só Edge Function service_role (webhook)
