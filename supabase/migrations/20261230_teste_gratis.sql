-- MAXFLIX TV — teste grátis (padrão 1h), separado da demonstração de 60s.
-- 1 por conta e 1 por e-mail. Contador começa na primeira reprodução.
create table if not exists public.free_trials(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  email text not null unique,
  name text not null default '',
  ref_code text,
  reseller_id uuid references public.resellers(id),
  duration_minutes int not null default 60 check(duration_minutes in (30,60,120,360)),
  status text not null default 'pending'
    check(status in ('pending','active','expired','converted')),
  fingerprint_hash text,
  created_at timestamptz not null default now(),
  first_play_at timestamptz,
  expires_at timestamptz,
  converted_order_id uuid references public.orders(id),
  converted_at timestamptz);
create index if not exists free_trials_status_idx on public.free_trials(status, created_at desc);
create index if not exists free_trials_ref_idx on public.free_trials(ref_code);
alter table public.free_trials enable row level security;
drop policy if exists free_trials_own_read on public.free_trials;
create policy free_trials_own_read on public.free_trials for select
  using(user_id = auth.uid() or public.is_admin());
grant select on public.free_trials to authenticated;
-- escrita só Edge Function service_role (elegibilidade/antiabuso no servidor)

insert into public.settings(key,value) values
  ('trial_config','{"minutes":60,"enabled":true}')
on conflict(key) do nothing;
