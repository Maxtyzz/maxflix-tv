-- MAXFLIX TV — players incorporados (iframe/embed oficial do fornecedor).
-- Catálogo JSON gerenciado pelo admin; o vídeo nunca é baixado/armazenado e
-- nenhum link privado de transmissão é extraído: o iframe carrega o player
-- original do fornecedor, respeitando as restrições de incorporação dele.
-- URL de embed nunca vai ao navegador no catálogo: só a Edge Function
-- `embeds` (service_role) entrega, após assinatura ativa (e, no +18,
-- maioridade + PIN/sessão adulta válida). Só fornecedor que permite
-- incorporação e uso comercial (rights_confirmed + nota de licença).
create table if not exists public.embed_videos(
  id uuid primary key default gen_random_uuid(),
  title text not null,
  provider text not null default '',
  embed_url text not null unique,
  poster_url text not null default '',
  category text not null default 'Vídeos',
  description text not null default '',
  adult boolean not null default false,
  plans text[] not null default '{}',
  enabled boolean not null default false,
  rights_confirmed boolean not null default false,
  license_note text not null default '',
  sort_order int not null default 0,
  availability text not null default 'unknown'
    check(availability in ('online','offline','unknown')),
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now());
create index if not exists embed_videos_catalog_idx
  on public.embed_videos(adult, enabled, sort_order, created_at);
alter table public.embed_videos enable row level security;
-- Sem policies/grants para anon/authenticated: catálogo e URL só pela
-- Edge Function com service_role (capas +18 nem aparecem antes do PIN).
revoke all on public.embed_videos from anon, authenticated;
grant all on public.embed_videos to service_role;
