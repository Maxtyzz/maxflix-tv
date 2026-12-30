-- Demonstração configurável pelo admin (rodar uma vez no SQL Editor)
insert into public.settings(key,value)
values ('demo_config','{"seconds":60,"channels":[]}')
on conflict(key) do nothing;
drop policy if exists settings_admin_insert on public.settings;
create policy settings_admin_insert on public.settings for insert
  with check(public.is_admin());
