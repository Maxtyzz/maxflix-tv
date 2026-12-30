-- MAXFLIX TV — suporte: Muse responde na hora; não resolvido vira chamado.
create table if not exists public.support_tickets(
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  email text,
  name text not null default '',
  question text not null,
  auto_answer text not null default '',
  topic text not null default 'outro',
  status text not null default 'open'
    check(status in ('open','auto_answered','answered','closed')),
  admin_reply text,
  created_at timestamptz not null default now(),
  answered_at timestamptz);
create index if not exists support_tickets_status_idx
  on public.support_tickets(status, created_at desc);
alter table public.support_tickets enable row level security;
drop policy if exists support_tickets_own_read on public.support_tickets;
create policy support_tickets_own_read on public.support_tickets for select
  using(user_id = auth.uid() or public.is_admin());
grant select on public.support_tickets to authenticated;
-- escrita só Edge Function service_role (anti-spam/resposta no servidor)
