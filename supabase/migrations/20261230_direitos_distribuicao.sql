-- MaxFlix: Direitos de distribuição (admin) — reutilizar licença já
-- cadastrada para vários canais do mesmo fornecedor autorizado.
-- Só lista notas de canais com direitos já verificados, e só para admin:
-- cliente/anon nunca leem license_note (coluna segue sem grant de select).
-- Não altera catálogo, EPG, Mercado Pago, planos ou assinaturas.
create or replace function public.admin_license_notes()
returns table(provider text, license_note text, channels bigint)
language sql stable security definer set search_path=public as $$
  select coalesce(nullif(trim(m.provider), ''), ''),
         trim(m.license_note),
         count(*)
  from public.materials m
  where public.is_admin()
    and m.rights_verified_at is not null
    and nullif(trim(m.license_note), '') is not null
  group by coalesce(nullif(trim(m.provider), ''), ''), trim(m.license_note)
  order by 1, 2 $$;
revoke all on function public.admin_license_notes() from public, anon;
grant execute on function public.admin_license_notes() to authenticated;
