// subir-lista: dedupe na lista + existente vira update (upsert), nunca
// insert puro contra materials_url_unique.
// Rodar: node --test tests-catalogo/subir-lista.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseM3uReport, parseJsonReport, summarize, mergeReports }
  from "../supabase/functions/_shared/catalog.ts";

const fn = readFileSync(new URL(
  "../supabase/functions/subir-lista/index.ts", import.meta.url), "utf8");
const bundle = readFileSync(new URL(
  "../functions-bundle/subir-lista.ts", import.meta.url), "utf8");
const app = readFileSync(new URL(
  "../maxflix-publish/assets/app.js", import.meta.url), "utf8");

const M3U = `#EXTM3U
#EXTINF:-1 tvg-id="a" group-title="Geral",Canal Novo
https://cdn.exemplo.com/novo.m3u8
#EXTINF:-1 tvg-id="b" group-title="Geral",Canal Existente
https://cdn.exemplo.com/existente.m3u8
#EXTINF:-1 group-title="Geral",Repetido na lista
https://cdn.exemplo.com/novo.m3u8
#EXTINF:-1 group-title="Geral",Inseguro
http://cdn.exemplo.com/http.m3u8
`;

test("novo adiciona, existente atualiza, repetido na lista ignora", () => {
  const items = parseM3uReport(M3U, true,
    new Set(["https://cdn.exemplo.com/existente.m3u8"]));
  // HTTP importa (entrega via proxy HTTPS); não é mais incompatível
  assert.deepEqual(items.map((i) => i.status),
    ["imported", "updated", "duplicate", "imported"]);
  assert.match(items[3].reason, /proxy HTTPS/);
  const s = summarize(items);
  assert.equal(s.added, 2); assert.equal(s.updated, 1);
  assert.equal(s.ignored, 1); assert.equal(s.imported, 3);
  assert.equal(s.excluded, 1); assert.equal(s.found, 4);
  assert.equal(s.incompatible, 0);
});

test("URL existente sem normalização no banco ainda casa (update)", () => {
  const items = parseM3uReport(M3U, true,
    new Set(["  https://CDN.exemplo.com:443/existente.m3u8 "]));
  assert.equal(items[1].status, "updated");
});

test("sem direitos confirmados: existente NÃO é atualizado nem apagado", () => {
  const items = parseM3uReport(M3U, false,
    new Set(["https://cdn.exemplo.com/existente.m3u8"]));
  assert.equal(items[1].status, "pending_authorization");
  assert.match(items[1].reason, /NÃO foi alterado/);
  assert.equal(summarize(items).updated, 0);
});

test("JSON: mesmo comportamento", () => {
  const items = parseJsonReport(JSON.stringify([
    { name: "A", url: "https://x.com/a.m3u8" },
    { name: "A2", url: "https://x.com/a.m3u8" },
    { name: "B", url: "https://x.com/b.m3u8" },
  ]), true, new Set(["https://x.com/b.m3u8"]));
  assert.deepEqual(items.map((i) => i.status),
    ["imported", "duplicate", "updated"]);
});

test("gravação é upsert na URL em todos os caminhos (sem insert puro)", () => {
  for (const src of [fn, bundle]) {
    assert.match(src, /\.upsert\(batch, \{ onConflict: "url" \}\)/);
    assert.match(src, /\.upsert\(batch\.map\(legacyOf\), \{ onConflict: "url" \}\)/);
    // insert em lote proibido; o linha-a-linha tem fallback conflito->update
    assert.doesNotMatch(src, /\.insert\(legacy\)/);
    assert.match(src, /res\.error && !prev/);
    // existentes paginados, sem o teto escondido do limit(5000)
    assert.match(src, /\.range\(from, from \+ 999\)/);
    assert.doesNotMatch(src, /\.limit\(5000\)/);
  }
  // frontend NÃO grava direto em materials (authenticated sem SELECT em
  // url => "permission denied for table materials"); só via Edge Function
  assert.doesNotMatch(app, /from\("materials"\)\.delete\(\)\.neq/);
  assert.doesNotMatch(app, /upsert\(legacy/);
  assert.match(app, /permission denied for table materials/);
});

test("bundle sem import relativo/remoto e com a lógica nova", () => {
  assert.doesNotMatch(bundle, /from\s+["']\.\.?\//);
  assert.doesNotMatch(bundle, /raw\.githubusercontent/);
  assert.match(bundle, /status: "updated"/);
});

const LISTA2 = `#EXTM3U
#EXTINF:-1 tvg-id="c" tvg-logo="https://x.com/c.png" group-title="Geral",Canal Novo
https://cdn.exemplo.com/novo.m3u8
#EXTINF:-1 tvg-id="d" group-title="Geral",Outro Canal
https://cdn.exemplo.com/outro.m3u8
#EXTINF:-1 tvg-id="b" group-title="Geral",Canal Existente reserva
https://cdn.exemplo.com/existente-reserva.m3u8
`;

test("várias listas ao mesmo tempo somam, sem duplicar URL entre listas", () => {
  const existing = new Set(["https://cdn.exemplo.com/existente.m3u8"]);
  const items = mergeReports([
    parseM3uReport(M3U, true, existing),
    parseM3uReport(LISTA2, true, existing),
  ]);
  const s = summarize(items);
  // lista1: novo+existente+repetido+http; lista2: mesmo novo (dup entre
  // listas, fica a ocorrência com logo), outro novo, reserva do existente
  assert.equal(s.found, 7);
  assert.equal(s.added, 4);      // novo, http, outro, reserva
  assert.equal(s.updated, 1);    // existente
  assert.equal(s.duplicates, 2); // repetido na lista1 + URL repetida entre listas
  assert.equal(s.incompatible, 0);
  const novo = items.find((i) => i.url.endsWith("/novo.m3u8") && i.status === "imported");
  assert.equal(novo.logo_url, "https://x.com/c.png"); // melhor ocorrência
});

test("backend aceita lists[] e frontend manda várias de uma vez", () => {
  for (const src of [fn, bundle]) {
    assert.match(src, /body\.lists/);
    assert.match(src, /mergeReports\(lists\.map/);
    assert.match(src, /lists: lists\.length/);
  }
  assert.match(app, /name="list_urls"/);
  assert.match(app, /multiple/);
  assert.match(app, /Promise\.allSettled/);
  // várias listas: uma por vez por dentro, somando o relatório
  assert.match(app, /fn\("subir-lista", \{ lists: \[lists\[li\]\]/);
  // substituir seguro: backend não apaga antes de gravar os novos
  for (const src of [fn, bundle]) {
    assert.doesNotMatch(src, /delete\(\)\.neq\("id"/);
    assert.match(src, /replaced_removed/);
    assert.match(src, /replace === true && rows\.length/);
  }
});
