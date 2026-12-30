-- MAXFLIX TV — canais premium: fornecedor licenciado, EPG, disponibilidade,
-- autorização individual/plano, demonstração por canal e verificação periódica.
-- Rodar uma vez no SQL Editor do Supabase. Preços/planos não são alterados.

alter table public.materials
  add column if not exists tvg_id text,
  add column if not exists epg_id text,
  add column if not exists category text not null default 'Entretenimento',
  add column if not exists kind text not null default 'channel'
    check (kind in ('channel','movie','series')),
  add column if not exists provider text not null default '',
  add column if not exists availability text not null default 'unknown'
    check (availability in ('online','offline','unknown','checking')),
  add column if not exists last_checked_at timestamptz,
  add column if not exists check_error text,
  add column if not exists demo_enabled boolean not null default false,
  add column if not exists demo_seconds int not null default 60
    check (demo_seconds between 10 and 3600),
  add column if not exists access_level text not null default 'subscriber'
    check (access_level in ('subscriber','admin','free','disabled')),
  add column if not exists sort_order int not null default 0,
  add column if not exists updated_at timestamptz not null default now();

update public.materials set category = coalesce(nullif(group_name,''),'Entretenimento')
  where category = 'Entretenimento' and group_name is not null;
update public.materials set epg_id = tvg_id where epg_id is null and tvg_id is not null;

-- Dedupe por URL (mantém o mais antigo) antes do índice único de importação.
delete from public.materials a using public.materials b
  where a.url = b.url and a.created_at > b.created_at;
create unique index if not exists materials_url_unique on public.materials(url);
create index if not exists materials_grade_idx
  on public.materials(enabled, kind, category, sort_order, name);
create index if not exists materials_epg_idx on public.materials(epg_id);

create table if not exists public.material_plans(
  material_id uuid not null references public.materials(id) on delete cascade,
  plan_id text not null references public.plans(id) on delete cascade,
  primary key(material_id, plan_id));

