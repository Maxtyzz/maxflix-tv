-- MAXFLIX TV — licença simplificada: UMA autorização válida por
-- fornecedor, associada automaticamente a todos os canais dele.
-- Nota de licença é OPCIONAL (não é mais obrigatória por canal nem
-- na importação). Canal autorizado com reprodução compatível
-- (availability <> 'offline') publica automaticamente. Canal já
-- autorizado nunca fica invisível por import_status antigo.
-- Não exclui registros; não altera Mercado Pago/planos/assinaturas.

create table if not exists public.provider_licenses (
  provider_key text primary key,
  provider text not null,
  license_note text not null default '',
  valid boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.provider_licenses enable row level security;
-- Sem policy p/ anon/authenticated: só RPC admin (security definer)
-- e service_role (Edge Functions) acessam.

-- Backfill: fornecedores que já tinham canais autorizados ganham a
-- autorização única, reaproveitando a nota já cadastrada.
insert into public.provider_licenses (provider_key, provider, license_note, valid)
select lower(trim(m.provider)), trim(m.provider),
       coalesce(max(nullif(trim(m.license_note), '')), ''), true
  from public.materials m
 where nullif(trim(m.provider), '') is not null
   and m.rights_verified_at is not null
 group by lower(trim(m.provider)), trim(m.provider)
on conflict (provider_key) do nothing;

-- Corrige autorizado invisível indevidamente: direitos verificados
-- mas status pendente antigo -> publica (se reprodução compatível).
update public.materials
   set enabled = true, import_status = 'imported', block_reason = null,
       updated_at = now()
 where rights_verified_at is not null
   and import_status = 'pending_authorization'
   and coalesce(availability, 'unknown') <> 'offline';

-- Grade/acesso: pendente só barra quem NÃO tem direitos verificados.
drop policy if exists materials_public_grade on public.materials;
create policy materials_public_grade on public.materials for select
  using(enabled and access_level in ('subscriber','free')
        and (import_status <> 'pending_authorization'
             or rights_verified_at is not null));
drop policy if exists materials_subscriber_read on public.materials;
create policy materials_subscriber_read on public.materials for select
  using(enabled
        and (import_status <> 'pending_authorization'
             or rights_verified_at is not null)
        and (public.is_admin() or public.has_active_subscription(auth.uid())));

create or replace function public.can_access_material(p_material uuid, p_user uuid)
returns boolean language sql stable security definer set search_path=public as $$
  select exists(
    select 1 from public.materials m
    where m.id = p_material and m.enabled and m.access_level <> 'disabled'
      and (m.import_status <> 'pending_authorization'
           or m.rights_verified_at is not null)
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

-- Lista as autorizações por fornecedor (admin).
create or replace function public.admin_provider_licenses()
returns table(provider text, license_note text, valid boolean, channels bigint)
language sql stable security definer set search_path=public as $$
  select pl.provider, pl.license_note, pl.valid,
         (select count(*) from public.materials m
           where lower(trim(m.provider)) = pl.provider_key)
    from public.provider_licenses pl
   where public.is_admin()
   order by pl.provider
$$;
revoke all on function public.admin_provider_licenses() from public, anon;
grant execute on function public.admin_provider_licenses() to authenticated;

-- Cadastra/atualiza a autorização do fornecedor (nota opcional) e
-- publica automaticamente os pendentes dele com reprodução
-- compatível. Retorna quantos canais foram publicados.
create or replace function public.admin_set_provider_license(
  p_provider text, p_license_note text default '')
returns int language plpgsql security definer set search_path=public as $$
declare n int; v_note text := trim(coalesce(p_license_note, ''));
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if nullif(trim(coalesce(p_provider,'')),'') is null then
    raise exception 'provider_required';
  end if;
  insert into public.provider_licenses
    (provider_key, provider, license_note, valid, updated_at)
  values (lower(trim(p_provider)), trim(p_provider), v_note, true, now())
  on conflict (provider_key) do update
    set provider = excluded.provider, valid = true, updated_at = now(),
        license_note = case when excluded.license_note <> ''
                            then excluded.license_note
                            else public.provider_licenses.license_note end
  returning license_note into v_note;
  with approved as (
    update public.materials m
       set enabled = true, import_status = 'imported', block_reason = null,
           rights_verified_at = coalesce(m.rights_verified_at, now()),
           license_note = case when v_note <> '' then v_note
                               else m.license_note end,
           updated_at = now()
     where lower(trim(m.provider)) = lower(trim(p_provider))
       and (m.import_status = 'pending_authorization'
            or (m.rights_verified_at is not null and not m.enabled))
       and coalesce(m.availability, 'unknown') <> 'offline'
    returning m.id)
  , items as (
    update public.import_items i
       set status = 'imported',
           reason = 'Autorização do fornecedor cadastrada: canais dele publicam automaticamente.',
           updated_at = now()
     where i.status = 'pending_authorization'
       and i.material_id in (select id from approved)
    returning i.id)
  select count(*) into n from approved;
  return n;
end $$;
revoke all on function public.admin_set_provider_license(text,text) from public, anon;
grant execute on function public.admin_set_provider_license(text,text) to authenticated;

-- Compatibilidade: aprovar pendentes não exige mais nota.
create or replace function public.admin_approve_pending(
  p_provider text, p_license_note text default '')
returns int language plpgsql security definer set search_path=public as $$
begin
  return public.admin_set_provider_license(p_provider, p_license_note);
end $$;
revoke all on function public.admin_approve_pending(text,text) from public, anon;
grant execute on function public.admin_approve_pending(text,text) to authenticated;
