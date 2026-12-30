-- MaxFlix: revendedor define o próprio preço (acima da base) e fica com
-- 40% de cada venda pelo link dele; dono fica com 60%.
-- prices = {"mensal":1899,"trimestral":4999,...} em centavos.
alter table public.resellers
  add column if not exists prices jsonb not null default '{}'::jsonb;

-- Preços sugeridos iniciais para quem ainda não definiu (não sobrescreve).
update public.resellers set prices =
  '{"mensal":1899,"trimestral":4999,"semestral":8999,"anual":15999}'::jsonb
where prices = '{}'::jsonb;

insert into public.settings(key,value) values
  ('reseller_percent','40'),('owner_percent','60')
on conflict(key) do update set value=excluded.value, updated_at=now();

-- Validação no banco: cada preço inteiro, acima da base do plano, até
-- R$ 999,00; só planos conhecidos. Cliente nunca define preço: quem grava
-- é o próprio revendedor logado (policy abaixo) ou o admin.
create or replace function public.validate_reseller_prices()
returns trigger language plpgsql as $$
declare
  bases jsonb := '{"mensal":999,"trimestral":2690,"semestral":4990,"anual":8990}'::jsonb;
  k text; v jsonb;
begin
  if new.prices is null or jsonb_typeof(new.prices) <> 'object' then
    raise exception 'prices_invalid';
  end if;
  for k, v in select * from jsonb_each(new.prices) loop
    if not (bases ? k) then raise exception 'prices_unknown_plan'; end if;
    if jsonb_typeof(v) <> 'number' or v::text !~ '^[0-9]+$'
       or (v::text)::bigint <= (bases->>k)::bigint
       or (v::text)::bigint > 99900 then
      raise exception 'price_must_be_above_base';
    end if;
  end loop;
  -- Não-admin não muda status/código/dono/percentual pela policy própria.
  if tg_op = 'UPDATE' and not public.is_admin()
     and auth.uid() is not null then
    if new.status <> old.status or new.code <> old.code
       or new.user_id <> old.user_id
       or new.percent_override is distinct from old.percent_override then
      raise exception 'reseller_protected_fields';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists resellers_validate_prices on public.resellers;
create trigger resellers_validate_prices
  before insert or update on public.resellers
  for each row execute function public.validate_reseller_prices();

-- Revendedor logado atualiza o próprio cadastro (preços e Pix); o trigger
-- acima trava status/código/dono. Admin segue com a policy existente.
drop policy if exists resellers_update_own on public.resellers;
create policy resellers_update_own on public.resellers for update
  using(user_id=auth.uid()) with check(user_id=auth.uid());

-- Vitrine pública mínima p/ cliente ver o preço do link ?ref=: só código
-- e preços de revendedor aprovado. Pix/status/user_id NÃO são expostos.
create or replace view public.reseller_public_prices as
  select code, prices from public.resellers where status='approved';
grant select on public.reseller_public_prices to anon, authenticated;
