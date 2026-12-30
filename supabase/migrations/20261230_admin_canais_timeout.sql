-- MAXFLIX TV — corrige "canceling statement due to statement timeout"
-- no Canais premium (30/12/2026 20:30, ~21 mil itens em materials).
--
-- Causa: a leitura do admin ordenava por sort_order/category/name com
-- count exact, varrendo a tabela inteira a cada página e avaliando as
-- policies RLS linha a linha — is_admin()/has_active_subscription()
-- eram chamadas por linha (sem initplan). O frontend já foi corrigido
-- (ordem por id, sem count, colunas mínimas); esta migração tira o
-- custo por linha no banco, o que ajuda também a grade do cliente.
--
-- NÃO muda quem vê o quê: as policies abaixo têm exatamente a mesma
-- regra das vigentes (licenca_fornecedor), só com (select ...) em volta
-- das funções para o Postgres avaliar 1 vez por consulta (initplan).
-- Não altera planos, preços, assinaturas nem Mercado Pago.
-- Idempotente: pode rodar de novo sem efeito colateral.

-- Leitura do admin/grade filtrando kind e paginando por id.
create index if not exists materials_kind_id_idx
  on public.materials (kind, id);
-- Pendentes por fornecedor e contagens do painel.
create index if not exists materials_kind_status_idx
  on public.materials (kind, import_status);

drop policy if exists materials_admin_all on public.materials;
create policy materials_admin_all on public.materials for all
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists materials_public_grade on public.materials;
create policy materials_public_grade on public.materials for select
  using (enabled and access_level in ('subscriber','free')
        and (import_status <> 'pending_authorization'
             or rights_verified_at is not null));

drop policy if exists materials_subscriber_read on public.materials;
create policy materials_subscriber_read on public.materials for select
  using (enabled
        and (import_status <> 'pending_authorization'
             or rights_verified_at is not null)
        and ((select public.is_admin())
             or (select public.has_active_subscription(auth.uid()))));

drop policy if exists material_plans_admin on public.material_plans;
create policy material_plans_admin on public.material_plans for all
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

drop policy if exists material_permissions_read on public.material_permissions;
create policy material_permissions_read on public.material_permissions for select
  using (user_id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists material_permissions_admin on public.material_permissions;
create policy material_permissions_admin on public.material_permissions for all
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

analyze public.materials;
