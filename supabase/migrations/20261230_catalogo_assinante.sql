-- Grade para assinante ativo/admin SEM expor URL (grant só das colunas da grade).
revoke select on public.materials from authenticated;
grant select(id,name,group_name,logo_url,enabled) on public.materials to authenticated;
grant insert, update, delete on public.materials to authenticated; -- RLS: só admin escreve
drop policy if exists materials_subscriber_read on public.materials;
create policy materials_subscriber_read on public.materials for select
  using(enabled and (public.is_admin() or public.has_active_subscription(auth.uid())));
-- URL só para o admin, via função (assinante continua pela Edge Function entregar-material)
create or replace function public.admin_material_url(p_id uuid) returns text
language sql stable security definer set search_path=public as $$
  select url from public.materials where id=p_id and public.is_admin() $$;
revoke all on function public.admin_material_url(uuid) from public, anon;
grant execute on function public.admin_material_url(uuid) to authenticated;
