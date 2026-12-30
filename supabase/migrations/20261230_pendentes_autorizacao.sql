-- MAXFLIX TV — importação técnica separada da aprovação de direitos.
-- Canal pendente de autorização fica CADASTRADO em materials
-- (enabled=false, import_status='pending_authorization'), invisível ao
-- cliente e sem entrega de URL, para interface/categorias/EPG/
-- verificação andarem sem esperar licença. Publica só quando o admin
-- aprova a licença do fornecedor (uma por fornecedor, reutilizável
-- para vários canais — admin_license_notes + admin_approve_pending).
-- Não altera Mercado Pago, planos, preços ou assinaturas.

create index if not exists materials_pending_provider_idx
  on public.materials(provider, import_status)
  where import_status = 'pending_authorization';

-- Admin lê status/motivo no painel (RLS admin_all já limita a linha;
-- cliente só enxerga linha publicada, onde import_status='imported').
grant select(import_status, block_reason, rights_verified_at)
  on public.materials to authenticated;

-- Grade pública/assinante: pendente fora, mesmo se enabled for ligado
-- na mão por engano (defesa em profundidade; admin segue via admin_all).
drop policy if exists materials_public_grade on public.materials;
create policy materials_public_grade on public.materials for select
  using(enabled and access_level in ('subscriber','free')
        and import_status <> 'pending_authorization');
drop policy if exists materials_subscriber_read on public.materials;
create policy materials_subscriber_read on public.materials for select
  using(enabled and import_status <> 'pending_authorization'
        and (public.is_admin() or public.has_active_subscription(auth.uid())));

-- Acesso real: pendente nunca libera URL (admin, grátis, permissão
-- individual ou assinatura — nenhum caminho publica pendente).
create or replace function public.can_access_material(p_material uuid, p_user uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(
    select 1 from public.materials m
    where m.id = p_material and m.enabled and m.access_level <> 'disabled'
      and m.import_status <> 'pending_authorization'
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

-- Aprovar a licença de UM fornecedor libera TODOS os pendentes dele de
-- uma vez (mesma nota reutilizada), sem pedir canal por canal.
-- Retorna quantos canais foram publicados.
create or replace function public.admin_approve_pending(
  p_provider text, p_license_note text)
returns int language plpgsql security definer set search_path=public as $$
declare n int;
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if nullif(trim(coalesce(p_license_note,'')),'') is null then
    raise exception 'license_note_required';
  end if;
  with approved as (
    update public.materials m
       set enabled = true,
           import_status = 'imported',
           block_reason = null,
           rights_verified_at = now(),
           license_note = trim(p_license_note),
           provider = coalesce(nullif(trim(m.provider),''), trim(coalesce(p_provider,''))),
           updated_at = now()
     where m.import_status = 'pending_authorization'
       and lower(trim(m.provider)) = lower(trim(coalesce(p_provider,'')))
    returning m.id)
  , items as (
    update public.import_items i
       set status = 'imported',
           reason = 'Autorização aprovada pelo admin (licença do fornecedor): '
                    || trim(p_license_note),
           updated_at = now()
     where i.status = 'pending_authorization'
       and i.material_id in (select id from approved)
    returning i.id)
  select count(*) into n from approved;
  return n;
end $$;
revoke all on function public.admin_approve_pending(text,text) from public, anon;
grant execute on function public.admin_approve_pending(text,text) to authenticated;
