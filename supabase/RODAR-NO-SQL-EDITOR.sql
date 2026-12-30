-- MaxFlix TV — schema Supabase (colar no SQL Editor do Supabase e executar)
-- Planos travados aqui e nas Edge Functions. O navegador nunca define preço.
create extension if not exists pgcrypto;

create table if not exists public.plans(
  id text primary key, name text not null,
  price_cents int not null check(price_cents>0),
  duration_months int not null check(duration_months>0),
  enabled boolean not null default true);
insert into public.plans(id,name,price_cents,duration_months) values
 ('mensal','Mensal',999,1),('trimestral','Trimestral',2690,3),
 ('semestral','Semestral',4990,6),('anual','Anual',8990,12)
on conflict(id) do update set name=excluded.name,
  price_cents=excluded.price_cents,duration_months=excluded.duration_months;

create table if not exists public.profiles(
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null default '', role text not null default 'customer'
    check(role in ('customer','admin')),
  privacy_consent_at timestamptz, created_at timestamptz not null default now());

create table if not exists public.orders(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_id text not null references public.plans(id),
  expected_cents int not null, currency text not null default 'BRL',
  provider_preference_id text, provider_payment_id text unique,
  state text not null default 'pending'
    check(state in ('pending','paid','refunded','canceled')),
  applied_at timestamptz, created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());

create table if not exists public.subscriptions(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  plan_id text references public.plans(id),
  status text not null default 'inactive'
    check(status in ('active','inactive','canceled')),
  starts_at timestamptz, expires_at timestamptz, canceled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());

-- url fica privada: nenhuma policy de leitura para cliente (só Edge Function service_role)
create table if not exists public.materials(
  id uuid primary key default gen_random_uuid(),
  name text not null, group_name text not null default 'Geral',
  logo_url text, url text not null,
  enabled boolean not null default false,
  rights_verified_at timestamptz, license_note text,
  created_at timestamptz not null default now());

create table if not exists public.provider_events(
  event_id text primary key, status text,
  received_at timestamptz not null default now());

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path=public as $$
  select exists(select 1 from public.profiles where id=auth.uid() and role='admin') $$;

create or replace function public.has_active_subscription(p_user uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(select 1 from public.subscriptions
    where user_id=p_user and status='active' and expires_at>now()) $$;

-- cria perfil ao cadastrar (role sempre customer; admin só na mão pelo SQL Editor)
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path=public as $$
begin
  insert into public.profiles(id,name,privacy_consent_at)
  values(new.id, coalesce(new.raw_user_meta_data->>'name',''), now())
  on conflict(id) do nothing;
  insert into public.subscriptions(user_id) values(new.id)
  on conflict(user_id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

alter table public.plans enable row level security;
alter table public.profiles enable row level security;
alter table public.orders enable row level security;
alter table public.subscriptions enable row level security;
alter table public.materials enable row level security;
alter table public.provider_events enable row level security;

drop policy if exists plans_read on public.plans;
create policy plans_read on public.plans for select using(enabled);
drop policy if exists profiles_own_read on public.profiles;
create policy profiles_own_read on public.profiles for select
  using(id=auth.uid() or public.is_admin());
drop policy if exists profiles_own_update on public.profiles;
create policy profiles_own_update on public.profiles for update
  using(id=auth.uid()) with check(id=auth.uid() and role='customer');
drop policy if exists orders_own_read on public.orders;
create policy orders_own_read on public.orders for select
  using(user_id=auth.uid() or public.is_admin());
drop policy if exists subs_own_read on public.subscriptions;
create policy subs_own_read on public.subscriptions for select
  using(user_id=auth.uid() or public.is_admin());
-- materials/provider_events: sem leitura de cliente; admin gerencia materials
drop policy if exists materials_admin_all on public.materials;
create policy materials_admin_all on public.materials for all
  using(public.is_admin()) with check(public.is_admin());
-- orders/subscriptions/plans: escrita só service_role (Edge Functions), sem policy de insert/update p/ cliente

-- Para virar admin (troque o e-mail e rode uma vez no SQL Editor):
-- update public.profiles set role='admin'
--  where id=(select id from auth.users where email='SEU-EMAIL@exemplo.com');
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