create table if not exists public.material_permissions(
  material_id uuid not null references public.materials(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  granted_by uuid references auth.users(id),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  primary key(material_id, user_id));

create table if not exists public.epg_programs(
  id uuid primary key default gen_random_uuid(),
  material_id uuid references public.materials(id) on delete cascade,
  epg_id text not null,
  title text not null,
  description text not null default '',
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  source text not null default '',
  created_at timestamptz not null default now(),
  check (ends_at > starts_at));
create index if not exists epg_now_idx on public.epg_programs(epg_id, starts_at, ends_at);
create index if not exists epg_material_idx on public.epg_programs(material_id, starts_at);

create table if not exists public.channel_health_checks(
  id uuid primary key default gen_random_uuid(),
  material_id uuid not null references public.materials(id) on delete cascade,
  status text not null check (status in ('online','offline')),
  http_status int, latency_ms int, error text,
  checked_at timestamptz not null default now());
create index if not exists health_material_idx
  on public.channel_health_checks(material_id, checked_at desc);

create table if not exists public.demo_sessions(
  id uuid primary key default gen_random_uuid(),
  material_id uuid not null references public.materials(id) on delete cascade,
  fingerprint_hash text not null,
  user_id uuid references auth.users(id) on delete set null,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  unique(material_id, fingerprint_hash));

insert into public.settings(key,value) values
  ('channels_config','{"check_interval_minutes":30,"demo_seconds":60}')
on conflict(key) do nothing;

-- Acesso real: admin, canal grátis, permissão individual vigente ou
-- assinatura ativa (paga e dentro do vencimento) com plano compatível.
-- Sem linhas em material_plans = todos os planos pagos acessam.
create or replace function public.can_access_material(p_material uuid, p_user uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(
    select 1 from public.materials m
    where m.id = p_material and m.enabled and m.access_level <> 'disabled'
      and (
        exists(select 1 from public.profiles p where p.id = p_user and p.role = 'admin')
        or m.access_level = 'free'
        or exists(select 1 from public.material_permissions mp
                  where mp.material_id = m.id and mp.user_id = p_user
                    and (mp.expires_at is null or mp.expires_at > now()))
        or (m.access_level = 'subscriber'
            and exists(select 1 from public.subscriptions s
                       where s.user_id = p_user and s.status = 'active'
                         and s.expires_at > now()
                         and (not exists(select 1 from public.material_plans mpl
                                         where mpl.material_id = m.id)
                              or exists(select 1 from public.material_plans mpl
                                        where mpl.material_id = m.id
                                          and mpl.plan_id = s.plan_id))))
      )) $$;
revoke all on function public.can_access_material(uuid,uuid) from public, anon;
grant execute on function public.can_access_material(uuid,uuid) to authenticated;

create or replace function public.admin_user_by_email(p_email text)
returns table(id uuid, email text, name text)
language sql stable security definer set search_path=public as $$
  select u.id, u.email::text, coalesce(p.name,'')
  from auth.users u left join public.profiles p on p.id = u.id
  where public.is_admin() and lower(u.email) = lower(trim(p_email)) limit 1 $$;
revoke all on function public.admin_user_by_email(text) from public, anon;
grant execute on function public.admin_user_by_email(text) to authenticated;

alter table public.material_plans enable row level security;
alter table public.material_permissions enable row level security;
alter table public.epg_programs enable row level security;
alter table public.channel_health_checks enable row level security;
alter table public.demo_sessions enable row level security;

-- Grade pública (visitante vê nome/logo/categoria/EPG com cadeado; nunca URL).
revoke select on public.materials from anon, authenticated;
grant select(id,name,group_name,logo_url,enabled,tvg_id,epg_id,category,kind,provider,
  availability,last_checked_at,demo_enabled,demo_seconds,access_level,sort_order)
  on public.materials to anon, authenticated;
grant insert, update, delete on public.materials to authenticated; -- RLS: só admin
drop policy if exists materials_public_grade on public.materials;
create policy materials_public_grade on public.materials for select
  using(enabled and access_level in ('subscriber','free'));
drop policy if exists materials_subscriber_read on public.materials;
create policy materials_subscriber_read on public.materials for select
  using(public.is_admin() or (enabled and public.has_active_subscription(auth.uid())));

drop policy if exists material_plans_read on public.material_plans;
create policy material_plans_read on public.material_plans for select using(true);
drop policy if exists material_plans_admin on public.material_plans;
create policy material_plans_admin on public.material_plans for all
  using(public.is_admin()) with check(public.is_admin());
grant select on public.material_plans to anon, authenticated;
grant insert, update, delete on public.material_plans to authenticated;

drop policy if exists material_permissions_read on public.material_permissions;
create policy material_permissions_read on public.material_permissions for select
  using(user_id = auth.uid() or public.is_admin());
drop policy if exists material_permissions_admin on public.material_permissions;
create policy material_permissions_admin on public.material_permissions for all
  using(public.is_admin()) with check(public.is_admin());
grant select, insert, update, delete on public.material_permissions to authenticated;

drop policy if exists epg_public_read on public.epg_programs;
create policy epg_public_read on public.epg_programs for select using(true);
drop policy if exists epg_admin_write on public.epg_programs;
create policy epg_admin_write on public.epg_programs for all
  using(public.is_admin()) with check(public.is_admin());
grant select on public.epg_programs to anon, authenticated;
grant insert, update, delete on public.epg_programs to authenticated;

drop policy if exists health_admin_read on public.channel_health_checks;
create policy health_admin_read on public.channel_health_checks for select
  using(public.is_admin());
grant select on public.channel_health_checks to authenticated;
-- demo_sessions e health: escrita só Edge Function (service_role).

-- Verificação periódica automática (opcional, se pg_cron + pg_net estiverem
-- ativos no projeto): agende POST para a Edge Function verificar-canais com
-- header x-cron-secret = segredo CHANNEL_CHECK_SECRET configurado nas
-- Edge Functions. Exemplo (troque URL/segredo e descomente):
-- select cron.schedule('maxflix-verificar-canais','*/30 * * * *', $$
--   select net.http_post(
--     url := 'https://rampcaaoeaadhvgrmqbm.supabase.co/functions/v1/verificar-canais',
--     headers := jsonb_build_object('Content-Type','application/json',
--                                   'x-cron-secret','TROQUE-PELO-SEGREDO'),
--     body := '{"limit":200}'::jsonb); $$);

-- Relatório completo de importação: cada item encontrado, com status e
-- motivo individual. Pendente de autorização NÃO entra na grade pública.
alter table public.materials
  add column if not exists import_status text not null default 'imported'
    check (import_status in ('imported','duplicate','incompatible','unavailable','pending_authorization')),
  add column if not exists block_reason text;
create table if not exists public.import_reports(
  id uuid primary key default gen_random_uuid(),
  filename text not null default '', provider text not null default '',
  found int not null default 0, imported int not null default 0,
  excluded int not null default 0, duplicates int not null default 0,
  incompatible int not null default 0, unavailable int not null default 0,
  pending_authorization int not null default 0,
  rights_confirmed boolean not null default false,
  license_note text not null default '',
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now());
create table if not exists public.import_items(
  id uuid primary key default gen_random_uuid(),
  report_id uuid references public.import_reports(id) on delete cascade,
  material_id uuid references public.materials(id) on delete set null,
  name text not null, category text not null default 'Entretenimento',
  group_name text not null default 'Geral', logo_url text,
  tvg_id text, epg_id text, kind text not null default 'channel',
  url text not null,
  status text not null check (status in
    ('imported','duplicate','incompatible','unavailable','pending_authorization')),
  reason text not null default '',
  availability text not null default 'unknown'
    check (availability in ('online','offline','unknown','checking')),
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());
create index if not exists import_items_report_idx on public.import_items(report_id, status);
create index if not exists import_items_status_idx on public.import_items(status, created_at desc);
alter table public.import_reports enable row level security;
alter table public.import_items enable row level security;
-- Só admin lê/escreve relatório (contém URL); visitante/assinante nunca.
drop policy if exists import_reports_admin on public.import_reports;
create policy import_reports_admin on public.import_reports for all
  using(public.is_admin()) with check(public.is_admin());
drop policy if exists import_items_admin on public.import_items;
create policy import_items_admin on public.import_items for all
  using(public.is_admin()) with check(public.is_admin());
grant select, insert, update, delete on public.import_reports, public.import_items to authenticated;
