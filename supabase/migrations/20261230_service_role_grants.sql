-- Projeto novo (chaves sb_publishable_/sb_secret_): tabelas criadas no SQL
-- Editor NÃO ganham GRANT automático nem para service_role. Sem isto, a
-- Edge Function (service_role, bypassa RLS mas não privilégio de tabela)
-- recebe 42501 permission denied, data=null e o admin vira "forbidden".
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public
  grant all on tables to service_role;
alter default privileges in schema public
  grant all on sequences to service_role;
alter default privileges in schema public
  grant execute on functions to service_role;
-- conferência (deve retornar true em tudo):
select has_table_privilege('service_role','public.profiles','select') as profiles_select,
       has_table_privilege('service_role','public.adult_addons','insert') as adult_addons_insert,
       has_table_privilege('service_role','public.adult_pins','select') as adult_pins_select,
       has_table_privilege('service_role','public.subscriptions','select') as subscriptions_select;
