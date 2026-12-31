-- MAXFLIX TV — otimizacao profunda (30/12/2026 21:43): indices de
-- busca/catalogo. Nao muda regra de acesso, planos, assinaturas nem
-- Mercado Pago. Idempotente. Rodar no SQL Editor do Supabase.
-- Busca por titulo/categoria (ILIKE '%termo%') usa trigram.
create extension if not exists pg_trgm;
create index if not exists materials_name_trgm_idx
  on public.materials using gin (name gin_trgm_ops);
create index if not exists materials_category_trgm_idx
  on public.materials using gin (category gin_trgm_ops);
create index if not exists materials_group_trgm_idx
  on public.materials using gin (group_name gin_trgm_ops);
-- Grade filtrada (habilitado + tipo + categoria) ja tem
-- materials_grade_idx; este cobre idioma/qualidade quando presentes
-- nas colunas de ordenacao da grade.
create index if not exists materials_enabled_kind_name_idx
  on public.materials (enabled, kind, name);
analyze public.materials;
