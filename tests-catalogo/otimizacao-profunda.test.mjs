// Otimizacao profunda (30/12 21:43): hero leve, debounce 250ms,
// cancelamento de pesquisa, cache/dedupe, perfil low-end, SW SWR.
// Rodar: node --test tests-catalogo/otimizacao-profunda.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";

const pub = new URL("../maxflix-publish/", import.meta.url);
const app = readFileSync(new URL("assets/app.js", pub), "utf8");
const css = readFileSync(new URL("assets/style.css", pub), "utf8");
const html = readFileSync(new URL("index.html", pub), "utf8");
const sw = readFileSync(new URL("sw.js", pub), "utf8");
const mig = readFileSync(new URL(
  "../supabase/migrations/20261230_otimizacao_indices.sql",
  import.meta.url), "utf8");

test("CSS sem hero jpeg gigante: webp embutido e arquivo leve", () => {
  assert.doesNotMatch(css, /data:image\/jpeg;base64/);
  assert.match(css, /data:image\/webp;base64/);
  const size = statSync(new URL("assets/style.css", pub)).size;
  assert.ok(size < 140000, "style.css " + size + " bytes");
});

test("busca: debounce 250ms e pesquisa antiga cancelada", () => {
  assert.match(app, /const debounce = \(fn2, ms = 250\)/);
  assert.match(app, /query \? 250 : 0/);
  assert.match(app, /searchAbort\?\.abort\(\)/);
  assert.match(app, /addonCatalogAbort\?\.abort\(\)/);
  assert.match(app, /signal\.addEventListener\("abort"/);
});

test("cache/dedupe: addons e TMDB sem requisicao duplicada", () => {
  assert.match(app, /function addonCached\(cache, key, load\)/);
  assert.match(app, /ADDON_CACHE_TTL = 5 \* 60 \* 1000/);
  assert.match(app, /tmdbFetchCache\.has\(cacheKey\)/);
});

test("perfil low-end: buffer/teto menores, sem blur/animacao", () => {
  assert.match(app, /const perfProfile = /);
  assert.match(app, /startHeight: lowEnd \? 480 : 720/);
  assert.match(app, /maxBufferLength: perfProfile\.bufferGoal/);
  assert.match(app, /defaultBandwidthEstimate: perfProfile\.abrEstimate/);
  assert.match(css, /html\.low-end \*/);
  assert.match(css, /backdrop-filter:none!important/);
});

test("capas lazy/async com srcset; SW revisita sem baixar de novo", () => {
  assert.match(app, /loading="lazy" decoding="async"/);
  assert.match(app, /srcset="\$\{esc\(tmdbPoster\(item, "w185"\)\)\}/);
  assert.match(sw, /maxflix-(?:v9[4-9]|v10[0-9]|v11[0-9])-/);
  assert.match(sw, /stale-while-revalidate/);
  assert.match(html, /(otimizacao1|setinhas1|buscasite1|generos1|qualidade1|sincronizando1|plataformas1|logopc1|semglobo1|playerrapido1|platcentro1|playerpc1|embed1|overlay1|fontes1|tvrapido1|playerdesktop1|extensaoauto1|autosite1|historypc1|windows1|telapreta1|semrolagem1|desktopinicio1|versoes1)/);
  assert.match(html, /fonts\.gstatic\.com/);
});

test("indices Supabase de busca por titulo/categoria", () => {
  assert.match(mig, /pg_trgm/);
  assert.match(mig, /materials_name_trgm_idx/);
  assert.match(mig, /materials_category_trgm_idx/);
});
