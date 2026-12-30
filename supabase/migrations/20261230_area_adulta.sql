-- MAXFLIX TV — área +18 separada: PIN com hash, sessão curta, addons isolados.
-- Nada do catálogo +18 é legível pelo frontend: só Edge Function area-adulta
-- (service_role), após assinatura ativa + maioridade + PIN validado.
create table if not exists public.adult_pins(
  user_id uuid primary key references auth.users(id) on delete cascade,
  pin_hash text not null,
  pin_salt text not null,
  age_confirmed_at timestamptz not null,
  failed_attempts int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());
create table if not exists public.adult_sessions(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null);
create index if not exists adult_sessions_user_idx on public.adult_sessions(user_id, expires_at);
create table if not exists public.adult_addons(
  id uuid primary key default gen_random_uuid(),
  name text not null default 'Addon +18',
  manifest_url text not null unique,
  version text not null default '',
  enabled boolean not null default false,
  rights_confirmed boolean not null default false,
  license_note text not null default '',
  plans text[] not null default '{}',
  block_reason text not null default '',
  availability text not null default 'unknown'
    check(availability in ('online','offline','unknown')),
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());
alter table public.adult_pins enable row level security;
alter table public.adult_sessions enable row level security;
alter table public.adult_addons enable row level security;
-- Sem policies/grants para anon/authenticated: hash, sessão e catálogo +18
-- nunca vão para o navegador; acesso só pela Edge Function com service_role.
revoke all on public.adult_pins, public.adult_sessions, public.adult_addons
  from anon, authenticated;
insert into public.settings(key,value) values
  ('adult_config','{"enabled":true,"idle_minutes":5,"max_attempts":5,"lock_minutes":15}')
on conflict(key) do nothing;
