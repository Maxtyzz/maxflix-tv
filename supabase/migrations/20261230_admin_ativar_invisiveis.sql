-- MAXFLIX TV — admin: tirar do invisível e ativar.
-- Botão no painel (Canais premium) para o admin ativar TODOS os
-- canais pendentes de autorização de uma vez (ou só os de um
-- fornecedor), sem caçar o relatório de importação. A ativação é
-- ato do admin confirmando no painel que detém a autorização
-- comercial de distribuição; fica registrada em audit_log e a
-- autorização única por fornecedor é cadastrada/atualizada
-- (próximas listas dele já entram publicadas).
-- Canal offline também sai do invisível/ativa, mas continua fora
-- da grade do cliente até voltar a responder (regra da grade).
-- Não exclui registros; não altera Mercado Pago/planos/assinaturas.

create or replace function public.admin_activate_all_pending(
  p_license_note text default '', p_provider text default null)
returns int language plpgsql security definer set search_path=public as $$
declare n int; v_note text := trim(coalesce(p_license_note, ''));
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  with approved as (
    update public.materials m
       set enabled = true, import_status = 'imported', block_reason = null,
           access_level = case when m.access_level = 'disabled'
                               then 'subscriber' else m.access_level end,
           rights_verified_at = coalesce(m.rights_verified_at, now()),
           license_note = case when v_note <> '' then v_note
                               else m.license_note end,
           updated_at = now()
     where m.import_status = 'pending_authorization'
       and (nullif(trim(coalesce(p_provider, '')), '') is null
            or lower(trim(m.provider)) = lower(trim(p_provider)))
    returning m.id, m.provider)
  , licenses as (
    insert into public.provider_licenses
      (provider_key, provider, license_note, valid, updated_at)
    select distinct lower(trim(a.provider)), trim(a.provider), v_note, true, now()
      from approved a
     where nullif(trim(a.provider), '') is not null
    on conflict (provider_key) do update
      set valid = true, updated_at = now(),
          license_note = case when excluded.license_note <> ''
                              then excluded.license_note
                              else public.provider_licenses.license_note end
    returning provider_key)
  , items as (
    update public.import_items i
       set status = 'imported',
           reason = 'Admin tirou do invisível e ativou (autorização do fornecedor confirmada no painel).',
           updated_at = now()
     where i.status = 'pending_authorization'
       and i.material_id in (select id from approved)
    returning i.id)
  select count(*) into n from approved;
  insert into public.audit_log (actor_id, action, detail)
  values (auth.uid(), 'admin_activate_all_pending',
          jsonb_build_object('activated', n,
                             'provider', nullif(trim(coalesce(p_provider, '')), ''),
                             'license_note', v_note));
  return n;
end $$;
revoke all on function public.admin_activate_all_pending(text,text) from public, anon;
grant execute on function public.admin_activate_all_pending(text,text) to authenticated;
