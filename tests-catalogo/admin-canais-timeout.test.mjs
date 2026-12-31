// Timeout do Canais premium (30/12 20:30): admin lê canais sem
// varrer/ordenar os ~21 mil itens a cada página.
// Rodar: node --test tests-catalogo/admin-canais-timeout.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL(
  "../maxflix-publish/assets/app.js", import.meta.url), "utf8");
const sw = readFileSync(new URL(
  "../maxflix-publish/sw.js", import.meta.url), "utf8");
const migration = readFileSync(new URL(
  "../supabase/migrations/20261230_admin_canais_timeout.sql",
  import.meta.url), "utf8");

test("admin: colunas mínimas com grant, sem license_note/check_error", () => {
  const load = app.slice(app.indexOf("async function loadAdminChannels"),
    app.indexOf("const EPG_BRASIL_URL"));
  assert.doesNotMatch(load, /"[^"]*(license_note|check_error)/);
  assert.match(load, /kind: "channel", light: true/);
  // fallback mantém o filtro de canais (não varre filmes junto)
  assert.equal((load.match(/kind: "channel", light: true/g) || []).length, 2);
  assert.doesNotMatch(load, /legacy: true/);
});

test("light: ordem por id, sem count exact, paginas em sequencia com retry", () => {
  const fn = app.slice(app.indexOf("async function fetchAllMaterials"),
    app.indexOf("async function fetchGradeDirect"));
  assert.match(fn, /q = light \? q\.order\("id"\)/);
  assert.match(fn, /from \+= 1000/);
  // sequencial de propósito: paralelo se atropelava no banco pequeno
  assert.doesNotMatch(
    fn.slice(fn.indexOf("if (light)"), fn.indexOf("const first")),
    /Promise\.all/);
  assert.match(fn, /setTimeout\(ok, 800\)/);
  // count exact só no caminho normal da grade, nunca no light
  assert.ok(fn.indexOf("if (light)") < fn.indexOf('count: "exact"') ||
    fn.indexOf('page(0, true)') > fn.indexOf("if (light)"));
});

test("admin: progresso, retry na tela e ordem categoria/nome no cliente", () => {
  assert.match(app, /lidos<\/p>/);
  assert.match(app, /admin-channels-retry/);
  assert.match(app, /localeCompare\(b\.category/);
});

test("migração: índice kind+id e RLS initplan sem mudar a regra", () => {
  assert.match(migration, /materials_kind_id_idx/);
  assert.match(migration, /\(select public\.is_admin\(\)\)/);
  assert.match(migration, /import_status <> 'pending_authorization'/);
  assert.match(sw, /maxflix-v82-admin-canais-timeout|83-admin-canais-timeout|84-logo-filme-nomes|85-senha-adultos|86-senha-servidor|87-logo-apk|88-player-sobre-info|89-player-universal|90-volume-player|91-busca-apk|92-botao-diminuir|93-vitalicia|94-otimizacao|95-setinhas-trilhas|96-busca-site|97-generos-filmes|98-qualidade-audio|99-sincronizando-canais|100-plataformas-demo|101-logo-pc|102-sem-globoplay|103-player-rapido|104-plataformas-centradas|105-player-pc|106-embed-player|107-overlay-apk|108-fontes-rapidas|109-tv-rapido|110-player-desktop|111-extensao-auto|112-auto-site|113-history-pc|114-windows-libvlc|115-tela-preta|116-layout-sem-rolagem|117-desktop-inicio|118-versoes-atuais|119-interface-moderna/);
});
