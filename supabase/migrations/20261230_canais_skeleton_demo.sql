-- Canais: skeleton infinito + Cartoon (Documentários) na demo.
-- 1) Remove da demo salva no servidor o canal fechado criado por engano
--    (Cartoon Network em Documentários; ordem dele: apagar/tirar).
--    Se um dia houver fornecedor licenciado, entra como Infantil pelo painel.
-- 2) Reafirma grants que a função catalogo (service_role) e a leitura
--    direta de fallback (authenticated) precisam. Idempotente.
update public.settings
set value = (
  select jsonb_set(value::jsonb, '{channels}', coalesce(jsonb_agg(ch), '[]'::jsonb))::text
  from jsonb_array_elements(value::jsonb -> 'channels') ch
  where not (
    ch ->> 'name' ilike '%cartoon%'
    or ch ->> 'stream' ilike '%CARTOON_NETWORK%'
    or ch ->> 'logo' ilike '%cartoon-network%'
  )
)
where key = 'demo_config'
  and value::jsonb ? 'channels';

grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
grant select (id, name, group_name, logo_url, enabled, tvg_id, epg_id, category,
  kind, provider, availability, last_checked_at, demo_enabled, demo_seconds,
  access_level, sort_order) on public.materials to authenticated;

select key, value from public.settings where key = 'demo_config';
